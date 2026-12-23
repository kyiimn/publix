import { randomUUID } from "node:crypto";
import {
  acquireAdvisoryLock,
  acquireDocumentContentLock,
  Prisma,
  prisma,
  type Book,
  type BookDocument,
  type Document,
} from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertEditionAction,
  assertEditionEditable,
  assertEditionMutable,
  listViewableEditionUids,
  loadEditionOwned,
} from "@/lib/edition-guard";
import { resolveEffectivePresetOptions } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  type AddBookDocumentRequest,
  type BatchUpdateBookDocumentsRequest,
  type BookBatchUpdateResponse,
  type BookCachedPageRangeDto,
  type BookDetailResponse,
  type BookDocumentItemResponse,
  type BookDocumentNumberingOverrideDto,
  type BookListSeedsDto,
  type BookListQuery,
  type BookListResponse,
  type BookNoteSeedsDto,
  type BookNumberingOptionsDto,
  type BookSummaryResponse,
  type BookSyncOptionsDto,
  type CreateBookRequest,
  type EditionStatus,
  type EnqueueBookPdfRequest,
  type MarkNumberingRefreshedRequest,
  type OutputJobCreatedResponse,
  type PackageBookRequest,
  type ReorderBookDocumentsRequest,
  type UpdateBookDocumentRequest,
  type UpdateBookRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { scanAssetPlacements } from "@/modules/document/content-scanner";
import { formatLiveLock, isLockValid } from "@/modules/document/lock";
import { readDocumentTemplateContent } from "@/modules/document-template";
import {
  acquireSortedAssetLocks,
  buildWritableLockWhere,
  syncAssetPlacements,
} from "@/modules/document/placement-sync";
import { BookBatchConflictError } from "./book.types";

const logger = createLogger("BookService");

type BookDocumentWithDocument = BookDocument & {
  document: Document & { lockUser: { name: string } | null };
};

type BookDetailRow = Book & { documents: BookDocumentWithDocument[] };

const toInputJson = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

export const formatBookSummary = (
  book: Book & { _count: { documents: number } },
): BookSummaryResponse => ({
  uid: book.uid,
  companyUid: book.companyUid,
  editionUid: book.editionUid,
  name: book.name,
  description: book.description,
  version: book.version,
  styleSourceDocUid: book.styleSourceDocUid,
  sourceCompositionUid: book.sourceCompositionUid,
  documentCount: book._count.documents,
  createdAt: book.createdAt.toISOString(),
  updatedAt: book.updatedAt.toISOString(),
});

const formatDocumentItem = (bd: BookDocumentWithDocument): BookDocumentItemResponse => ({
  uid: bd.uid,
  documentUid: bd.documentUid,
  title: bd.document.title,
  sourceRef: bd.documentUid,
  sourceSlotUid: bd.sourceSlotUid,
  expectedPages: bd.expectedPages,
  assignedUserUid: bd.document.assignedUserUid,
  sortOrder: bd.sortOrder,
  ...(bd.numberingOverride !== null && {
    numbering: bd.numberingOverride as unknown as BookDocumentNumberingOverrideDto,
  }),
  ...(bd.cachedPageRange !== null && {
    cachedPageRange: bd.cachedPageRange as unknown as BookCachedPageRangeDto,
  }),
  ...(bd.cachedListSeeds !== null && {
    cachedListSeeds: bd.cachedListSeeds as unknown as BookListSeedsDto,
  }),
  ...(bd.cachedNoteSeeds !== null && {
    cachedNoteSeeds: bd.cachedNoteSeeds as unknown as BookNoteSeedsDto,
  }),
  version: bd.document.version,
  ...formatLiveLock(bd.document, new Date()),
  lockUserName: isLockValid(bd.document, new Date()) ? bd.document.lockUser?.name ?? null : null,
  documentContentUpdatedAt: bd.document.contentSavedAt.toISOString(),
  numberingRefreshedAt: bd.numberingRefreshedAt.toISOString(),
});

const formatDetail = (book: BookDetailRow): BookDetailResponse => ({
  uid: book.uid,
  companyUid: book.companyUid,
  editionUid: book.editionUid,
  name: book.name,
  description: book.description,
  version: book.version,
  styleSourceDocUid: book.styleSourceDocUid,
  sourceCompositionUid: book.sourceCompositionUid,
  numberingOptions:
    book.numberingOptions !== null
      ? (book.numberingOptions as unknown as BookNumberingOptionsDto)
      : null,
  syncOptions:
    book.syncOptions !== null ? (book.syncOptions as unknown as BookSyncOptionsDto) : null,
  documents: book.documents.map(formatDocumentItem),
  createdAt: book.createdAt.toISOString(),
  updatedAt: book.updatedAt.toISOString(),
});

const resolveBookExportAction = (
  status: EditionStatus,
): "EXPORT_FINAL" | "EXPORT_RERUN" => {
  if (status === "APPROVED") return "EXPORT_FINAL";
  if (status === "PUBLISHED") return "EXPORT_RERUN";
  throw new HttpError(
    409,
    "북 내보내기는 승인(APPROVED) 또는 발행(PUBLISHED)된 발행본에서만 가능합니다.",
    ErrorCode.EDITION_STATUS_CONFLICT,
  );
};

const assertEditionEditableInTx = async (
  tx: Prisma.TransactionClient,
  companyUid: string,
  editionUid: string,
): Promise<void> => {
  const currentEdition = await tx.edition.findFirst({
    where: { uid: editionUid, companyUid },
  });
  if (!currentEdition) {
    throw new HttpError(404, "발행본을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
  }
  assertEditionMutable(currentEdition);
  assertEditionEditable(currentEdition);
};

export class BookService {
  private loadBookOwned = async (companyUid: string, uid: string): Promise<Book> => {
    const book = await prisma.book.findUnique({ where: { uid } });
    if (!book || book.companyUid !== companyUid) {
      throw new HttpError(404, "북을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    return book;
  };

  private loadBookDetail = async (
    companyUid: string,
    uid: string,
  ): Promise<BookDetailResponse> => {
    const book = await prisma.book.findUnique({
      where: { uid },
      include: {
        documents: {
          orderBy: { sortOrder: "asc" },
          include: {
            document: { include: { lockUser: { select: { name: true } } } },
          },
        },
      },
    });
    if (!book || book.companyUid !== companyUid) {
      throw new HttpError(404, "북을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    return formatDetail(book);
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: BookListQuery,
  ): Promise<BookListResponse> => {
    let editionIds: string[];
    if (query.editionUid !== undefined) {
      await assertEditionAction(user, query.editionUid, "VIEW");
      editionIds = [query.editionUid];
    } else {
      editionIds = await listViewableEditionUids(companyUid, user);
    }
    if (editionIds.length === 0) return { items: [], total: 0 };
    const books = await prisma.book.findMany({
      where: {
        companyUid,
        editionUid: { in: editionIds },
        ...(query.documentUid !== undefined && {
          documents: { some: { documentUid: query.documentUid } },
        }),
      },
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { documents: true } } },
    });
    return { items: books.map(formatBookSummary), total: books.length };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<BookDetailResponse> => {
    const book = await this.loadBookOwned(companyUid, uid);
    await assertEditionAction(user, book.editionUid, "VIEW");
    return this.loadBookDetail(companyUid, uid);
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateBookRequest,
  ): Promise<BookDetailResponse> => {
    const { edition } = await assertEditionAction(user, dto.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    const book = await prisma.book.create({
      data: {
        companyUid,
        editionUid: dto.editionUid,
        name: dto.name,
        ...(dto.description !== undefined && { description: dto.description }),
        createdUserUid: user.uid,
        updatedUserUid: user.uid,
      },
    });
    logger.log("Book created", { uid: book.uid, editionUid: book.editionUid });
    return this.loadBookDetail(companyUid, book.uid);
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateBookRequest,
  ): Promise<BookDetailResponse> => {
    const book = await this.loadBookOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-book:${uid}`);
      await assertEditionEditableInTx(tx, companyUid, book.editionUid);
      if (dto.styleSourceDocUid !== undefined && dto.styleSourceDocUid !== null) {
        const link = await tx.bookDocument.findUnique({
          where: { bookUid_documentUid: { bookUid: uid, documentUid: dto.styleSourceDocUid } },
          select: { uid: true },
        });
        if (!link) {
          throw new HttpError(
            422,
            "스타일 소스 문서가 이 북에 속해 있지 않습니다.",
            ErrorCode.VALIDATION_ERROR,
          );
        }
      }
      const updated = await tx.book.updateMany({
        where: { uid, companyUid, version: dto.version },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.styleSourceDocUid !== undefined && { styleSourceDocUid: dto.styleSourceDocUid }),
          ...(dto.numberingOptions !== undefined && {
            numberingOptions:
              dto.numberingOptions === null ? Prisma.DbNull : toInputJson(dto.numberingOptions),
          }),
          ...(dto.syncOptions !== undefined && {
            syncOptions: dto.syncOptions === null ? Prisma.DbNull : toInputJson(dto.syncOptions),
          }),
          version: { increment: 1 },
          updatedUserUid: user.uid,
        },
      });
      if (updated.count === 0) {
        const current = await tx.book.findUnique({
          where: { uid },
          select: { version: true, companyUid: true },
        });
        if (!current || current.companyUid !== companyUid) {
          throw new HttpError(404, "북을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
        }
        throw new HttpError(409, "북 버전이 이미 갱신되었습니다. 다시 불러오세요.", ErrorCode.VERSION_CONFLICT);
      }
    });
    return this.loadBookDetail(companyUid, uid);
  };

  delete = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<void> => {
    const book = await this.loadBookOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-book:${uid}`);
      await assertEditionEditableInTx(tx, companyUid, book.editionUid);
      const activeJobs = await tx.outputJob.count({
        where: { bookUid: uid, status: { in: ["QUEUED", "RUNNING"] } },
      });
      if (activeJobs > 0) {
        throw new HttpError(
          409,
          "출력 작업이 대기 중이거나 실행 중인 동안에는 북을 삭제할 수 없습니다.",
          ErrorCode.ENTITY_IN_USE,
        );
      }
      await tx.book.delete({ where: { uid } });
    });
    logger.log("Book deleted", { uid });
  };

  addDocument = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: AddBookDocumentRequest,
  ): Promise<BookDocumentItemResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);

    if (dto.documentUid !== undefined) {
      const targetDocUid = dto.documentUid;
      const doc = await prisma.document.findUnique({
        where: { uid: targetDocUid },
        select: { uid: true, companyUid: true, editionUid: true },
      });
      if (!doc || doc.companyUid !== companyUid) {
        throw new HttpError(404, "문서를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      if (doc.editionUid !== book.editionUid) {
        throw new HttpError(
          422,
          "문서가 다른 발행본에 속해 있습니다.",
          ErrorCode.VALIDATION_ERROR,
        );
      }
      try {
        const link = await prisma.$transaction(async (tx) => {
          await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
          await assertEditionEditableInTx(tx, companyUid, book.editionUid);
          const maxRow = await tx.bookDocument.aggregate({
            where: { bookUid },
            _max: { sortOrder: true },
          });
          const nextSort = (maxRow._max.sortOrder ?? -1) + 1;
          const created = await tx.bookDocument.create({
            data: {
              bookUid,
              documentUid: doc.uid,
              sortOrder: nextSort,
              expectedPages: dto.expectedPages ?? null,
              ...(dto.numberingOverride !== undefined && {
                numberingOverride: toInputJson(dto.numberingOverride),
              }),
            },
            include: { document: { include: { lockUser: { select: { name: true } } } } },
          });
          await tx.book.update({
            where: { uid: bookUid },
            data: { version: { increment: 1 }, updatedUserUid: user.uid },
          });
          return created;
        });
        return formatDocumentItem(link);
      } catch (error) {
        return throwPrismaAsHttpError(error, {
          bookUid: "bookUid",
          documentUid: "documentUid",
        });
      }
    }

    const title = dto.title;
    if (title === undefined) {
      throw new HttpError(422, "새 문서에는 제목이 필요합니다.", ErrorCode.VALIDATION_ERROR);
    }
    if (dto.documentTemplateUid === undefined) {
      throw new HttpError(
        422,
        "새 문서에는 documentTemplateUid가 필요합니다.",
        ErrorCode.VALIDATION_ERROR,
      );
    }
    const initialContent = await readDocumentTemplateContent(
      companyUid,
      dto.documentTemplateUid,
      edition.titleUid,
    );
    const documentUid = randomUUID();
    const storageUid = await storage.save(
      "dtp-doc",
      companyUid,
      documentUid,
      initialContent,
      "json",
    );
    try {
      const link = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
        await assertEditionEditableInTx(tx, companyUid, book.editionUid);
        const maxRow = await tx.bookDocument.aggregate({
          where: { bookUid },
          _max: { sortOrder: true },
        });
        const nextSort = (maxRow._max.sortOrder ?? -1) + 1;
        await tx.document.create({
          data: {
            uid: documentUid,
            companyUid,
            editionUid: book.editionUid,
            title,
            storageUid,
            version: 1,
            createdUserUid: user.uid,
            updatedUserUid: user.uid,
          },
        });
        const created = await tx.bookDocument.create({
          data: {
            bookUid,
            documentUid,
            sortOrder: nextSort,
            expectedPages: dto.expectedPages ?? null,
            ...(dto.numberingOverride !== undefined && {
              numberingOverride: toInputJson(dto.numberingOverride),
            }),
          },
          include: { document: { include: { lockUser: { select: { name: true } } } } },
        });
        await tx.book.update({
          where: { uid: bookUid },
          data: { version: { increment: 1 }, updatedUserUid: user.uid },
        });
        return created;
      });
      return formatDocumentItem(link);
    } catch (error) {
      await storage.delete(storageUid).catch((err: unknown) => {
        logger.warn("Failed to clean up staged book document file", { err, storageUid });
      });
      return throwPrismaAsHttpError(error);
    }
  };

  reorder = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: ReorderBookDocumentsRequest,
  ): Promise<BookDetailResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    const ordered = dto.orderedDocUids;
    if (new Set(ordered).size !== ordered.length) {
      throw new HttpError(
        422,
        "orderedDocUids에는 북의 모든 문서가 정확히 한 번씩 포함되어야 합니다.",
        ErrorCode.VALIDATION_ERROR,
      );
    }

    try {
      await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
        await assertEditionEditableInTx(tx, companyUid, book.editionUid);
        const existing = await tx.bookDocument.findMany({
          where: { bookUid },
          select: { documentUid: true },
        });
        const existingSet = new Set(existing.map((bd) => bd.documentUid));
        if (
          ordered.length !== existingSet.size ||
          ordered.some((documentUid) => !existingSet.has(documentUid))
        ) {
          throw new HttpError(
            422,
            "orderedDocUids에는 북의 모든 문서가 정확히 한 번씩 포함되어야 합니다.",
            ErrorCode.VALIDATION_ERROR,
          );
        }
        // Phase 1: negative offsets to avoid @@unique([bookUid, sortOrder]) collisions.
        for (const [idx, documentUid] of ordered.entries()) {
          await tx.bookDocument.update({
            where: { bookUid_documentUid: { bookUid, documentUid } },
            data: { sortOrder: -(idx + 1) },
          });
        }
        // Phase 2: final 0..N-1 ordering.
        for (const [idx, documentUid] of ordered.entries()) {
          await tx.bookDocument.update({
            where: { bookUid_documentUid: { bookUid, documentUid } },
            data: { sortOrder: idx },
          });
        }
        await tx.book.update({
          where: { uid: bookUid },
          data: { version: { increment: 1 }, updatedUserUid: user.uid },
        });
      });
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
    return this.loadBookDetail(companyUid, bookUid);
  };

  markNumberingRefreshed = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: MarkNumberingRefreshedRequest,
  ): Promise<BookDetailResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    const targets = [...dto.documents].sort((a, b) =>
      a.documentUid.localeCompare(b.documentUid),
    );

    try {
      await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
        await assertEditionEditableInTx(tx, companyUid, book.editionUid);
        await this.assertDocumentUidsInBook(
          tx,
          bookUid,
          targets.map((target) => target.documentUid),
        );
        for (const target of targets) {
          await acquireDocumentContentLock(tx, target.documentUid);
        }
        const now = new Date();
        let markedCount = 0;
        for (const target of targets) {
          // 번호 갱신이 읽은 버전 이후에 저장된 문서는 건너뛰어 배지를 유지한다.
          const marked = await tx.bookDocument.updateMany({
            where: {
              bookUid,
              documentUid: target.documentUid,
              document: { version: target.version },
            },
            data: { numberingRefreshedAt: now },
          });
          markedCount += marked.count;
        }
        if (markedCount > 0) {
          await tx.book.update({
            where: { uid: bookUid },
            data: { version: { increment: 1 }, updatedUserUid: user.uid },
          });
        }
      });
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
    return this.loadBookDetail(companyUid, bookUid);
  };

  updateDocument = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    docUid: string,
    dto: UpdateBookDocumentRequest,
  ): Promise<BookDocumentItemResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    const link = await prisma.bookDocument.findUnique({
      where: { bookUid_documentUid: { bookUid, documentUid: docUid } },
    });
    if (!link) {
      throw new HttpError(404, "북 문서를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    const updated = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
      await assertEditionEditableInTx(tx, companyUid, book.editionUid);
      const liveLink = await tx.bookDocument.findUnique({
        where: { bookUid_documentUid: { bookUid, documentUid: docUid } },
      });
      if (!liveLink) {
        throw new HttpError(404, "북 문서를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      if (dto.title !== undefined) {
        await acquireDocumentContentLock(tx, docUid);
        const now = new Date();
        const renamed = await tx.document.updateMany({
          where: {
            uid: docUid,
            companyUid,
            editionUid: book.editionUid,
            ...buildWritableLockWhere(user.uid, now),
          },
          data: { title: dto.title, version: { increment: 1 }, updatedUserUid: user.uid },
        });
        if (renamed.count === 0) {
          const currentDoc = await tx.document.findFirst({
            where: { uid: docUid, companyUid, editionUid: book.editionUid },
            select: { uid: true },
          });
          if (currentDoc === null) {
            throw new HttpError(404, "문서를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
          }
          throw new HttpError(409, "다른 사용자가 문서를 편집 중입니다.", ErrorCode.DOCUMENT_LOCKED);
        }
      }
      await tx.bookDocument.update({
        where: { uid: liveLink.uid },
        data: {
          ...(dto.expectedPages !== undefined && { expectedPages: dto.expectedPages }),
          ...(dto.numberingOverride !== undefined && {
            numberingOverride:
              dto.numberingOverride === null
                ? Prisma.DbNull
                : toInputJson(dto.numberingOverride),
          }),
          ...(dto.cachedPageRange !== undefined && {
            cachedPageRange:
              dto.cachedPageRange === null ? Prisma.DbNull : toInputJson(dto.cachedPageRange),
          }),
          ...(dto.cachedListSeeds !== undefined && {
            cachedListSeeds:
              dto.cachedListSeeds === null ? Prisma.DbNull : toInputJson(dto.cachedListSeeds),
          }),
          ...(dto.cachedNoteSeeds !== undefined && {
            cachedNoteSeeds:
              dto.cachedNoteSeeds === null ? Prisma.DbNull : toInputJson(dto.cachedNoteSeeds),
          }),
        },
      });
      await tx.book.update({
        where: { uid: bookUid },
        data: { version: { increment: 1 }, updatedUserUid: user.uid },
      });
      return tx.bookDocument.findUniqueOrThrow({
        where: { uid: liveLink.uid },
        include: { document: { include: { lockUser: { select: { name: true } } } } },
      });
    });
    return formatDocumentItem(updated);
  };

  deleteDocument = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    docUid: string,
  ): Promise<void> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
      await assertEditionEditableInTx(tx, companyUid, book.editionUid);
      const liveBook = await tx.book.findFirst({
        where: { uid: bookUid, companyUid },
        select: { styleSourceDocUid: true },
      });
      if (!liveBook) {
        throw new HttpError(404, "북을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      const link = await tx.bookDocument.findUnique({
        where: { bookUid_documentUid: { bookUid, documentUid: docUid } },
      });
      if (!link) {
        throw new HttpError(404, "북 문서를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      await tx.bookDocument.delete({ where: { uid: link.uid } });
      const nextStyleSource =
        liveBook.styleSourceDocUid === docUid
          ? (
              await tx.bookDocument.findFirst({
                where: { bookUid },
                orderBy: { sortOrder: "asc" },
                select: { documentUid: true },
              })
            )?.documentUid ?? null
          : liveBook.styleSourceDocUid;
      await tx.book.update({
        where: { uid: bookUid },
        data: {
          ...(nextStyleSource !== liveBook.styleSourceDocUid && {
            styleSourceDocUid: nextStyleSource,
          }),
          version: { increment: 1 },
          updatedUserUid: user.uid,
        },
      });
    });
  };

  batchUpdate = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: BatchUpdateBookDocumentsRequest,
  ): Promise<BookBatchUpdateResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);

    const requestedUids = dto.documents.map((item) => item.documentUid);
    if (new Set(requestedUids).size !== requestedUids.length) {
      throw new HttpError(422, "일괄 저장에 중복된 documentUid가 있습니다.", ErrorCode.VALIDATION_ERROR);
    }

    const links = await prisma.bookDocument.findMany({
      where: { bookUid },
      select: { documentUid: true },
    });
    const linkSet = new Set(links.map((link) => link.documentUid));
    const docs = await prisma.document.findMany({
      where: { uid: { in: requestedUids }, companyUid, editionUid: book.editionUid },
    });
    const docMap = new Map(docs.map((doc) => [doc.uid, doc]));
    const precheckNow = new Date();
    const missingFromBook: string[] = [];
    const conflicts: string[] = [];
    for (const item of dto.documents) {
      const doc = docMap.get(item.documentUid);
      if (!doc || !linkSet.has(item.documentUid)) {
        missingFromBook.push(item.documentUid);
        continue;
      }
      if (isLockValid(doc, precheckNow) && doc.lockUserUid !== user.uid) {
        conflicts.push(item.documentUid);
        continue;
      }
      if (doc.version !== item.baseVersion) {
        conflicts.push(item.documentUid);
      }
    }
    if (missingFromBook.length > 0) {
      throw new HttpError(
        404,
        `북에서 문서를 찾을 수 없습니다: ${missingFromBook.join(", ")}`,
        ErrorCode.NOT_FOUND,
      );
    }
    if (conflicts.length > 0) {
      throw new BookBatchConflictError([...new Set(conflicts)]);
    }

    const scanned = dto.documents.map((item) => ({
      item,
      refs: scanAssetPlacements(item.data),
    }));
    const allAssetUids = [...new Set(scanned.flatMap((entry) => entry.refs.map((r) => r.assetUid)))];
    const existingAssets = allAssetUids.length > 0
      ? await prisma.asset.findMany({
          where: { companyUid, uid: { in: allAssetUids } },
          select: { uid: true },
        })
      : [];
    const existingAssetSet = new Set(existingAssets.map((asset) => asset.uid));

    const staged: { documentUid: string; stagedStorageUid: string; baseVersion: number; refs: ReturnType<typeof scanAssetPlacements> }[] = [];
    try {
      for (const { item, refs } of scanned) {
        const stagedStorageUid = await storage.save(
          "dtp-doc",
          companyUid,
          randomUUID(),
          Buffer.from(JSON.stringify(item.data)),
          "json",
        );
        staged.push({
          documentUid: item.documentUid,
          stagedStorageUid,
          baseVersion: item.baseVersion,
          refs,
        });
      }

      const sortedStaged = [...staged].sort((a, b) => a.documentUid.localeCompare(b.documentUid));
      await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
        await assertEditionEditableInTx(tx, companyUid, book.editionUid);
        const liveBook = await tx.book.findFirst({
          where: { uid: bookUid, companyUid },
          select: { uid: true },
        });
        if (!liveBook) {
          throw new HttpError(404, "북을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
        }
        const txNow = new Date();
        for (const entry of sortedStaged) {
          await acquireDocumentContentLock(tx, entry.documentUid);
        }
        const contentSavedAt = new Date();
        const batchAssetUids = sortedStaged.flatMap((entry) =>
          entry.refs.filter((ref) => existingAssetSet.has(ref.assetUid)).map((ref) => ref.assetUid),
        );
        let liveAssetSet = existingAssetSet;
        if (batchAssetUids.length > 0) {
          await acquireSortedAssetLocks(tx, batchAssetUids);
          const liveAssets = await tx.asset.findMany({
            where: { companyUid, uid: { in: [...new Set(batchAssetUids)] } },
            select: { uid: true },
          });
          liveAssetSet = new Set(liveAssets.map((asset) => asset.uid));
        }
        const txConflicts: string[] = [];
        for (const entry of sortedStaged) {
          const updated = await tx.document.updateMany({
            where: {
              uid: entry.documentUid,
              companyUid,
              editionUid: book.editionUid,
              version: entry.baseVersion,
              ...buildWritableLockWhere(user.uid, txNow),
            },
            data: {
              storageUid: entry.stagedStorageUid,
              contentSavedAt,
              version: { increment: 1 },
              updatedUserUid: user.uid,
            },
          });
          if (updated.count === 0) {
            txConflicts.push(entry.documentUid);
            continue;
          }
          const validRefs = entry.refs.filter((ref) => liveAssetSet.has(ref.assetUid));
          await syncAssetPlacements(tx, companyUid, entry.documentUid, validRefs);
        }
        if (txConflicts.length > 0) {
          throw new BookBatchConflictError(txConflicts);
        }
        await tx.book.update({
          where: { uid: bookUid },
          data: { version: { increment: 1 }, updatedUserUid: user.uid },
        });
      });
    } catch (error) {
      for (const entry of staged) {
        await storage.delete(entry.stagedStorageUid).catch((err: unknown) => {
          logger.warn("Failed to clean up staged batch document file", { err, path: entry.stagedStorageUid });
        });
      }
      throw error;
    }

    for (const entry of staged) {
      const previous = docMap.get(entry.documentUid);
      if (previous !== undefined) {
        await storage.delete(previous.storageUid).catch((err: unknown) => {
          logger.warn("Failed to clean up previous batch document file", { err, path: previous.storageUid });
        });
      }
    }

    return {
      documents: staged.map((entry) => ({
        documentUid: entry.documentUid,
        version: entry.baseVersion + 1,
      })),
    };
  };

  /**
   * Verify every given document UID belongs to the book manifest.
   *
   * @param bookUid - Book UID.
   * @param documentUids - Requested document UID subset.
   * @returns Nothing when all UIDs are members.
   * @throws {HttpError} 422 `VALIDATION_ERROR` listing non-member UIDs.
   */
  private assertDocumentUidsInBook = async (
    tx: Prisma.TransactionClient,
    bookUid: string,
    documentUids: readonly string[],
  ): Promise<void> => {
    const memberRows = await tx.bookDocument.findMany({
      where: { bookUid },
      select: { documentUid: true },
    });
    const memberSet = new Set(memberRows.map((row) => row.documentUid));
    const invalidUids = documentUids.filter((uid) => !memberSet.has(uid));
    if (invalidUids.length > 0) {
      throw new HttpError(
        422,
        `북에 포함되지 않은 문서가 있습니다: ${invalidUids.join(", ")}`,
        ErrorCode.VALIDATION_ERROR,
      );
    }
  };

  packageBook = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: PackageBookRequest,
  ): Promise<OutputJobCreatedResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const edition = await loadEditionOwned(companyUid, book.editionUid);
    const action = resolveBookExportAction(edition.status);
    await assertEditionAction(user, book.editionUid, action);
    try {
      const job = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book-package:${book.uid}`);
        const latestEdition = await tx.edition.findFirst({
          where: { uid: book.editionUid, companyUid },
          select: { status: true },
        });
        if (!latestEdition) {
          throw new HttpError(404, "발행본을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
        }
        const latestAction = resolveBookExportAction(latestEdition.status);
        if (latestAction !== action) {
          throw new HttpError(
            409,
            "발행본 상태가 동시에 변경되었습니다. 다시 시도해주세요.",
            ErrorCode.EDITION_STATUS_CONFLICT,
          );
        }
        if (dto.documentUids !== undefined) {
          await this.assertDocumentUidsInBook(tx, book.uid, dto.documentUids);
        }
        const documentCount = await tx.bookDocument.count({ where: { bookUid: book.uid } });
        if (documentCount === 0) {
          throw new HttpError(422, "빈 북은 패키지할 수 없습니다.", ErrorCode.VALIDATION_ERROR);
        }
        const activePackageJobs = await tx.outputJob.count({
          where: {
            bookUid: book.uid,
            targetType: "BOOK_PACKAGE",
            status: { in: ["QUEUED", "RUNNING"] },
          },
        });
        if (activePackageJobs > 0) {
          throw new HttpError(
            409,
            "북 패키지 작업이 이미 대기 중이거나 실행 중입니다.",
            ErrorCode.EDITION_STATUS_CONFLICT,
          );
        }
        return tx.outputJob.create({
          data: {
            companyUid,
            editionUid: book.editionUid,
            targetType: "BOOK_PACKAGE",
            bookUid: book.uid,
            ...(dto.documentUids !== undefined && {
              options: toInputJson({ documentUids: dto.documentUids }),
            }),
            status: "QUEUED",
            createdUserUid: user.uid,
          },
        });
      });
      logger.log("Book package OutputJob queued", { jobUid: job.uid, bookUid: book.uid });
      return { jobUid: job.uid, status: "QUEUED" };
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  exportPdf = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: EnqueueBookPdfRequest,
  ): Promise<OutputJobCreatedResponse & { resolvedPresetUid: string | null }> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const edition = await loadEditionOwned(companyUid, book.editionUid);
    const action = resolveBookExportAction(edition.status);
    await assertEditionAction(user, book.editionUid, action);
    const requestOptions =
      dto.documentUids !== undefined
        ? { ...(dto.options ?? {}), documentUids: dto.documentUids }
        : dto.options;
    const effectivePresetUid = dto.outputPresetUid ?? edition.outputPresetUid;
    const { resolvedPresetUid, resolvedOptions } = await resolveEffectivePresetOptions(
      companyUid,
      effectivePresetUid,
      requestOptions,
    );
    const resolvedOptionsJson: Prisma.InputJsonValue | undefined =
      resolvedOptions !== undefined ? toInputJson(resolvedOptions) : undefined;
    try {
      const job = await prisma.$transaction(async (tx) => {
        const latestEdition = await tx.edition.findFirst({
          where: { uid: book.editionUid, companyUid },
          select: { status: true },
        });
        if (!latestEdition) {
          throw new HttpError(404, "발행본을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
        }
        const latestAction = resolveBookExportAction(latestEdition.status);
        if (latestAction !== action) {
          throw new HttpError(
            409,
            "발행본 상태가 동시에 변경되었습니다. 다시 시도해주세요.",
            ErrorCode.EDITION_STATUS_CONFLICT,
          );
        }
        if (dto.documentUids !== undefined) {
          await this.assertDocumentUidsInBook(tx, book.uid, dto.documentUids);
        }
        const documentCount = await tx.bookDocument.count({ where: { bookUid: book.uid } });
        if (documentCount === 0) {
          throw new HttpError(422, "빈 북은 내보낼 수 없습니다.", ErrorCode.VALIDATION_ERROR);
        }
        return tx.outputJob.create({
          data: {
            companyUid,
            editionUid: book.editionUid,
            targetType: "BOOK",
            bookUid: book.uid,
            outputPresetUid: effectivePresetUid,
            ...(resolvedOptionsJson !== undefined && { options: resolvedOptionsJson }),
            status: "QUEUED",
            createdUserUid: user.uid,
          },
        });
      });
      logger.log("Book OutputJob queued", { jobUid: job.uid, bookUid: book.uid });
      return { jobUid: job.uid, status: "QUEUED", resolvedPresetUid };
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}
