import { randomUUID } from "node:crypto";
import { acquireDocumentContentLock, Prisma, prisma, type Document } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertEditionAction,
  assertEditionEditable,
  assertEditionMutable,
  listViewableEditionUids,
  loadEditionOwned,
  resolveEditionRoles,
} from "@/lib/edition-guard";
import {
  assertUserOwnership,
  resolveEffectivePresetOptions,
} from "@/lib/scope-assertions";
import { isAdmin } from "@/lib/request-guards";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  type ContentPutRequest,
  type CreateDocumentExportRequest,
  type CreateDocumentRequest,
  type DocumentContentResponse,
  type DocumentListQuery,
  type DocumentResponse,
  type EditionStatus,
  type OutputJobCreatedResponse,
  type UpdateDocumentRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { readDocumentTemplateContent } from "@/modules/document-template";
import { scanAssetPlacements } from "./content-scanner";
import { calcLockExpiresAt, formatLiveLock, isLockOwnedBySession, isLockValid } from "./lock";
import {
  acquireSortedAssetLocks,
  buildMinimalDocumentData,
  buildSessionWritableLockWhere,
  buildWritableLockWhere,
  syncAssetPlacements,
} from "./placement-sync";

const logger = createLogger("DocumentService");

export const formatDocument = (doc: Document): DocumentResponse => ({
  uid: doc.uid,
  companyUid: doc.companyUid,
  editionUid: doc.editionUid,
  title: doc.title,
  storageUid: doc.storageUid,
  version: doc.version,
  ...formatLiveLock(doc, new Date()),
  assignedUserUid: doc.assignedUserUid,
  createdUserUid: doc.createdUserUid,
  updatedUserUid: doc.updatedUserUid,
  createdAt: doc.createdAt.toISOString(),
  updatedAt: doc.updatedAt.toISOString(),
});

const resolveExportAction = (
  status: EditionStatus,
): "EXPORT_PROOF" | "EXPORT_FINAL" | "EXPORT_RERUN" => {
  if (status === "DRAFT" || status === "IN_REVIEW") return "EXPORT_PROOF";
  if (status === "APPROVED") return "EXPORT_FINAL";
  if (status === "PUBLISHED") return "EXPORT_RERUN";
  throw new HttpError(409, "Archived editions cannot be exported", ErrorCode.EDITION_STATUS_CONFLICT);
};

export class DocumentService {
  private loadDocumentOwned = async (companyUid: string, uid: string): Promise<Document> => {
    const doc = await prisma.document.findUnique({ where: { uid } });
    if (!doc || doc.companyUid !== companyUid) {
      throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
    }
    return doc;
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateDocumentRequest,
  ): Promise<DocumentResponse> => {
    const { edition } = await assertEditionAction(user, dto.editionUid, "EDIT");
    assertEditionEditable(edition);
    const uid = randomUUID();
    const initialContent =
      dto.documentTemplateUid !== undefined
        ? await readDocumentTemplateContent(
            companyUid,
            dto.documentTemplateUid,
            edition.titleUid,
          )
        : Buffer.from(JSON.stringify(buildMinimalDocumentData()));
    const storageUid = await storage.save(
      "dtp-doc",
      companyUid,
      uid,
      initialContent,
      "json",
    );
    try {
      const doc = await prisma.document.create({
        data: {
          uid,
          companyUid,
          editionUid: dto.editionUid,
          title: dto.title,
          storageUid,
          version: 1,
          createdUserUid: user.uid,
          updatedUserUid: user.uid,
        },
      });
      logger.log("Document created", { uid });
      return formatDocument(doc);
    } catch (error) {
      await storage.delete(storageUid).catch((err: unknown) => {
        logger.warn("Failed to clean up document file", { err, storageUid });
      });
      return throwPrismaAsHttpError(error);
    }
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: DocumentListQuery,
  ): Promise<{
    items: DocumentResponse[];
    total: number;
    page: number | undefined;
    limit: number | undefined;
  }> => {
    const { page, limit, editionUid, assignedToMe } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    let where: Prisma.DocumentWhereInput = { companyUid };
    if (editionUid !== undefined) {
      await assertEditionAction(user, editionUid, "VIEW");
      where = { companyUid, editionUid };
    } else if (!isAdmin(user)) {
      const editionUids = await listViewableEditionUids(companyUid, user);
      where = { companyUid, editionUid: { in: editionUids } };
    }
    if (assignedToMe === true) {
      where = { ...where, assignedUserUid: user.uid };
    }

    const skip = page !== undefined && effectiveLimit !== undefined ? (page - 1) * effectiveLimit : undefined;
    const rows = effectiveLimit !== undefined && skip !== undefined
      ? await prisma.document.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: effectiveLimit,
        })
      : await prisma.document.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.document.count({ where });
    return { items: rows.map(formatDocument), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentResponse> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, doc.editionUid, "VIEW");
    return formatDocument(doc);
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateDocumentRequest,
  ): Promise<DocumentResponse> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    if (dto.assignedUserUid !== undefined && dto.assignedUserUid !== null) {
      await assertUserOwnership(companyUid, dto.assignedUserUid);
    }
    const updated = await prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, uid);
      const currentEdition = await tx.edition.findFirst({
        where: { uid: doc.editionUid, companyUid },
      });
      if (currentEdition === null) {
        throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
      }
      assertEditionMutable(currentEdition);
      assertEditionEditable(currentEdition);
      const now = new Date();
      const result = await tx.document.updateMany({
        where: { uid, companyUid, ...buildWritableLockWhere(user.uid, now) },
        data: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.assignedUserUid !== undefined && {
            assignedUserUid: dto.assignedUserUid,
          }),
          version: { increment: 1 },
          updatedUserUid: user.uid,
        },
      });
      if (result.count === 0) {
        const latest = await tx.document.findFirst({ where: { uid, companyUid } });
        if (latest === null) {
          throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
        }
        throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
      }
      const row = await tx.document.findFirst({ where: { uid, companyUid } });
      if (row === null) {
        throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
      }
      return row;
    });
    return formatDocument(updated);
  };

  delete = async (companyUid: string, user: AuthUserEntity, uid: string): Promise<void> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    await prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, uid);
      const currentEdition = await tx.edition.findFirst({
        where: { uid: doc.editionUid, companyUid },
      });
      if (currentEdition === null) {
        throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
      }
      assertEditionMutable(currentEdition);
      assertEditionEditable(currentEdition);

      const affectedBooks = await tx.book.findMany({
        where: { companyUid, styleSourceDocUid: uid },
        select: { uid: true },
      });
      const now = new Date();
      const deleted = await tx.document.deleteMany({
        where: { uid, companyUid, ...buildWritableLockWhere(user.uid, now) },
      });
      if (deleted.count === 0) {
        const latest = await tx.document.findFirst({ where: { uid, companyUid } });
        if (latest === null) {
          throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
        }
        throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
      }
      for (const book of affectedBooks) {
        const firstRemaining = await tx.bookDocument.findFirst({
          where: { bookUid: book.uid },
          orderBy: { sortOrder: "asc" },
          select: { documentUid: true },
        });
        await tx.book.update({
          where: { uid: book.uid },
          data: { styleSourceDocUid: firstRemaining?.documentUid ?? null },
        });
      }
    });
    await storage.delete(doc.storageUid).catch((err: unknown) => {
      logger.warn("Failed to delete document file", { err, storageUid: doc.storageUid });
    });
    logger.log("Document deleted", { uid });
  };

  getContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentContentResponse> => {
    const initial = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, initial.editionUid, "VIEW");
    return prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, uid);
      const doc = await tx.document.findUnique({ where: { uid } });
      if (doc === null || doc.companyUid !== companyUid) {
        throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
      }
      const buffer = await storage.read(doc.storageUid);
      const data = JSON.parse(buffer.toString("utf-8")) as unknown;
      return { data, version: doc.version };
    });
  };

  putContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: ContentPutRequest,
  ): Promise<{ version: number }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);

    const now = new Date();
    if (
      isLockValid(doc, now) &&
      !isLockOwnedBySession(doc, user.uid, dto.sessionId, now)
    ) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    if (dto.baseVersion !== doc.version) {
      throw new HttpError(409, "Document version conflict", ErrorCode.VERSION_CONFLICT);
    }

    const refs = scanAssetPlacements(dto.data);
    const assetUids = [...new Set(refs.map((ref) => ref.assetUid))];
    const existingAssets = assetUids.length > 0
      ? await prisma.asset.findMany({
          where: { companyUid, uid: { in: assetUids } },
          select: { uid: true },
        })
      : [];
    const existingSet = new Set(existingAssets.map((asset) => asset.uid));
    for (const assetUid of assetUids) {
      if (!existingSet.has(assetUid)) {
        logger.warn("Skipping placement for unknown asset", { documentUid: uid, assetUid });
      }
    }
    const validRefs = refs.filter((ref) => existingSet.has(ref.assetUid));
    const newVersion = dto.baseVersion + 1;
    const stagedStorageUid = await storage.save(
      "dtp-doc",
      companyUid,
      randomUUID(),
      Buffer.from(JSON.stringify(dto.data)),
      "json",
    );
    try {
      await prisma.$transaction(async (tx) => {
        await acquireDocumentContentLock(tx, uid);
        const currentEdition = await tx.edition.findFirst({
          where: { uid: doc.editionUid, companyUid },
        });
        if (!currentEdition) {
          throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
        }
        assertEditionMutable(currentEdition);
        assertEditionEditable(currentEdition);
        let refsToSync = validRefs;
        if (validRefs.length > 0) {
          const assetUidsToLock = validRefs.map((ref) => ref.assetUid);
          await acquireSortedAssetLocks(tx, assetUidsToLock);
          const liveAssets = await tx.asset.findMany({
            where: { companyUid, uid: { in: assetUidsToLock } },
            select: { uid: true },
          });
          const liveSet = new Set(liveAssets.map((asset) => asset.uid));
          refsToSync = validRefs.filter((ref) => liveSet.has(ref.assetUid));
        }
        const updated = await tx.document.updateMany({
          where: {
            uid,
            companyUid,
            version: dto.baseVersion,
            ...buildSessionWritableLockWhere(user.uid, now, dto.sessionId),
          },
          data: {
            storageUid: stagedStorageUid,
            version: { increment: 1 },
            updatedUserUid: user.uid,
          },
        });
        if (updated.count === 0) {
          const current = await tx.document.findUnique({
            where: { uid },
            select: {
              version: true,
              isLock: true,
              lockUserUid: true,
              lockSessionId: true,
              lockExpiresAt: true,
            },
          });
          if (
            current !== null &&
            isLockValid(current, new Date()) &&
            !isLockOwnedBySession(current, user.uid, dto.sessionId, new Date())
          ) {
            throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
          }
          throw new HttpError(409, "Document version conflict", ErrorCode.VERSION_CONFLICT);
        }
        await syncAssetPlacements(tx, companyUid, uid, refsToSync);
      });
    } catch (error) {
      await storage.delete(stagedStorageUid).catch((err: unknown) => {
        logger.warn("Failed to clean up staged document content", { err, stagedStorageUid });
      });
      throw error;
    }
    // The new immutable content file is already referenced by the committed row.
    // Remove the previous file only after the pointer and placements commit.
    await storage.delete(doc.storageUid).catch((err: unknown) => {
      logger.warn("Failed to clean up previous document content", { err, storageUid: doc.storageUid });
    });

    return { version: newVersion };
  };

  lock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    sessionId: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, doc.editionUid, "EDIT");
    const now = new Date();
    if (isLockValid(doc, now) && !isLockOwnedBySession(doc, user.uid, sessionId, now)) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const locked = await prisma.document.updateMany({
      where: {
        uid,
        companyUid,
        OR: [
          { isLock: false },
          { lockExpiresAt: null },
          { lockExpiresAt: { lte: now } },
          { lockUserUid: user.uid, lockSessionId: sessionId },
        ],
      },
      data: {
        isLock: true,
        lockUserUid: user.uid,
        lockSessionId: sessionId,
        lockExpiresAt,
        updatedUserUid: user.uid,
      },
    });
    if (locked.count === 0) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  heartbeat = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    sessionId: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const now = new Date();
    if (!isLockOwnedBySession(doc, user.uid, sessionId, now)) {
      throw new HttpError(409, "Document lock is not held by the caller", ErrorCode.DOCUMENT_LOCKED);
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const extended = await prisma.document.updateMany({
      where: {
        uid,
        companyUid,
        isLock: true,
        lockUserUid: user.uid,
        lockSessionId: sessionId,
        lockExpiresAt: { gt: now },
      },
      data: { lockExpiresAt },
    });
    if (extended.count === 0) {
      throw new HttpError(409, "Document lock is not held by the caller", ErrorCode.DOCUMENT_LOCKED);
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  unlock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    force: boolean,
    sessionId?: string,
  ): Promise<{ wasLocked: boolean; lockUserUid: string | null }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const wasLocked = doc.isLock;
    const previousLockUserUid = doc.lockUserUid;
    const now = new Date();
    if (force) {
      await assertEditionAction(user, doc.editionUid, "FORCE_UNLOCK");
    } else if (isLockValid(doc, now)) {
      if (!isLockOwnedBySession(doc, user.uid, sessionId, now)) {
        throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
      }
    } else if (doc.lockUserUid !== user.uid) {
      const edition = await loadEditionOwned(companyUid, doc.editionUid);
      const roles = await resolveEditionRoles(user, edition);
      if (roles.size === 0) {
        throw new HttpError(403, "Role denied", ErrorCode.ROLE_DENIED);
      }
    }
    const unlocked = await prisma.document.updateMany({
      where: {
        uid,
        companyUid,
        ...(force ? {} : buildWritableLockWhere(user.uid, now)),
      },
      data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
    });
    if (unlocked.count === 0) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    return { wasLocked, lockUserUid: previousLockUserUid };
  };

  exportPdf = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: CreateDocumentExportRequest,
  ): Promise<OutputJobCreatedResponse & { resolvedPresetUid: string | null }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const edition = await loadEditionOwned(companyUid, doc.editionUid);
    const roles = await resolveEditionRoles(user, edition);
    if (roles.size === 0) {
      throw new HttpError(403, "Role denied for edition action", ErrorCode.ROLE_DENIED);
    }
    const action = resolveExportAction(edition.status as EditionStatus);
    await assertEditionAction(user, doc.editionUid, action);
    const effectivePresetUid = dto.outputPresetUid ?? edition.outputPresetUid;
    const { resolvedPresetUid, resolvedOptions } = await resolveEffectivePresetOptions(
      companyUid,
      effectivePresetUid,
      dto.options,
    );
    const resolvedOptionsJson: Prisma.InputJsonValue | undefined =
      resolvedOptions !== undefined ? (resolvedOptions as unknown as Prisma.InputJsonValue) : undefined;
    try {
      const job = await prisma.$transaction(async (tx) => {
        const latestEdition = await tx.edition.findFirst({
          where: { uid: doc.editionUid, companyUid },
        });
        if (latestEdition === null) {
          throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
        }
        const latestAction = resolveExportAction(latestEdition.status);
        if (latestAction !== action) {
          throw new HttpError(409, "Edition status changed concurrently", ErrorCode.EDITION_STATUS_CONFLICT);
        }
        return tx.outputJob.create({
          data: {
            companyUid,
            editionUid: doc.editionUid,
            targetType: "DOCUMENT",
            documentUid: doc.uid,
            outputPresetUid: effectivePresetUid,
            ...(resolvedOptionsJson !== undefined && { options: resolvedOptionsJson }),
            status: "QUEUED",
            createdUserUid: user.uid,
          },
        });
      });
      logger.log("OutputJob queued", { jobUid: job.uid, documentUid: doc.uid });
      return { jobUid: job.uid, status: "QUEUED", resolvedPresetUid };
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}
