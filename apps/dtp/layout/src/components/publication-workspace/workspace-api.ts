import { buildQueryString, fetchApi } from '@publix/core';
import type {
  BookCompositionResponse,
  BookDetailResponse,
  CreateBookRequest,
  CreateEditionRequest,
  DocumentResponse,
  DocumentTemplateListResponse,
  EditionResponse,
  EditionStatus,
  ForkEditionRequest,
  TitleResponse,
  UpdateBookRequest,
  UpdateEditionRequest,
  UserOptionListResponse,
  WorkspaceDocumentListResponse,
  WorkspaceDocumentQuery,
  WorkspaceEditionResponse,
  WorkspaceTreeResponse,
} from '@publix/dtp-dto';
import type { DocumentFormData } from '@/components/document';
import { toTitlePayload, type TitleFormData } from '@/components/title';
import type { OutputPresetListResponse } from '@/lib/list-responses';

const path = (collection: string, uid: string, suffix = ''): string =>
  `/${collection}/${encodeURIComponent(uid)}${suffix}`;

/** Fetches a resource, treating an empty body as a failure. */
const load = async <T>(endpoint: string): Promise<T> => {
  const result = await fetchApi<T>(endpoint);
  if (result === undefined || result === null) throw new Error('응답이 비어 있습니다.');
  return result;
};

const send = async <T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  endpoint: string,
  body?: unknown,
): Promise<T | undefined> =>
  await fetchApi<T>(endpoint, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });

/** REST calls used by the publication workspace. Every call propagates `ApiError`. */
export const workspaceApi = {
  getTree: () => load<WorkspaceTreeResponse>('/workspace/tree'),
  getEditionView: (uid: string) =>
    load<WorkspaceEditionResponse>(path('workspace/editions', uid)),
  listDocuments: (query: WorkspaceDocumentQuery) =>
    load<WorkspaceDocumentListResponse>(`/workspace/documents${buildQueryString(query)}`),

  getTitle: (uid: string) => load<TitleResponse>(path('titles', uid)),
  saveTitle: (form: TitleFormData, uid?: string) =>
    uid === undefined
      ? send('POST', '/titles', toTitlePayload(form))
      : send('PATCH', path('titles', uid), toTitlePayload(form)),
  deleteTitle: (uid: string) => send('DELETE', path('titles', uid)),

  getEdition: (uid: string) => load<EditionResponse>(path('editions', uid)),
  createEdition: (titleUid: string, payload: CreateEditionRequest) =>
    send<EditionResponse>('POST', '/editions', { ...payload, titleUid }),
  updateEdition: (uid: string, payload: UpdateEditionRequest) =>
    send('PATCH', path('editions', uid), payload),
  changeEditionStatus: (uid: string, to: EditionStatus) =>
    send('PATCH', path('editions', uid, '/status'), { to }),
  forkEdition: (uid: string, payload: ForkEditionRequest) =>
    send<EditionResponse>('POST', path('editions', uid, '/fork'), payload),
  deleteEdition: (uid: string) => send('DELETE', path('editions', uid)),

  getDocument: (uid: string) => load<DocumentResponse>(path('documents', uid)),
  createDocument: (form: DocumentFormData) =>
    send('POST', '/documents', {
      editionUid: form.editionUid,
      title: form.title,
      ...(form.documentTemplateUid !== '' && { documentTemplateUid: form.documentTemplateUid }),
    }),
  renameDocument: (uid: string, title: string) =>
    send('PATCH', path('documents', uid), { title }),
  assignDocument: (uid: string, assignedUserUid: string | null) =>
    send('PATCH', path('documents', uid), { assignedUserUid }),
  forceUnlockDocument: (uid: string, reason: string) =>
    send(
      'DELETE',
      `${path('documents', uid, '/lock')}${buildQueryString({
        force: true,
        reason: reason === '' ? undefined : reason,
      })}`,
    ),
  deleteDocument: (uid: string) => send('DELETE', path('documents', uid)),

  getBook: (uid: string) => load<BookDetailResponse>(path('books', uid)),
  createBook: (payload: CreateBookRequest) => send('POST', '/books', payload),
  updateBook: (uid: string, payload: UpdateBookRequest) =>
    send('PATCH', path('books', uid), payload),
  deleteBook: (uid: string) => send('DELETE', path('books', uid)),
  addBookDocument: (bookUid: string, documentUid: string) =>
    send('POST', path('books', bookUid, '/documents'), { documentUid }),
  removeBookDocument: (bookUid: string, documentUid: string) =>
    send('DELETE', `${path('books', bookUid, '/documents')}/${encodeURIComponent(documentUid)}`),
  reorderBook: (bookUid: string, orderedDocUids: string[]) =>
    send('PATCH', path('books', bookUid, '/documents/reorder'), { orderedDocUids }),
  setExpectedPages: (bookUid: string, documentUid: string, expectedPages: number | null) =>
    send('PATCH', `${path('books', bookUid, '/documents')}/${encodeURIComponent(documentUid)}`, {
      expectedPages,
    }),
  getComposition: (uid: string) => load<BookCompositionResponse>(path('book-compositions', uid)),

  listTemplates: (titleUid: string) =>
    load<DocumentTemplateListResponse>(
      `/document-templates?titleUid=${encodeURIComponent(titleUid)}`,
    ),
  listOutputPresets: () =>
    load<OutputPresetListResponse>('/resources/output-presets?sortBy=name&sortOrder=asc'),
  listUsers: () => load<UserOptionListResponse>('/users'),
};
