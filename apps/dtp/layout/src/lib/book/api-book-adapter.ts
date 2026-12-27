import {
  ApiError,
  bigintFetch,
  createLogger,
  fetchApi,
  getApiOrigin,
  isPlainEqual,
} from '@publix/core';
import type {
  BookDocumentStatusInfo,
  BookDocumentVersionRef,
  BookHostAdapter,
  BookPrintSpec,
} from '@publix/layout-editor';
import type {
  BookDetailResponse,
  BookDocumentItemResponse,
  DocumentContentResponse,
  EditionResponse,
  ExportPdfRequestOptionsDto,
  OutputJobCreatedResponse,
  OutputJobResponse,
} from '@publix/dtp-dto';
import type { BookData, BookDocumentEntry, DocumentData } from 'layout-element/react';
import { getEditorSessionId } from '../document-lock';
import { printBook as printBookJob } from '../print-book';

const logger = createLogger('ApiBookAdapter');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApiBookAdapterOptions = {
  bookUid: string;
  activeDocumentId?: string | null;
  /** Pre-fetched edition to avoid an extra `GET /editions/:uid` call when the caller already loaded it. */
  edition?: EditionResponse | null;
  /** Optional shared document version cache so editor saves and book saves stay aligned. */
  documentVersions?: Map<string, number>;
  /** Optional callback fired whenever the adapter learns a newer document version. */
  onDocumentVersionChange?: (documentId: string, version: number) => void;
  onOpenDocument?: (documentId: string) => void | Promise<void>;
  /** Host-provided document picker for the BookPane "문서 추가" flow. */
  pickDocumentsToAdd?: () => Promise<BookDocumentEntry[] | null>;
  /** 북 패널 '템플릿으로 저장' 액션의 호스트 구현. */
  saveDocumentAsTemplate?: (documentId: string) => void | Promise<void>;
  /** 비UUID sourceRef 신규 문서 엔트리의 documentTemplateUid 조회(피커가 등록한 맵). */
  resolveNewDocumentTemplateUid?: (entry: BookDocumentEntry) => string | undefined;
};

/**
 * Build the per-document lock/timestamp status map from a book detail response.
 *
 * @param detail - Book detail response fetched from the API.
 * @returns Map keyed by document UID for `in use`/`modified` badge evaluation.
 * @throws This function does not throw.
 */
const buildDocumentStatus = (
  detail: BookDetailResponse,
): ReadonlyMap<string, BookDocumentStatusInfo> =>
  new Map(
    detail.documents.map((doc) => [
      doc.documentUid,
      {
        isLock: doc.isLock,
        lockUserName: doc.lockUserName,
        lockExpiresAt: doc.lockExpiresAt,
        documentContentUpdatedAt: doc.documentContentUpdatedAt ?? null,
        numberingRefreshedAt: doc.numberingRefreshedAt ?? null,
      },
    ]),
  );

/**
 * Converts a {@link BookDetailResponse} API payload into editor {@link BookData}.
 *
 * @param detail - Book detail response returned by the API.
 * @returns Normalized {@link BookData} representation.
 * @throws This function does not throw.
 */
export const toBookData = (detail: BookDetailResponse): BookData => ({
  id: detail.uid,
  name: detail.name,
  documents: detail.documents.map((doc) => ({
    id: doc.documentUid,
    title: doc.title,
    sourceRef: doc.sourceRef,
    ...(doc.numbering !== undefined && { numbering: doc.numbering }),
    ...(doc.cachedPageRange !== undefined && { cachedPageRange: doc.cachedPageRange }),
    ...(doc.cachedListSeeds !== undefined && { cachedListSeeds: doc.cachedListSeeds }),
    ...(doc.cachedNoteSeeds !== undefined && { cachedNoteSeeds: doc.cachedNoteSeeds }),
  })),
  ...(detail.styleSourceDocUid !== null && { styleSourceDocumentId: detail.styleSourceDocUid }),
  ...(detail.numberingOptions !== null && { numberingOptions: detail.numberingOptions }),
  ...(detail.syncOptions !== null && { syncOptions: detail.syncOptions }),
});

/**
 * `GET /output-jobs/:jobUid`로 출력 작업 상태를 조회한다 (BigInt-safe).
 *
 * @param jobUid - 출력 작업 UID
 * @returns 출력 작업 상태 응답
 * @throws {ApiError} When the HTTP request fails.
 */
export const getOutputJob = async (jobUid: string): Promise<OutputJobResponse | undefined> =>
  bigintFetch<OutputJobResponse>(`/output-jobs/${encodeURIComponent(jobUid)}`);

export type ApiBookAdapter = BookHostAdapter & {
  /**
   * Triggers server-side book PDF export (`POST /books/:uid/export-pdf`).
   *
   * @param _book - Book data snapshot kept for `BookHostAdapter` signature compatibility (server reads current persisted book state).
   * @param documentUids - Optional subset of document UIDs to export.
   * @param options - Optional export request overrides (`pdfx4`, `pdfx1a`, `printMarks`, `outputMode`).
   * @returns Created output job UID.
   * @throws {ApiError} When the export request fails.
   */
  exportBookPdf?: (
    _book: BookData,
    documentUids?: string[],
    options?: ExportPdfRequestOptionsDto,
  ) => Promise<{ jobUid?: string } | void>;
};

/**
 * DTP REST API 기반 `BookHostAdapter`를 생성한다.
 *
 * 잠금·낙관적 버전(409) 오류는 `ApiError`로 그대로 전파된다.
 *
 * @param options - 북 UID·활성 문서·문서 전환 콜백
 * @returns 북 컨텍스트에 주입할 `BookHostAdapter`
 * @throws {ApiError} 북 로드 실패 시
 */
export const createApiBookAdapter = async (
  options: ApiBookAdapterOptions,
): Promise<ApiBookAdapter> => {
  const { bookUid } = options;
  const encodedBookUid = encodeURIComponent(bookUid);
  const detail = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`);
  if (detail === undefined) throw new Error(`북을 찾을 수 없습니다: ${bookUid}`);
  let bookVersion = detail.version;
  let bookSnapshotDirty = false;
  const versions = options.documentVersions ?? new Map<string, number>();
  const recordVersion = (documentId: string, nextVersion: number): void => {
    versions.set(documentId, nextVersion);
    options.onDocumentVersionChange?.(documentId, nextVersion);
  };

  const edition =
    options.edition !== undefined
      ? options.edition ?? undefined
      : await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(detail.editionUid)}`);
  const printSpec: BookPrintSpec | null =
    edition !== undefined
      ? {
          bindingType: edition.bindingType,
          paperThicknessMm: edition.paperThicknessMm,
          boardThicknessMm: edition.boardThicknessMm,
        }
      : null;

  const refreshBookSnapshot = async (): Promise<BookDetailResponse | undefined> => {
    const latest = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`);
    if (latest !== undefined) {
      bookVersion = latest.version;
      adapter.book = toBookData(latest);
      adapter.documentStatus = buildDocumentStatus(latest);
      bookSnapshotDirty = false;
    }
    return latest;
  };

  const initialBook = toBookData(detail);
  const adapter: ApiBookAdapter = {
    book: initialBook,
    documentStatus: buildDocumentStatus(detail),
    activeDocumentId: options.activeDocumentId ?? initialBook.documents[0]?.id ?? null,
    printSpec,
    ...(edition !== undefined && { canEditDocuments: edition.status === 'DRAFT' }),
    loadDocument: async (documentId: string): Promise<DocumentData | null> => {
      try {
        const response = await fetchApi<DocumentContentResponse>(
          `/documents/${encodeURIComponent(documentId)}/content`,
        );
        if (response === undefined) return null;
        recordVersion(documentId, response.version);
        return response.data as DocumentData;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    saveDocument: async (documentId: string, data: DocumentData): Promise<void> => {
      const encodedDocUid = encodeURIComponent(documentId);
      const baseVersion = versions.get(documentId);
      if (baseVersion === undefined) {
        throw new Error(
          `현재 버전을 불러오기 전에는 문서 "${documentId}"를 저장할 수 없습니다.`,
        );
      }
      const response = await fetchApi<{ version: number }>(`/documents/${encodedDocUid}/content`, {
        method: 'PUT',
        body: JSON.stringify({ data, baseVersion, sessionId: getEditorSessionId() }),
      });
      if (response !== undefined) recordVersion(documentId, response.version);
    },
    saveBook: async (next: BookData): Promise<void> => {
      if (bookSnapshotDirty) {
        await refreshBookSnapshot();
      }
      const prev = adapter.book;
      if (prev === null) throw new Error('열린 북이 없습니다.');
      const nextIds = new Set(next.documents.map((doc) => doc.id));
      const prevIds = new Set(prev.documents.map((doc) => doc.id));
      const idMap = new Map<string, string>();
      let structuralChanged = false;
      let styleSourceDeleted = false;

      const newTemplateUids = new Map<string, string>();
      for (const doc of next.documents) {
        if (prevIds.has(doc.id) || UUID_PATTERN.test(doc.sourceRef)) continue;
        const templateUid = options.resolveNewDocumentTemplateUid?.(doc);
        if (templateUid === undefined) {
          throw new Error('새 문서 추가에는 문서 템플릿 선택이 필요합니다.');
        }
        newTemplateUids.set(doc.id, templateUid);
      }

      try {
        for (const doc of prev.documents) {
          if (nextIds.has(doc.id)) continue;
          await fetchApi<void>(
            `/books/${encodedBookUid}/documents/${encodeURIComponent(doc.id)}`,
            { method: 'DELETE' },
          );
          versions.delete(doc.id);
          if (prev.styleSourceDocumentId === doc.id) {
            styleSourceDeleted = true;
          }
          structuralChanged = true;
        }
        for (const doc of next.documents) {
          if (prevIds.has(doc.id)) continue;
          const templateUid = newTemplateUids.get(doc.id);
          const payload = UUID_PATTERN.test(doc.sourceRef)
            ? {
                documentUid: doc.sourceRef,
                ...(doc.numbering !== undefined && { numberingOverride: doc.numbering }),
              }
            : {
                title: doc.title,
                documentTemplateUid: templateUid,
                ...(doc.numbering !== undefined && { numberingOverride: doc.numbering }),
              };
          const created = await fetchApi<BookDocumentItemResponse>(
            `/books/${encodedBookUid}/documents`,
            {
              method: 'POST',
              body: JSON.stringify(payload),
            },
          );
          if (created === undefined) {
            throw new Error(`북 문서를 추가하지 못했습니다: "${doc.title}" 응답이 비어 있습니다.`);
          }
          idMap.set(doc.id, created.documentUid);
          structuralChanged = true;
        }

        const resolvedNext: BookData =
          idMap.size === 0
            ? next
            : {
                ...next,
                documents: next.documents.map((doc) => {
                  const mappedId = idMap.get(doc.id);
                  if (mappedId === undefined) return doc;
                  return { ...doc, id: mappedId, sourceRef: mappedId };
                }),
                ...(next.styleSourceDocumentId !== undefined && {
                  styleSourceDocumentId:
                    idMap.get(next.styleSourceDocumentId) ?? next.styleSourceDocumentId,
                }),
              };

        const prevById = new Map(prev.documents.map((doc) => [doc.id, doc]));
        for (const doc of resolvedNext.documents) {
          const previous = prevById.get(doc.id);
          if (previous === undefined) continue;
          const docPatch: Record<string, unknown> = {};
          if (doc.title !== previous.title) docPatch.title = doc.title;
          if (!isPlainEqual(doc.numbering ?? null, previous.numbering ?? null)) {
            docPatch.numberingOverride = doc.numbering ?? null;
          }
          if (!isPlainEqual(doc.cachedPageRange ?? null, previous.cachedPageRange ?? null)) {
            docPatch.cachedPageRange = doc.cachedPageRange ?? null;
          }
          if (!isPlainEqual(doc.cachedListSeeds ?? null, previous.cachedListSeeds ?? null)) {
            docPatch.cachedListSeeds = doc.cachedListSeeds ?? null;
          }
          if (!isPlainEqual(doc.cachedNoteSeeds ?? null, previous.cachedNoteSeeds ?? null)) {
            docPatch.cachedNoteSeeds = doc.cachedNoteSeeds ?? null;
          }
          if (Object.keys(docPatch).length > 0) {
            await fetchApi<BookDocumentItemResponse>(
              `/books/${encodedBookUid}/documents/${encodeURIComponent(doc.id)}`,
              {
                method: 'PATCH',
                body: JSON.stringify(docPatch),
              },
            );
            structuralChanged = true;
          }
        }

        const prevCommonOrder = prev.documents.map((doc) => doc.id).filter((id) => nextIds.has(id));
        const nextCommonOrder = next.documents
          .map((doc) => doc.id)
          .filter((id) => prevIds.has(id));
        const orderChanged =
          prevCommonOrder.length !== nextCommonOrder.length ||
          prevCommonOrder.some((id, index) => nextCommonOrder[index] !== id);
        const firstAddedIndex = next.documents.findIndex((doc) => !prevIds.has(doc.id));
        const addedBeforeExisting =
          firstAddedIndex !== -1 &&
          next.documents.slice(firstAddedIndex + 1).some((doc) => prevIds.has(doc.id));
        if ((orderChanged || addedBeforeExisting) && resolvedNext.documents.length > 0) {
          await fetchApi<unknown>(`/books/${encodedBookUid}/documents/reorder`, {
            method: 'PATCH',
            body: JSON.stringify({ orderedDocUids: resolvedNext.documents.map((doc) => doc.id) }),
          });
          structuralChanged = true;
        }

        let serverSnapshot: BookDetailResponse | undefined;
        if (structuralChanged) {
          serverSnapshot = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`);
          if (serverSnapshot !== undefined) bookVersion = serverSnapshot.version;
        }

        const patch: Record<string, unknown> = {};
        if (resolvedNext.name !== prev.name) patch.name = resolvedNext.name;
        const preserveAutoHealedStyleSource =
          styleSourceDeleted && resolvedNext.styleSourceDocumentId === undefined;
        if (
          !preserveAutoHealedStyleSource &&
          (resolvedNext.styleSourceDocumentId ?? null) !== (prev.styleSourceDocumentId ?? null)
        ) {
          patch.styleSourceDocUid = resolvedNext.styleSourceDocumentId ?? null;
        }
        if (!isPlainEqual(resolvedNext.numberingOptions ?? null, prev.numberingOptions ?? null)) {
          patch.numberingOptions = resolvedNext.numberingOptions ?? null;
        }
        if (!isPlainEqual(resolvedNext.syncOptions ?? null, prev.syncOptions ?? null)) {
          patch.syncOptions = resolvedNext.syncOptions ?? null;
        }
        if (Object.keys(patch).length > 0) {
          const updated = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...patch, version: bookVersion }),
          });
          if (updated !== undefined) {
            bookVersion = updated.version;
            adapter.book = toBookData(updated);
            adapter.documentStatus = buildDocumentStatus(updated);
            return;
          }
        }
        if (serverSnapshot !== undefined) {
          adapter.book = toBookData(serverSnapshot);
          adapter.documentStatus = buildDocumentStatus(serverSnapshot);
        } else {
          adapter.book = resolvedNext;
        }
      } catch (error) {
        if (structuralChanged) {
          bookSnapshotDirty = true;
          await refreshBookSnapshot().catch((refreshError: unknown) => {
            logger.warn('Failed to refresh book snapshot after partial saveBook failure', {
              bookUid,
              error: refreshError,
            });
          });
        }
        throw error;
      }
    },
    getDocumentVersion: (documentId: string): number | undefined => versions.get(documentId),
    refreshDocumentStatus: async (): Promise<void> => {
      const latest = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`);
      if (latest !== undefined) adapter.documentStatus = buildDocumentStatus(latest);
    },
    markDocumentsRefreshed: async (
      documents: readonly BookDocumentVersionRef[],
    ): Promise<void> => {
      const updated = await fetchApi<BookDetailResponse>(
        `/books/${encodedBookUid}/documents/numbering-refreshed`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            documents: documents.map(({ documentId, version }) => ({
              documentUid: documentId,
              version,
            })),
          }),
        },
      );
      if (updated !== undefined) {
        bookVersion = updated.version;
        adapter.book = toBookData(updated);
        adapter.documentStatus = buildDocumentStatus(updated);
      }
    },
    openDocument: async (documentId: string): Promise<void> => {
      adapter.activeDocumentId = documentId;
      await options.onOpenDocument?.(documentId);
    },
    ...(options.pickDocumentsToAdd !== undefined && {
      pickDocumentsToAdd: options.pickDocumentsToAdd,
    }),
    ...(options.saveDocumentAsTemplate !== undefined && {
      saveDocumentAsTemplate: options.saveDocumentAsTemplate,
    }),
    exportBookPdf: async (
      _book?: BookData,
      documentUids?: string[],
      requestOptions?: ExportPdfRequestOptionsDto,
    ): Promise<{ jobUid?: string } | void> => {
      const optionsPayload: ExportPdfRequestOptionsDto = {
        ...(requestOptions?.pdfx4 !== undefined && { pdfx4: requestOptions.pdfx4 }),
        ...(requestOptions?.pdfx1a !== undefined && { pdfx1a: requestOptions.pdfx1a }),
        ...(requestOptions?.printMarks !== undefined && { printMarks: requestOptions.printMarks }),
        ...(requestOptions?.outputMode !== undefined && { outputMode: requestOptions.outputMode }),
      };
      const body = {
        ...(documentUids !== undefined && documentUids.length > 0 ? { documentUids } : {}),
        ...(Object.keys(optionsPayload).length > 0 ? { options: optionsPayload } : {}),
      };
      const created = await fetchApi<OutputJobCreatedResponse>(
        `/books/${encodedBookUid}/export-pdf`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      if (created === undefined) throw new Error('내보내기 응답이 비어 있습니다.');
      return { jobUid: created.jobUid };
    },
    getOutputJob: async (
      jobUid: string,
    ): Promise<
      | {
          status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
          progress?: number;
          errorMessage?: string | null;
        }
      | undefined
    > => {
      const job = await getOutputJob(jobUid);
      if (job === undefined) return undefined;
      return {
        status: job.status,
        progress: job.progress,
        errorMessage: job.errorMessage,
      };
    },
    printBook: async (nextBook: BookData, documentUids?: string[]): Promise<void> => {
      await printBookJob(adapter, nextBook, documentUids);
    },
    packageBook: async (
      _book?: BookData,
      documentUids?: string[],
    ): Promise<{ jobUid?: string } | void> => {
      const body =
        documentUids !== undefined && documentUids.length > 0 ? { documentUids } : {};
      const created = await fetchApi<OutputJobCreatedResponse>(
        `/books/${encodedBookUid}/package`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      if (created === undefined) throw new Error('패키지 응답이 비어 있습니다.');
      return { jobUid: created.jobUid };
    },
    getOutputDownloadUrl: (jobUid: string): string =>
      `${getApiOrigin()}/output-jobs/${encodeURIComponent(jobUid)}/download`,
    getBookVersion: (): number => bookVersion,
    heartbeatDocumentLock: async (documentId: string): Promise<void> => {
      await fetchApi<{ lockExpiresAt: string }>(
        `/documents/${encodeURIComponent(documentId)}/lock/heartbeat`,
        {
          method: 'POST',
          body: JSON.stringify({ sessionId: getEditorSessionId() }),
        },
      );
    },
  };
  return adapter;
};
