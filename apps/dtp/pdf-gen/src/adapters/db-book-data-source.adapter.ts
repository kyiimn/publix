/**
 * DTP DB 기반 `BookDataSourceAdapter`.
 *
 * `dtp_book`/`dtp_book_document`/`dtp_document` 메타를 엔진 `BookData`로 조립하고,
 * 각 문서 본문 `DocumentData` JSON을 `@publix/dtp-storage`에서 로드한다.
 * 리소스(폰트·색상·원본 이미지)는 WU-C15의 `DtpPdfResourceProvider`를 재사용한다.
 *
 * @file apps/dtp/pdf-gen/src/adapters/db-book-data-source.adapter.ts
 */

import { createLogger } from "@publix/core";
import { acquireDocumentContentLock, prisma } from "@publix/dtp-db";
import { isValidDocumentData, type BookDataSourceAdapter } from "@publix/pdf-renderer";
import type {
  BookData,
  BookDocumentEntry,
  BookDocumentNumberingOverride,
  BookNumberingOptions,
  BookSyncOptions,
  DocumentData,
} from "layout-element/engine";
import { storage } from "../lib/storage.js";

const logger = createLogger("DbBookDataSourceAdapter");

/** Thrown when a book document's stored JSON cannot be loaded or validated as `DocumentData`. */
export class BookContentInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookContentInvalidError";
  }
}

export type DbBookDataSourceOptions = {
  companyUid: string;
  bookUid: string;
};

/**
 * DTP DB의 북 매니페스트·문서 본문을 읽는 `BookDataSourceAdapter`를 만든다.
 *
 * @param options - 업체·북 식별자
 * @returns 저장소 중립 `BookDataSourceAdapter`
 * @throws 없음 (조회 실패·격리 위반은 호출 시점에 throw)
 */
export const createDbBookDataSourceAdapter = (
  options: DbBookDataSourceOptions,
): BookDataSourceAdapter => {
  const { companyUid, bookUid } = options;
  let bookEditionUid: string | null = null;

  return {
    loadBook: async (): Promise<BookData> => {
      const book = await prisma.book.findUnique({
        where: { uid: bookUid },
        include: {
          documents: {
            orderBy: { sortOrder: "asc" },
            include: {
              document: {
                select: { uid: true, title: true, companyUid: true, editionUid: true },
              },
            },
          },
        },
      });
      if (book === null || book.companyUid !== companyUid) {
        throw new Error(`Book not found: ${bookUid}`);
      }
      bookEditionUid = book.editionUid;
      const asJsonObject = (value: unknown): Record<string, unknown> | undefined =>
        typeof value === "object" && value !== null && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : undefined;

      const documents: BookDocumentEntry[] = book.documents.map((bd) => {
        if (bd.document.companyUid !== companyUid || bd.document.editionUid !== book.editionUid) {
          throw new BookContentInvalidError(
            `Book document ${bd.documentUid} violates company/edition isolation for book ${bookUid}`,
          );
        }
        const numberingOverride = asJsonObject(bd.numberingOverride);
        const cachedPageRange = asJsonObject(bd.cachedPageRange);
        return {
          id: bd.documentUid,
          title: bd.document.title,
          sourceRef: bd.documentUid,
          ...(numberingOverride !== undefined && {
            numbering: numberingOverride as unknown as BookDocumentNumberingOverride,
          }),
          ...(cachedPageRange !== undefined && {
            cachedPageRange: cachedPageRange as unknown as NonNullable<BookDocumentEntry["cachedPageRange"]>,
          }),
        };
      });
      const numberingOptions = asJsonObject(book.numberingOptions);
      const syncOptions = asJsonObject(book.syncOptions);
      return {
        id: book.uid,
        name: book.name,
        documents,
        ...(book.styleSourceDocUid !== null && { styleSourceDocumentId: book.styleSourceDocUid }),
        ...(numberingOptions !== undefined && {
          numberingOptions: numberingOptions as unknown as BookNumberingOptions,
        }),
        ...(syncOptions !== undefined && {
          syncOptions: syncOptions as unknown as BookSyncOptions,
        }),
      };
    },
    loadDocument: async (entry: BookDocumentEntry): Promise<DocumentData | null> => {
      const documentUid = entry.sourceRef.length > 0 ? entry.sourceRef : entry.id;
      const content = await prisma.$transaction(async (tx) => {
        await acquireDocumentContentLock(tx, documentUid);
        const document = await tx.document.findUnique({
          where: { uid: documentUid },
          select: { companyUid: true, editionUid: true, storageUid: true },
        });
        if (
          document === null ||
          document.companyUid !== companyUid ||
          (bookEditionUid !== null && document.editionUid !== bookEditionUid)
        ) {
          logger.warn("Book document not found or outside edition scope", { bookUid, documentUid });
          return null;
        }
        return storage.read(document.storageUid);
      });
      if (content === null) {
        return null;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(content.toString("utf-8")) as unknown;
      } catch {
        throw new BookContentInvalidError(`Book document content is invalid JSON: ${documentUid}`);
      }
      if (!isValidDocumentData(parsed)) {
        throw new BookContentInvalidError(
          `Book document content is not valid DocumentData: ${documentUid}`,
        );
      }
      return parsed;
    },
  };
};
