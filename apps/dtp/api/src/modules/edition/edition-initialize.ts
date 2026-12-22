import { randomUUID } from "node:crypto";
import {
  LogAction,
  LogModule,
  prisma,
  type Book,
  type BookCompositionTemplate,
  type Document,
  type Edition,
  type RoleAssignment,
  type Title,
} from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertCompanyPlanner,
  assertTitleRole,
} from "@/lib/edition-guard";
import {
  acquireCompanyQuotaLock,
  assertOutputPresetOwnership,
  assertUserOwnership,
  getCompanyLimits,
} from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import { logService } from "@/modules/log/log.service";
import type {
  BookSummaryResponse,
  InitializeEditionRequest,
  InitializeEditionResponse,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { formatRoleAssignment } from "@/modules/admin/role-assignment/role-assignment.service";
import { formatDocument } from "@/modules/document/document.service";
import { formatTitle, toJsonInput } from "@/modules/title/title.service";
import {
  assertPublicationTypeFields,
  formatEdition,
} from "./edition.service";

// D3: 인스턴스는 템플릿과 독립 — sourceUid는 정보성 기록(재적용 씨앗), 템플릿 후속 변경의 영향 없음.
const logger = createLogger("EditionInitializeService");

const formatBookSummary = (
  book: Book,
  documentCount: number,
): BookSummaryResponse => ({
  uid: book.uid,
  companyUid: book.companyUid,
  editionUid: book.editionUid,
  name: book.name,
  description: book.description,
  version: book.version,
  styleSourceDocUid: book.styleSourceDocUid,
  sourceCompositionUid: book.sourceCompositionUid,
  documentCount,
  createdAt: book.createdAt.toISOString(),
  updatedAt: book.updatedAt.toISOString(),
});

export class EditionInitializeService {
  initialize = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: InitializeEditionRequest,
  ): Promise<InitializeEditionResponse> => {
    if (dto.titleUid !== undefined) {
      await assertTitleRole(user, dto.titleUid, "PLANNER");
    } else {
      await assertCompanyPlanner(user);
    }

    const outputPresetUid = dto.edition.outputPresetUid ?? null;
    if (outputPresetUid !== null) {
      await assertOutputPresetOwnership(companyUid, outputPresetUid);
    }

    const assigneeUids = [
      ...new Set(
        dto.items
          .map((item) => item.assigneeUserUid)
          .filter((uid): uid is string => uid !== undefined),
      ),
    ];
    for (const assigneeUid of assigneeUids) {
      await assertUserOwnership(companyUid, assigneeUid);
    }

    let result: {
      edition: Edition;
      documents: Document[];
      book: Book | null;
      createdTitle: Title | null;
      assignments: RoleAssignment[];
    };
    const savedStorageUids: string[] = [];
    try {
      result = await prisma.$transaction(async (tx) => {
        let createdTitle: Title | null = null;
        if (dto.newTitle !== undefined) {
          await acquireCompanyQuotaLock(tx, companyUid);
          const limits = await getCompanyLimits(companyUid, tx);
          const count = await tx.title.count({ where: { companyUid } });
          if (limits.maxTitles > 0 && count >= limits.maxTitles) {
            throw new HttpError(422, "Title limit exceeded", ErrorCode.TITLE_LIMIT_EXCEEDED);
          }
          createdTitle = await tx.title.create({
            data: {
              companyUid,
              publicationType: dto.newTitle.publicationType,
              name: dto.newTitle.name,
              subtitle: dto.newTitle.subtitle ?? null,
              imprint: dto.newTitle.imprint ?? null,
              series: dto.newTitle.series ?? null,
              issn: dto.newTitle.issn ?? null,
              authorsJson: toJsonInput(dto.newTitle.authorsJson),
              onixMetadata: toJsonInput(dto.newTitle.onixMetadata),
              createdUserUid: user.uid,
              updatedUserUid: user.uid,
            },
          });
        }

        const titleUid = createdTitle?.uid ?? dto.titleUid;
        if (titleUid === undefined) {
          throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
        }
        const titleRow =
          createdTitle ??
          (await tx.title.findFirst({
            where: { uid: titleUid, companyUid },
            select: {
              uid: true,
              companyUid: true,
              publicationType: true,
              name: true,
              subtitle: true,
              imprint: true,
              series: true,
              authorsJson: true,
              issn: true,
              onixMetadata: true,
              sort: true,
              isUse: true,
              createdAt: true,
              updatedAt: true,
            },
          }));
        if (titleRow === null) {
          throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
        }
        const publicationType = titleRow.publicationType;
        assertPublicationTypeFields(publicationType, dto.edition);

        let compositionTemplate: BookCompositionTemplate | null = null;
        let compositionSlotUids: ReadonlySet<string> | null = null;
        let compositionSlotExpectedPages: ReadonlyMap<string, number | null> | null = null;
        if (dto.bookCompositionUid !== undefined) {
          compositionTemplate = await tx.bookCompositionTemplate.findUnique({
            where: { uid: dto.bookCompositionUid },
          });
          if (compositionTemplate === null) {
            throw new HttpError(
              404,
              "Book composition template not found",
              ErrorCode.NOT_FOUND,
            );
          }
          if (compositionTemplate.companyUid !== companyUid) {
            throw new HttpError(
              403,
              "Book composition template does not belong to your company",
              ErrorCode.SCOPE_MISMATCH,
            );
          }
          if (!compositionTemplate.isUse) {
            throw new HttpError(
              422,
              "Book composition template is inactive",
              ErrorCode.VALIDATION_ERROR,
            );
          }
          if (
            compositionTemplate.titleUid !== null &&
            compositionTemplate.titleUid !== titleUid
          ) {
            throw new HttpError(
              422,
              "Book composition template belongs to a different title",
              ErrorCode.VALIDATION_ERROR,
            );
          }
          const slotRows = await tx.bookCompositionTemplateItem.findMany({
            where: { compositionUid: compositionTemplate.uid },
            select: { uid: true, expectedPages: true },
          });
          compositionSlotUids = new Set(slotRows.map((row) => row.uid));
          compositionSlotExpectedPages = new Map(
            slotRows.map((row) => [row.uid, row.expectedPages] as const),
          );
        }

        const edition = await tx.edition.create({
          data: {
            companyUid,
            titleUid,
            name: dto.edition.name,
            status: "DRAFT",
            forkReason: "NEW",
            parentEditionUid: null,
            dueDate: dto.edition.dueDate ?? null,
            printRun: dto.edition.printRun ?? null,
            outputPresetUid,
            editionNo: dto.edition.editionNo ?? null,
            printingNo: dto.edition.printingNo ?? null,
            isbn13: dto.edition.isbn13 ?? null,
            volumeNo: dto.edition.volumeNo ?? null,
            issueNo: dto.edition.issueNo ?? null,
            coverDate: dto.edition.coverDate ?? null,
            trimWidthMm: dto.edition.trimWidthMm ?? null,
            trimHeightMm: dto.edition.trimHeightMm ?? null,
            bindingType: dto.edition.bindingType ?? null,
            paperThicknessMm: dto.edition.paperThicknessMm ?? null,
            boardThicknessMm: dto.edition.boardThicknessMm ?? null,
            createdUserUid: user.uid,
            updatedUserUid: user.uid,
          },
        });

        const documents: Document[] = [];
        for (const item of dto.items) {
          const template = await tx.documentTemplate.findUnique({
            where: { uid: item.documentTemplateUid },
          });
          if (template === null) {
            throw new HttpError(404, "Document template not found", ErrorCode.NOT_FOUND);
          }
          if (template.companyUid !== companyUid) {
            throw new HttpError(
              403,
              "Document template does not belong to your company",
              ErrorCode.SCOPE_MISMATCH,
            );
          }
          if (!template.isUse) {
            throw new HttpError(
              422,
              "Document template is inactive",
              ErrorCode.VALIDATION_ERROR,
            );
          }
          if (template.titleUid !== null && template.titleUid !== titleUid) {
            throw new HttpError(
              422,
              "Document template belongs to a different title",
              ErrorCode.VALIDATION_ERROR,
            );
          }
          if (
            compositionSlotUids !== null &&
            item.sourceSlotUid !== undefined &&
            !compositionSlotUids.has(item.sourceSlotUid)
          ) {
            throw new HttpError(
              422,
              "Book composition slot mismatch",
              ErrorCode.VALIDATION_ERROR,
            );
          }
          const content = await storage.read(template.storageUid);
          const newDocUid = randomUUID();
          const newStorageUid = await storage.save(
            "dtp-doc",
            companyUid,
            newDocUid,
            content,
            "json",
          );
          savedStorageUids.push(newStorageUid);
          const doc = await tx.document.create({
            data: {
              uid: newDocUid,
              companyUid,
              editionUid: edition.uid,
              title: item.documentName,
              storageUid: newStorageUid,
              version: 1,
              isLock: false,
              lockUserUid: null,
              lockExpiresAt: null,
              assignedUserUid: item.assigneeUserUid ?? null,
              createdUserUid: user.uid,
              updatedUserUid: user.uid,
            },
          });
          documents.push(doc);
        }

        const styleSourceIndex = dto.items.findIndex((item) => item.isStyleSource === true);
        const styleSourceDocUid =
          documents[styleSourceIndex >= 0 ? styleSourceIndex : 0]?.uid ?? null;

        let book: Book | null = null;
        if (dto.bookName !== undefined) {
          const createdBook = await tx.book.create({
            data: {
              companyUid,
              editionUid: edition.uid,
              name: dto.bookName,
              styleSourceDocUid,
              sourceCompositionUid: dto.bookCompositionUid ?? null,
              ...(dto.bookCompositionUid !== undefined &&
                compositionTemplate !== null &&
                compositionTemplate.numberingOptions !== null && {
                  numberingOptions: toJsonInput(compositionTemplate.numberingOptions),
                }),
              createdUserUid: user.uid,
              updatedUserUid: user.uid,
            },
          });
          await tx.bookDocument.createMany({
            data: documents.map((doc, index) => {
              const sourceSlotUid = dto.items[index]?.sourceSlotUid ?? null;
              const expectedPages =
                sourceSlotUid !== null && compositionSlotExpectedPages !== null
                  ? compositionSlotExpectedPages.get(sourceSlotUid) ?? null
                  : null;
              return {
                bookUid: createdBook.uid,
                documentUid: doc.uid,
                sourceSlotUid,
                expectedPages,
                sortOrder: index,
              };
            }),
          });
          book = createdBook;
        }

        const assignments: RoleAssignment[] = [];
        for (const assigneeUid of assigneeUids) {
          const assignment = await tx.roleAssignment.create({
            data: {
              companyUid,
              userUid: assigneeUid,
              deptUid: null,
              titleUid: null,
              editionUid: edition.uid,
              role: "EDITOR",
              effect: "ALLOW",
            },
          });
          assignments.push(assignment);
        }

        return { edition, documents, book, createdTitle, assignments };
      });
    } catch (error) {
      await Promise.all(
        savedStorageUids.map((storageUid) =>
          storage.delete(storageUid).catch((deleteErr: unknown) => {
            logger.warn("Failed to clean up initialized document file", {
              storageUid,
              error: deleteErr,
            });
          }),
        ),
      );
      return throwPrismaAsHttpError(error, { name: "name" });
    }

    const actor = {
      companyUid,
      userUid: user.uid,
      userLoginId: user.loginId,
      userName: user.name,
      userRoles: { companyRole: user.companyRole },
    };
    if (result.createdTitle !== null) {
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.TITLE,
        entityType: "Title",
        entityUid: result.createdTitle.uid,
        after: {
          name: result.createdTitle.name,
          publicationType: result.createdTitle.publicationType,
        },
      });
    }
    await logService.log(actor, {
      action: LogAction.CREATE,
      module: LogModule.EDITION,
      entityType: "Edition",
      entityUid: result.edition.uid,
      after: { name: result.edition.name, titleUid: result.edition.titleUid },
      metadata: {
        initialize: true,
        documentCount: result.documents.length,
        bookCreated: result.book !== null,
        ...(dto.bookCompositionUid !== undefined && {
          bookCompositionUid: dto.bookCompositionUid,
        }),
      },
    });

    logger.log("Edition initialized", {
      editionUid: result.edition.uid,
      documentCount: result.documents.length,
    });

    return {
      edition: formatEdition(result.edition),
      documents: result.documents.map(formatDocument),
      book:
        result.book !== null
          ? formatBookSummary(result.book, result.documents.length)
          : null,
      createdTitle:
        result.createdTitle !== null ? formatTitle(result.createdTitle) : null,
      assignments: result.assignments.map(formatRoleAssignment),
    };
  };
}
