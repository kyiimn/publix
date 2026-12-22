import { randomUUID } from "node:crypto";
import { Prisma, prisma, type Edition } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertEditionAction,
  assertEditionEditable,
  assertTitleAnyRole,
  assertTitleRole,
  listViewableEditionUids,
  loadEditionOwned,
  resolveEditionRoles,
} from "@/lib/edition-guard";
import { isAdmin } from "@/lib/request-guards";
import { assertOutputPresetOwnership } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  canTransitionEditionStatus,
  type CreateEditionRequest,
  type EditionAction,
  type EditionListQuery,
  type EditionResponse,
  type EditionStatus,
  type ForkEditionRequest,
  type PublicationType,
  type UpdateEditionRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("EditionService");

const toNumberOrNull = (value: Prisma.Decimal | null): number | null =>
  value === null ? null : Number(value);

export const formatEdition = (edition: Edition): EditionResponse => ({
  uid: edition.uid,
  companyUid: edition.companyUid,
  titleUid: edition.titleUid,
  name: edition.name,
  status: edition.status,
  dueDate: edition.dueDate ? edition.dueDate.toISOString() : null,
  printRun: edition.printRun,
  outputPresetUid: edition.outputPresetUid,
  editionNo: edition.editionNo,
  printingNo: edition.printingNo,
  isbn13: edition.isbn13,
  volumeNo: edition.volumeNo,
  issueNo: edition.issueNo,
  coverDate: edition.coverDate ? edition.coverDate.toISOString() : null,
  parentEditionUid: edition.parentEditionUid,
  forkReason: edition.forkReason,
  trimWidthMm: toNumberOrNull(edition.trimWidthMm),
  trimHeightMm: toNumberOrNull(edition.trimHeightMm),
  bindingType: edition.bindingType,
  paperThicknessMm: toNumberOrNull(edition.paperThicknessMm),
  boardThicknessMm: toNumberOrNull(edition.boardThicknessMm),
  createdAt: edition.createdAt.toISOString(),
  updatedAt: edition.updatedAt.toISOString(),
});

const resolveStatusAction = (from: EditionStatus, to: EditionStatus): EditionAction => {
  if (to === "DRAFT") return "REJECT";
  if (to === "IN_REVIEW") return "REQUEST_REVIEW";
  if (to === "APPROVED") return "APPROVE";
  if (to === "PUBLISHED") return from === "ARCHIVED" ? "RESTORE" : "PUBLISH";
  return "ARCHIVE";
};

/**
 * Rejects edition fields that belong to the other publication type.
 *
 * @param publicationType - Resolved title publication type.
 * @param fields - Edition fields to validate (null/undefined means unset).
 * @returns Nothing.
 * @throws {HttpError} 422 `VALIDATION_ERROR` when a forbidden field is set.
 */
export const assertPublicationTypeFields = (
  publicationType: PublicationType,
  fields: {
    editionNo?: number | null | undefined;
    printingNo?: number | null | undefined;
    isbn13?: string | null | undefined;
    volumeNo?: number | null | undefined;
    issueNo?: number | null | undefined;
    coverDate?: Date | null | undefined;
  },
): void => {
  const isSet = (value: unknown): boolean => value !== undefined && value !== null;
  if (publicationType === "BOOK") {
    if (isSet(fields.volumeNo) || isSet(fields.issueNo) || isSet(fields.coverDate)) {
      throw new HttpError(
        422,
        "Magazine-only fields (volumeNo, issueNo, coverDate) cannot be set on a BOOK edition",
        ErrorCode.VALIDATION_ERROR,
      );
    }
    return;
  }
  if (isSet(fields.editionNo) || isSet(fields.printingNo) || isSet(fields.isbn13)) {
    throw new HttpError(
      422,
      "Book-only fields (editionNo, printingNo, isbn13) cannot be set on a MAGAZINE edition",
      ErrorCode.VALIDATION_ERROR,
    );
  }
};

export class EditionService {
  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateEditionRequest,
  ): Promise<EditionResponse> => {
    await assertTitleRole(user, dto.titleUid, "PLANNER");
    const title = await prisma.title.findFirst({
      where: { uid: dto.titleUid, companyUid },
      select: { publicationType: true },
    });
    if (title === null) {
      throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
    }
    if (title.publicationType !== dto.publicationType) {
      throw new HttpError(
        422,
        `Edition publicationType (${dto.publicationType}) does not match title publicationType (${title.publicationType})`,
        ErrorCode.VALIDATION_ERROR,
      );
    }
    if (dto.outputPresetUid !== undefined) {
      await assertOutputPresetOwnership(companyUid, dto.outputPresetUid);
    }
    try {
      const edition = await prisma.edition.create({
        data: {
          companyUid,
          titleUid: dto.titleUid,
          name: dto.name,
          status: "DRAFT",
          forkReason: "NEW",
          parentEditionUid: null,
          dueDate: dto.dueDate ?? null,
          printRun: dto.printRun ?? null,
          outputPresetUid: dto.outputPresetUid ?? null,
          editionNo: dto.editionNo ?? null,
          printingNo: dto.printingNo ?? null,
          isbn13: dto.isbn13 ?? null,
          volumeNo: dto.volumeNo ?? null,
          issueNo: dto.issueNo ?? null,
          coverDate: dto.coverDate ?? null,
          trimWidthMm: dto.trimWidthMm ?? null,
          trimHeightMm: dto.trimHeightMm ?? null,
          bindingType: dto.bindingType ?? null,
          paperThicknessMm: dto.paperThicknessMm ?? null,
          boardThicknessMm: dto.boardThicknessMm ?? null,
          createdUserUid: user.uid,
          updatedUserUid: user.uid,
        },
      });
      logger.log("Edition created", { uid: edition.uid });
      return formatEdition(edition);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: EditionListQuery,
  ): Promise<{
    items: EditionResponse[];
    total: number;
    page: number | undefined;
    limit: number | undefined;
  }> => {
    const { page, limit, titleUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    let where: Prisma.EditionWhereInput = { companyUid };
    if (titleUid !== undefined) {
      await assertTitleAnyRole(user, titleUid);
      where = { companyUid, titleUid };
    } else if (!isAdmin(user)) {
      const viewableUids = await listViewableEditionUids(companyUid, user);
      where = { companyUid, uid: { in: viewableUids } };
    }

    const skip = page !== undefined && effectiveLimit !== undefined ? (page - 1) * effectiveLimit : undefined;
    const rows = effectiveLimit !== undefined && skip !== undefined
      ? await prisma.edition.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: effectiveLimit,
        })
      : await prisma.edition.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.edition.count({ where });
    return { items: rows.map(formatEdition), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<EditionResponse> => {
    const { edition } = await assertEditionAction(user, uid, "VIEW");
    return formatEdition(edition);
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateEditionRequest,
  ): Promise<EditionResponse> => {
    const { edition } = await assertEditionAction(user, uid, "EDIT");
    assertEditionEditable(edition);
    const title = await prisma.title.findFirst({
      where: { uid: edition.titleUid, companyUid },
      select: { publicationType: true },
    });
    if (title === null) {
      throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
    }
    assertPublicationTypeFields(title.publicationType, dto);
    if (typeof dto.outputPresetUid === "string") {
      await assertOutputPresetOwnership(companyUid, dto.outputPresetUid);
    }
    try {
      const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.edition.updateMany({
          where: { uid, companyUid, status: "DRAFT" },
          data: {
            ...(dto.name !== undefined && { name: dto.name }),
            ...(dto.dueDate !== undefined && { dueDate: dto.dueDate }),
            ...(dto.printRun !== undefined && { printRun: dto.printRun }),
            ...(dto.outputPresetUid !== undefined && { outputPresetUid: dto.outputPresetUid }),
            ...(dto.editionNo !== undefined && { editionNo: dto.editionNo }),
            ...(dto.printingNo !== undefined && { printingNo: dto.printingNo }),
            ...(dto.isbn13 !== undefined && { isbn13: dto.isbn13 }),
            ...(dto.volumeNo !== undefined && { volumeNo: dto.volumeNo }),
            ...(dto.issueNo !== undefined && { issueNo: dto.issueNo }),
            ...(dto.coverDate !== undefined && { coverDate: dto.coverDate }),
            ...(dto.trimWidthMm !== undefined && { trimWidthMm: dto.trimWidthMm }),
            ...(dto.trimHeightMm !== undefined && { trimHeightMm: dto.trimHeightMm }),
            ...(dto.bindingType !== undefined && { bindingType: dto.bindingType }),
            ...(dto.paperThicknessMm !== undefined && { paperThicknessMm: dto.paperThicknessMm }),
            ...(dto.boardThicknessMm !== undefined && { boardThicknessMm: dto.boardThicknessMm }),
            updatedUserUid: user.uid,
          },
        });
        if (result.count === 0) {
          const latest = await tx.edition.findFirst({ where: { uid, companyUid } });
          if (latest === null) {
            throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
          }
          assertEditionEditable(latest);
        }
        const row = await tx.edition.findFirst({ where: { uid, companyUid } });
        if (row === null) {
          throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
        }
        return row;
      });
      return formatEdition(updated);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  changeStatus = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    to: EditionStatus,
  ): Promise<{ before: EditionResponse; after: EditionResponse }> => {
    const edition = await loadEditionOwned(companyUid, uid);
    const from = edition.status;
    // Authorize before revealing transition conflicts so unauthorized callers receive 403.
    const roles = await resolveEditionRoles(user, edition);
    if (roles.size === 0) {
      throw new HttpError(403, "Role denied", ErrorCode.ROLE_DENIED);
    }
    if (!canTransitionEditionStatus(from, to)) {
      throw new HttpError(409, "Invalid edition status transition", ErrorCode.EDITION_STATUS_CONFLICT);
    }
    const action = resolveStatusAction(from, to);
    await assertEditionAction(user, uid, action);
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.edition.updateMany({
        where: { uid, companyUid, status: from },
        data: { status: to, updatedUserUid: user.uid },
      });
      if (result.count === 0) {
        throw new HttpError(409, "Edition status changed concurrently", ErrorCode.EDITION_STATUS_CONFLICT);
      }
      const row = await tx.edition.findFirst({ where: { uid, companyUid } });
      if (row === null) {
        throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
      }
      return row;
    });
    logger.log("Edition status changed", { uid, from, to });
    return { before: formatEdition(edition), after: formatEdition(updated) };
  };

  fork = async (
    companyUid: string,
    user: AuthUserEntity,
    sourceUid: string,
    dto: ForkEditionRequest,
  ): Promise<EditionResponse> => {
    const source = await loadEditionOwned(companyUid, sourceUid);
    // Check role membership first so unauthorized users cannot probe source status via 409.
    const roles = await resolveEditionRoles(user, source);
    if (roles.size === 0) {
      throw new HttpError(403, "Role denied", ErrorCode.ROLE_DENIED);
    }
    if (source.status !== "PUBLISHED" && source.status !== "ARCHIVED") {
      throw new HttpError(409, "Fork source must be PUBLISHED or ARCHIVED", ErrorCode.FORK_SOURCE_INVALID);
    }
    await assertEditionAction(user, sourceUid, "FORK");
    const title = await prisma.title.findFirst({
      where: { uid: source.titleUid, companyUid },
      select: { publicationType: true },
    });
    if (title === null) {
      throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
    }
    assertPublicationTypeFields(title.publicationType, dto);

    const savedStorageUids: string[] = [];
    try {
      const created = await prisma.$transaction(async (tx) => {
        const newEdition = await tx.edition.create({
          data: {
            companyUid,
            titleUid: source.titleUid,
            name: dto.name,
            status: "DRAFT",
            parentEditionUid: source.uid,
            forkReason: dto.forkReason,
            dueDate: source.dueDate,
            printRun: source.printRun,
            outputPresetUid: source.outputPresetUid,
            editionNo: dto.editionNo ?? null,
            printingNo: dto.printingNo ?? null,
            isbn13: dto.isbn13 ?? null,
            volumeNo: dto.volumeNo ?? null,
            issueNo: dto.issueNo ?? null,
            coverDate: dto.coverDate ?? null,
            trimWidthMm: source.trimWidthMm,
            trimHeightMm: source.trimHeightMm,
            bindingType: source.bindingType,
            paperThicknessMm: source.paperThicknessMm,
            boardThicknessMm: source.boardThicknessMm,
            createdUserUid: user.uid,
            updatedUserUid: user.uid,
          },
        });

        const docUidMap = new Map<string, string>();
        const oldDocUids: string[] = [];
        const sourceDocs = await tx.document.findMany({ where: { editionUid: source.uid } });
        for (const doc of sourceDocs) {
          const newDocUid = randomUUID();
          const content = await storage.read(doc.storageUid);
          const newStorageUid = await storage.save("dtp-doc", companyUid, newDocUid, content, "json");
          savedStorageUids.push(newStorageUid);
          await tx.document.create({
            data: {
              uid: newDocUid,
              companyUid,
              editionUid: newEdition.uid,
              title: doc.title,
              storageUid: newStorageUid,
              version: 1,
              isLock: false,
              lockUserUid: null,
              lockExpiresAt: null,
              createdUserUid: user.uid,
              updatedUserUid: user.uid,
            },
          });
          docUidMap.set(doc.uid, newDocUid);
          oldDocUids.push(doc.uid);
        }

        const sourceBooks = await tx.book.findMany({
          where: { editionUid: source.uid },
          include: { documents: true },
        });
        for (const book of sourceBooks) {
          const newBookUid = randomUUID();
          const mappedStyleSource =
            book.styleSourceDocUid !== null ? docUidMap.get(book.styleSourceDocUid) ?? null : null;
          await tx.book.create({
            data: {
              uid: newBookUid,
              companyUid,
              editionUid: newEdition.uid,
              name: book.name,
              description: book.description,
              version: 1,
              styleSourceDocUid: mappedStyleSource,
              ...(book.numberingOptions !== null && {
                numberingOptions: book.numberingOptions as Prisma.InputJsonValue,
              }),
              ...(book.syncOptions !== null && {
                syncOptions: book.syncOptions as Prisma.InputJsonValue,
              }),
              createdUserUid: user.uid,
              updatedUserUid: user.uid,
            },
          });
          for (const bookDoc of book.documents) {
            const mappedDocUid = docUidMap.get(bookDoc.documentUid);
            if (mappedDocUid === undefined) continue;
            await tx.bookDocument.create({
              data: {
                uid: randomUUID(),
                bookUid: newBookUid,
                documentUid: mappedDocUid,
                sortOrder: bookDoc.sortOrder,
                ...(bookDoc.numberingOverride !== null && {
                  numberingOverride: bookDoc.numberingOverride as Prisma.InputJsonValue,
                }),
                ...(bookDoc.cachedPageRange !== null && {
                  cachedPageRange: bookDoc.cachedPageRange as Prisma.InputJsonValue,
                }),
              },
            });
          }
        }

        if (oldDocUids.length > 0) {
          const assetPlacements = await tx.assetPlacement.findMany({
            where: { documentUid: { in: oldDocUids } },
          });
          for (const placement of assetPlacements) {
            const mappedDocUid = docUidMap.get(placement.documentUid);
            if (mappedDocUid === undefined) continue;
            await tx.assetPlacement.create({
              data: {
                companyUid,
                documentUid: mappedDocUid,
                frameId: placement.frameId,
                assetUid: placement.assetUid,
                placedVersionNo: placement.placedVersionNo,
              },
            });
          }

          // ArticlePlacement follows the same placement-index rule as AssetPlacement: the
          // derivative index is re-pointed at the copied document while the article itself is shared.
          const articlePlacements = await tx.articlePlacement.findMany({
            where: { documentUid: { in: oldDocUids } },
          });
          for (const placement of articlePlacements) {
            const mappedDocUid = docUidMap.get(placement.documentUid);
            if (mappedDocUid === undefined) continue;
            await tx.articlePlacement.create({
              data: {
                companyUid,
                editionUid: newEdition.uid,
                documentUid: mappedDocUid,
                storyId: placement.storyId,
                articleUid: placement.articleUid,
                placedVersionNo: placement.placedVersionNo,
              },
            });
          }
        }

        return newEdition;
      });
      logger.log("Edition forked", { sourceUid, newUid: created.uid });
      return formatEdition(created);
    } catch (error) {
      await Promise.all(
        savedStorageUids.map((storageUid) =>
          storage.delete(storageUid).catch((deleteErr: unknown) => {
            logger.warn("Failed to clean up forked document file", { storageUid, error: deleteErr });
          }),
        ),
      );
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, user: AuthUserEntity, uid: string): Promise<void> => {
    const { edition } = await assertEditionAction(user, uid, "EDIT");
    assertEditionEditable(edition);
    await prisma.$transaction(async (tx) => {
      const [documents, books] = await Promise.all([
        tx.document.count({ where: { editionUid: uid } }),
        tx.book.count({ where: { editionUid: uid } }),
      ]);
      if (documents > 0 || books > 0) {
        throw new HttpError(409, "Edition is in use", ErrorCode.ENTITY_IN_USE);
      }
      const deleted = await tx.edition.deleteMany({
        where: { uid, companyUid, status: "DRAFT" },
      });
      if (deleted.count === 0) {
        const latest = await tx.edition.findFirst({ where: { uid, companyUid } });
        if (latest === null) {
          throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
        }
        assertEditionEditable(latest);
      }
    });
    logger.log("Edition deleted", { uid });
  };
}
