import * as React from 'react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import type {
  BookCompositionResponse,
  BookDetailResponse,
  BookDocumentItemResponse,
  BookListResponse,
  BookSummaryResponse,
  CreateBookRequest,
  CreateEditionRequest,
  DocumentListResponse,
  DocumentResponse,
  DocumentTemplateListResponse,
  DocumentTemplateResponse,
  EditionListResponse,
  EditionResponse,
  EditionStatus,
  ForkEditionRequest,
  OutputPresetResponse,
  TitleResponse,
  UpdateBookRequest,
  UserOptionListResponse,
  UpdateEditionRequest,
} from '@publix/dtp-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  cn,
  toast,
} from '@publix/ui';
import { Plus, Search, Trash2 } from 'lucide-react';
import {
  AddExistingDocumentsDialog,
  BookDialog,
  type BookFormData,
} from '@/components/book';
import { ReorderPreviewDialog, computeTemplateReorder } from '@/components/book-composition';
import { DocumentDialog, type DocumentFormData } from '@/components/document';
import {
  EditionDialog,
  EditionStatusDialog,
  ForkDialog,
  formatEditionStatus,
} from '@/components/edition';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { collectEditionBookSyncDrift, loadSourceDocumentTemplateData } from '@/lib/book';
import { SaveAsTemplateDialog } from '@/components/template';
import type { OutputPresetListResponse } from '@/lib/list-responses';

type EditionsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titleUid: string;
  onOpenEditor: (documentUid: string) => void;
};

export const EditionsDialog = ({
  open,
  onOpenChange,
  titleUid,
  onOpenEditor,
}: EditionsDialogProps): React.ReactElement => {
  const [title, setTitle] = React.useState<TitleResponse | null>(null);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [documentsByEdition, setDocumentsByEdition] = React.useState<
    Record<string, DocumentResponse[]>
  >({});
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);
  const [outputPresets, setOutputPresets] = React.useState<OutputPresetResponse[]>([]);
  const [selectedEditionUid, setSelectedEditionUid] = React.useState<string | null>(null);
  const [selectedDocumentUid, setSelectedDocumentUid] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [truncatedNotice, setTruncatedNotice] = React.useState<string | null>(null);
  const [editionDialogOpen, setEditionDialogOpen] = React.useState(false);
  const [editingEdition, setEditingEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [statusEdition, setStatusEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [forkEdition, setForkEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [documentDialogOpen, setDocumentDialogOpen] = React.useState(false);
  const [editingDocument, setEditingDocument] = React.useState<DocumentResponse | undefined>(undefined);
  const [documentEditionUid, setDocumentEditionUid] = React.useState('');
  const [deleteEditionTarget, setDeleteEditionTarget] = React.useState<EditionResponse | undefined>(undefined);
  const [deleteDocumentTarget, setDeleteDocumentTarget] = React.useState<
    { uid: string; title: string } | undefined
  >(undefined);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateData, setTemplateData] = React.useState<Record<string, unknown> | null>(null);
  const [templateInitialName, setTemplateInitialName] = React.useState('');
  const [templateLoading, setTemplateLoading] = React.useState(false);
  const [bookTab, setBookTab] = React.useState<'documents' | 'books'>('documents');
  const [booksByEdition, setBooksByEdition] = React.useState<Record<string, BookSummaryResponse[]>>({});
  const [selectedBookUid, setSelectedBookUid] = React.useState<string | null>(null);
  const [selectedBookDocumentUid, setSelectedBookDocumentUid] = React.useState<string | null>(null);
  const [bookDetail, setBookDetail] = React.useState<BookDetailResponse | null>(null);
  const [bookLoading, setBookLoading] = React.useState(false);
  const [bookDialogOpen, setBookDialogOpen] = React.useState(false);
  const [editingBook, setEditingBook] = React.useState<BookSummaryResponse | undefined>(undefined);
  const [bookDefaultEditionUid, setBookDefaultEditionUid] = React.useState<string | undefined>(undefined);
  const [deleteBookTarget, setDeleteBookTarget] = React.useState<BookSummaryResponse | undefined>(undefined);
  const [addDocsBook, setAddDocsBook] = React.useState<BookSummaryResponse | undefined>(undefined);
  const [removeBookDocTarget, setRemoveBookDocTarget] = React.useState<
    { bookUid: string; documentUid: string; title: string } | undefined
  >(undefined);
  const [contextBook, setContextBook] = React.useState<BookSummaryResponse | null>(null);
  const [contextBookDocument, setContextBookDocument] = React.useState<BookDocumentItemResponse | null>(null);
  const [users, setUsers] = React.useState<UserOptionListResponse['items']>([]);
  const [assignTarget, setAssignTarget] = React.useState<
    { documentUid: string; title: string; currentAssignedUserUid: string | null } | undefined
  >(undefined);
  const [assignUserUid, setAssignUserUid] = React.useState('');
  const [assignSaving, setAssignSaving] = React.useState(false);
  const [reorderTarget, setReorderTarget] = React.useState<
    {
      bookUid: string;
      documents: BookDocumentItemResponse[];
      orderedDocUids: string[];
    } | undefined
  >(undefined);
  const [expectedPagesTarget, setExpectedPagesTarget] = React.useState<
    {
      bookUid: string;
      documentUid: string;
      title: string;
      currentExpectedPages: number | null;
    } | undefined
  >(undefined);
  const [expectedPagesInput, setExpectedPagesInput] = React.useState('');
  const [expectedPagesSaving, setExpectedPagesSaving] = React.useState(false);
  const templateSeqRef = React.useRef(0);
  const refreshSeqRef = React.useRef(0);
  const bookDetailSeqRef = React.useRef(0);

  React.useEffect(() => {
    if (!open) return;
    templateSeqRef.current += 1;
    refreshSeqRef.current += 1;
    setTitle(null);
    setEditions([]);
    setDocumentsByEdition({});
    setTemplates([]);
    setOutputPresets([]);
    setSelectedEditionUid(null);
    setSelectedDocumentUid(null);
    setSearch('');
    setLoading(true);
    setTruncatedNotice(null);
    setEditionDialogOpen(false);
    setEditingEdition(undefined);
    setStatusEdition(undefined);
    setForkEdition(undefined);
    setDocumentDialogOpen(false);
    setEditingDocument(undefined);
    setDeleteEditionTarget(undefined);
    setDeleteDocumentTarget(undefined);
    setDeleting(false);
    setDeleteError(null);
    setTemplateOpen(false);
    setTemplateData(null);
    setTemplateInitialName('');
    setTemplateLoading(false);
    setBookTab('documents');
    setBooksByEdition({});
    setSelectedBookUid(null);
    setSelectedBookDocumentUid(null);
    setBookDetail(null);
    setBookLoading(false);
    setBookDialogOpen(false);
    setEditingBook(undefined);
    setBookDefaultEditionUid(undefined);
    setDeleteBookTarget(undefined);
    setAddDocsBook(undefined);
    setRemoveBookDocTarget(undefined);
    setContextBook(null);
    setContextBookDocument(null);
    setUsers([]);
    setAssignTarget(undefined);
    setAssignUserUid('');
    setAssignSaving(false);
    setReorderTarget(undefined);
    setExpectedPagesTarget(undefined);
    setExpectedPagesInput('');
    setExpectedPagesSaving(false);
  }, [open, titleUid]);

  const refreshData = React.useCallback(async (): Promise<void> => {
    const seq = ++refreshSeqRef.current;
    try {
      const data = await fetchEditions(titleUid);
      if (seq !== refreshSeqRef.current) return;
      const items = data?.items ?? [];
      setEditions(items);
      setSelectedEditionUid((prev) =>
        items.find((edition) => edition.uid === prev)?.uid ?? items[0]?.uid ?? null,
      );
      setSelectedDocumentUid(null);
      let truncated = (data?.total ?? 0) > items.length;
      const docsEntries = await Promise.all(
        items.map(async (edition) => {
          const docs = await fetchDocuments(edition.uid);
          const docItems = docs?.items ?? [];
          if ((docs?.total ?? 0) > docItems.length) truncated = true;
          return [edition.uid, docItems] as const;
        }),
      );
      if (seq !== refreshSeqRef.current) return;
      setDocumentsByEdition(Object.fromEntries(docsEntries));
      const booksEntries = await Promise.all(
        items.map(async (edition) => {
          const books = await fetchBooks(edition.uid);
          return [edition.uid, books?.items ?? []] as const;
        }),
      );
      if (seq !== refreshSeqRef.current) return;
      setBooksByEdition(Object.fromEntries(booksEntries));
      setTruncatedNotice(truncated ? '항목이 많아 처음 100건만 표시하고 있습니다.' : null);
    } catch (err) {
      if (seq === refreshSeqRef.current) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '발행본 목록을 불러올 수 없습니다.'),
        });
      }
    } finally {
      if (seq === refreshSeqRef.current) setLoading(false);
    }
  }, [titleUid]);

  React.useEffect(() => {
    if (!open) return;
    void refreshData();
  }, [open, refreshData]);

  const refreshBookDetail = React.useCallback(async (bookUid: string): Promise<void> => {
    const seq = ++bookDetailSeqRef.current;
    setBookLoading(true);
    try {
      const detail = await fetchBookDetail(bookUid);
      if (seq !== bookDetailSeqRef.current) return;
      setBookDetail(detail ?? null);
    } catch (err) {
      if (seq === bookDetailSeqRef.current) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '북 정보를 불러올 수 없습니다.'),
        });
      }
    } finally {
      if (seq === bookDetailSeqRef.current) setBookLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const titleRes = await fetchTitle(titleUid);
        if (!cancelled && titleRes !== undefined) setTitle(titleRes);
      } catch (err) {
        if (!cancelled) {
          toast.add({
            type: 'error',
            description: getErrorMessage(err, '출판물 정보를 불러올 수 없습니다.'),
          });
        }
      }
      try {
        const templatesRes = await fetchTemplates(titleUid);
        if (!cancelled) setTemplates(templatesRes?.items ?? []);
      } catch (err) {
        if (!cancelled) {
          toast.add({
            type: 'error',
            description: getErrorMessage(err, '문서 템플릿 목록을 불러올 수 없습니다.'),
          });
        }
      }
      try {
        const presetsRes = await fetchOutputPresets();
        if (!cancelled) setOutputPresets(presetsRes?.items ?? []);
      } catch {
        // Output preset list is optional in the dialog.
      }
      try {
        const usersRes = await fetchApi<UserOptionListResponse>('/users');
        if (!cancelled) setUsers(usersRes?.items ?? []);
      } catch (userErr) {
        if (userErr instanceof ApiError && userErr.status === 403) {
          if (!cancelled) setUsers([]);
        } else if (!cancelled) {
          toast.add({
            type: 'error',
            description: getErrorMessage(userErr, '사용자 목록을 불러올 수 없습니다.'),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, titleUid]);

  const handleOpenEditor = React.useCallback(
    (documentUid: string): void => {
      onOpenChange(false);
      onOpenEditor(documentUid);
    },
    [onOpenChange, onOpenEditor],
  );

  const handleLoadEdition = React.useCallback(async (uid: string): Promise<EditionResponse> => {
    const result = await fetchEdition(uid);
    if (result === undefined) throw new Error('발행본을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleEditionSubmit = React.useCallback(
    async (
      payload: { create: CreateEditionRequest; update: UpdateEditionRequest },
      isEdit: boolean,
      editionUid?: string,
    ): Promise<void> => {
      try {
        if (isEdit && editionUid !== undefined) {
          await patchEdition(editionUid, payload.update);
        } else {
          await createEdition(titleUid, payload.create);
        }
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '발행본 생성에 실패했습니다.'));
      }
    },
    [refreshData, titleUid],
  );

  const handleEditionDelete = React.useCallback(
    async (editionUid: string): Promise<void> => {
      await deleteEdition(editionUid);
      await refreshData();
    },
    [refreshData],
  );

  const handleConfirmDeleteEdition = React.useCallback(async (): Promise<void> => {
    if (deleteEditionTarget === undefined) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteEdition(deleteEditionTarget.uid);
      setDeleteEditionTarget(undefined);
      await refreshData();
    } catch (err) {
      setDeleteError(getErrorMessage(err, '발행본 삭제에 실패했습니다.'));
    } finally {
      setDeleting(false);
    }
  }, [deleteEditionTarget, refreshData]);

  const handleConfirmDeleteDocument = React.useCallback(async (): Promise<void> => {
    if (deleteDocumentTarget === undefined) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteDocument(deleteDocumentTarget.uid);
      setDeleteDocumentTarget(undefined);
      await refreshData();
    } catch (err) {
      setDeleteError(getErrorMessage(err, '문서 삭제에 실패했습니다.'));
    } finally {
      setDeleting(false);
    }
  }, [deleteDocumentTarget, refreshData]);

  const handleStatusChange = React.useCallback(
    async (edition: EditionResponse, to: EditionStatus): Promise<void> => {
      await patchEditionStatus(edition.uid, to);
      await refreshData();
    },
    [refreshData],
  );

  const handleFork = React.useCallback(
    async (edition: EditionResponse, payload: ForkEditionRequest): Promise<void> => {
      await requestEditionFork(edition.uid, payload);
      await refreshData();
    },
    [refreshData],
  );

  const handleOpenSaveTemplate = React.useCallback(
    async (doc: DocumentResponse): Promise<void> => {
      const seq = ++templateSeqRef.current;
      setTemplateLoading(true);
      try {
        const source = await loadSourceDocumentTemplateData(doc.uid);
        if (seq !== templateSeqRef.current) return;
        if (source === null) {
          setTemplateData(null);
          setTemplateInitialName('');
          toast.add({ type: 'error', description: '문서 내용을 불러올 수 없습니다.' });
          setTemplateLoading(false);
          return;
        }
        setTemplateData(source.data);
        setTemplateInitialName(source.title);
        setTemplateOpen(true);
      } catch (err) {
        if (seq === templateSeqRef.current) {
          toast.add({
            type: 'error',
            description: getErrorMessage(err, '문서 내용을 불러올 수 없습니다.'),
          });
        }
      } finally {
        if (seq === templateSeqRef.current) setTemplateLoading(false);
      }
    },
    [],
  );

  const handleLoadDocument = React.useCallback(async (uid: string): Promise<DocumentResponse> => {
    const result = await fetchDocument(uid);
    if (result === undefined) throw new Error('문서를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleDocumentSubmit = React.useCallback(
    async (formData: DocumentFormData, isEdit: boolean, documentUid?: string): Promise<void> => {
      try {
        if (isEdit && documentUid !== undefined) {
          await patchDocument(documentUid, formData);
        } else {
          await createDocument(formData);
        }
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, `문서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [refreshData],
  );

  const handleDocumentDelete = React.useCallback(
    async (documentUid: string): Promise<void> => {
      await deleteDocument(documentUid);
      await refreshData();
    },
    [refreshData],
  );

  const handleSelectBook = React.useCallback(
    (book: BookSummaryResponse): void => {
      setSelectedBookUid(book.uid);
      setSelectedBookDocumentUid(null);
      setBookDetail(null);
      void refreshBookDetail(book.uid);
    },
    [refreshBookDetail],
  );

  const handleLoadBook = React.useCallback(async (uid: string): Promise<BookDetailResponse> => {
    const result = await fetchBookDetail(uid);
    if (result === undefined) throw new Error('북을 불러올 수 없습니다.');
    return result;
  }, []);

  const handleBookSubmit = React.useCallback(
    async (
      data: BookFormData,
      isEdit: boolean,
      bookUid: string | undefined,
      version: number | null,
    ): Promise<void> => {
      try {
        const name = data.name.trim();
        const description = data.description.trim();
        if (isEdit && bookUid !== undefined) {
          if (version === null) {
            throw new Error('북 버전 정보를 불러오지 못해 수정할 수 없습니다.');
          }
          const payload: UpdateBookRequest = {
            name,
            ...(description === '' ? { description: null } : { description }),
            version,
          };
          await patchBook(bookUid, payload);
          toast.add({ type: 'success', description: '북을 수정했습니다.' });
          await refreshData();
          if (selectedBookUid === bookUid) await refreshBookDetail(bookUid);
        } else {
          const payload: CreateBookRequest = {
            editionUid: data.editionUid,
            name,
            ...(description !== '' && { description }),
          };
          await createBook(payload);
          toast.add({ type: 'success', description: '북을 추가했습니다.' });
          await refreshData();
        }
      } catch (err) {
        throw new Error(resolveSubmitError(err, `북 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
      }
    },
    [refreshBookDetail, refreshData, selectedBookUid],
  );

  const handleBookDelete = React.useCallback(
    async (bookUid: string): Promise<void> => {
      await deleteBook(bookUid);
      toast.add({ type: 'success', description: '북을 삭제했습니다.' });
      if (selectedBookUid === bookUid) {
        setSelectedBookUid(null);
        setSelectedBookDocumentUid(null);
        setBookDetail(null);
      }
      await refreshData();
    },
    [refreshData, selectedBookUid],
  );

  const handleConfirmDeleteBook = React.useCallback(async (): Promise<void> => {
    if (deleteBookTarget === undefined) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await handleBookDelete(deleteBookTarget.uid);
      setDeleteBookTarget(undefined);
    } catch (err) {
      setDeleteError(getErrorMessage(err, '북 삭제에 실패했습니다.'));
    } finally {
      setDeleting(false);
    }
  }, [deleteBookTarget, handleBookDelete]);

  const handleAddExistingDocuments = React.useCallback(
    async (documentUids: string[]): Promise<void> => {
      if (addDocsBook === undefined) return;
      const bookUid = addDocsBook.uid;
      let addedCount = 0;
      const failures: string[] = [];
      for (const documentUid of documentUids) {
        try {
          await addBookDocument(bookUid, documentUid);
          addedCount += 1;
        } catch (err) {
          failures.push(getErrorMessage(err, '문서를 추가할 수 없습니다.'));
        }
      }
      if (failures.length === 0) {
        toast.add({ type: 'success', description: `${addedCount}건 추가했습니다.` });
      } else {
        toast.add({
          type: 'error',
          description: `${addedCount}건 추가 · ${failures.length}건 실패: ${failures[0] ?? ''}`,
        });
      }
      await refreshData();
      if (selectedBookUid === bookUid) await refreshBookDetail(bookUid);
    },
    [addDocsBook, refreshBookDetail, refreshData, selectedBookUid],
  );

  const handleConfirmRemoveBookDocument = React.useCallback(async (): Promise<void> => {
    if (removeBookDocTarget === undefined) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBookDocument(removeBookDocTarget.bookUid, removeBookDocTarget.documentUid);
      toast.add({ type: 'success', description: '북에서 문서를 제거했습니다.' });
      setSelectedBookDocumentUid(null);
      setRemoveBookDocTarget(undefined);
      await refreshData();
      await refreshBookDetail(removeBookDocTarget.bookUid);
    } catch (err) {
      setDeleteError(getErrorMessage(err, '북에서 문서를 제거하지 못했습니다.'));
    } finally {
      setDeleting(false);
    }
  }, [refreshBookDetail, refreshData, removeBookDocTarget]);

  const lookupUserName = React.useCallback(
    (uid: string | null): string | null => {
      if (uid === null) return null;
      return users.find((user) => user.uid === uid)?.name ?? null;
    },
    [users],
  );

  const refreshAfterAssignment = React.useCallback(async (): Promise<void> => {
    await refreshData();
    if (selectedBookUid !== null) await refreshBookDetail(selectedBookUid);
  }, [refreshBookDetail, refreshData, selectedBookUid]);

  const openAssignDialog = React.useCallback(
    (documentUid: string, title: string, currentAssignedUserUid: string | null): void => {
      setAssignTarget({ documentUid, title, currentAssignedUserUid });
      setAssignUserUid(currentAssignedUserUid ?? '');
      setAssignSaving(false);
    },
    [],
  );

  const handleAssignSubmit = React.useCallback(async (): Promise<void> => {
    if (assignTarget === undefined || assignUserUid === '') return;
    setAssignSaving(true);
    try {
      await patchDocumentAssignment(assignTarget.documentUid, assignUserUid);
      toast.add({ type: 'success', description: '담당을 배정했습니다.' });
      setAssignTarget(undefined);
      await refreshAfterAssignment();
    } catch (err) {
      toast.add({
        type: 'error',
        description: getErrorMessage(err, '담당 배정에 실패했습니다.'),
      });
    } finally {
      setAssignSaving(false);
    }
  }, [assignTarget, assignUserUid, refreshAfterAssignment]);

  const handleUnassignDocument = React.useCallback(
    async (documentUid: string): Promise<void> => {
      try {
        await patchDocumentAssignment(documentUid, null);
        toast.add({ type: 'success', description: '담당 배정을 해제했습니다.' });
        await refreshAfterAssignment();
      } catch (err) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '담당 해제에 실패했습니다.'),
        });
      }
    },
    [refreshAfterAssignment],
  );

  const handlePrepareReorder = React.useCallback(
    async (book: BookSummaryResponse): Promise<void> => {
      try {
        const detail =
          bookDetail?.uid === book.uid ? bookDetail : await fetchBookDetail(book.uid);
        if (detail === undefined || detail.sourceCompositionUid === null) return;
        const composition = await fetchBookComposition(detail.sourceCompositionUid);
        if (composition === undefined) {
          toast.add({
            type: 'error',
            description: '북 구성 템플릿 정보를 불러올 수 없습니다.',
          });
          return;
        }
        const currentDocuments = [...detail.documents].sort(
          (left, right) => left.sortOrder - right.sortOrder,
        );
        const result = computeTemplateReorder(currentDocuments, composition.items);
        if (result.unchanged) {
          toast.add({ type: 'info', description: '이미 북 구성 순서와 같습니다.' });
          return;
        }
        setReorderTarget({
          bookUid: book.uid,
          documents: currentDocuments,
          orderedDocUids: result.orderedDocUids,
        });
      } catch (err) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '북 구성 순서를 계산할 수 없습니다.'),
        });
      }
    },
    [bookDetail],
  );

  const handleReorderApplied = React.useCallback(
    async (bookUid: string): Promise<void> => {
      await refreshData();
      await refreshBookDetail(bookUid);
    },
    [refreshBookDetail, refreshData],
  );

  const openExpectedPagesDialog = React.useCallback(
    (
      bookUid: string,
      documentUid: string,
      title: string,
      currentExpectedPages: number | null,
    ): void => {
      setExpectedPagesTarget({ bookUid, documentUid, title, currentExpectedPages });
      setExpectedPagesInput(
        currentExpectedPages === null ? '' : String(currentExpectedPages),
      );
      setExpectedPagesSaving(false);
    },
    [],
  );

  const handleExpectedPagesSubmit = React.useCallback(async (): Promise<void> => {
    if (expectedPagesTarget === undefined) return;
    const expectedPages =
      expectedPagesInput === '' ? null : Number(expectedPagesInput);
    if (
      expectedPages !== null &&
      (!Number.isInteger(expectedPages) || expectedPages < 1)
    ) {
      toast.add({
        type: 'error',
        description: '예정 쪽수는 1 이상의 정수여야 합니다.',
      });
      return;
    }
    setExpectedPagesSaving(true);
    try {
      await patchBookDocumentExpectedPages(
        expectedPagesTarget.bookUid,
        expectedPagesTarget.documentUid,
        expectedPages,
      );
      toast.add({ type: 'success', description: '예정 쪽수를 저장했습니다.' });
      setExpectedPagesTarget(undefined);
      await refreshData();
      await refreshBookDetail(expectedPagesTarget.bookUid);
    } catch (err) {
      toast.add({
        type: 'error',
        description: getErrorMessage(err, '예정 쪽수를 저장하지 못했습니다.'),
      });
    } finally {
      setExpectedPagesSaving(false);
    }
  }, [expectedPagesInput, expectedPagesTarget, refreshBookDetail, refreshData]);

  const handleOpenBookFirstDocument = React.useCallback(
    async (book: BookSummaryResponse): Promise<void> => {
      try {
        const detail = bookDetail?.uid === book.uid ? bookDetail : await fetchBookDetail(book.uid);
        const first = detail?.documents[0];
        if (first === undefined) {
          toast.add({ type: 'info', description: '북에 문서가 없습니다.' });
          return;
        }
        handleOpenEditor(first.documentUid);
      } catch (err) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '북 정보를 불러올 수 없습니다.'),
        });
      }
    },
    [bookDetail, handleOpenEditor],
  );

  const filteredEditions = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query === '') return editions;
    return editions.filter((edition) => {
      const docs = documentsByEdition[edition.uid] ?? [];
      return (
        edition.name.toLowerCase().includes(query) ||
        docs.some((doc) => doc.title.toLowerCase().includes(query))
      );
    });
  }, [editions, documentsByEdition, search]);

  const selectedEdition = editions.find((edition) => edition.uid === selectedEditionUid);
  const selectedEditionDocs = selectedEdition !== undefined
    ? documentsByEdition[selectedEdition.uid] ?? []
    : [];
  const selectedDocument = selectedEditionDocs.find((doc) => doc.uid === selectedDocumentUid) ?? null;
  const selectedEditionBooks = selectedEdition !== undefined
    ? booksByEdition[selectedEdition.uid] ?? []
    : [];
  const selectedBookDocuments = React.useMemo(
    () =>
      bookDetail?.uid === selectedBookUid
        ? [...bookDetail.documents].sort((a, b) => a.sortOrder - b.sortOrder)
        : [],
    [bookDetail, selectedBookUid],
  );
  const selectedBookDocument =
    selectedBookDocuments.find((doc) => doc.documentUid === selectedBookDocumentUid) ?? null;
  const firstBookDocumentUid = selectedBookDocuments[0]?.documentUid ?? null;
  const expectedPagesTotal = selectedBookDocuments.reduce(
    (sum, doc) => sum + (doc.expectedPages ?? 0),
    0,
  );
  const actualPagesTotal = selectedBookDocuments.reduce(
    (sum, doc) => sum + (doc.cachedPageRange?.pageCount ?? 0),
    0,
  );
  const addDocsExistingUids = React.useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        bookDetail !== null && bookDetail.uid === addDocsBook?.uid
          ? bookDetail.documents.map((doc) => doc.documentUid)
          : [],
      ),
    [addDocsBook, bookDetail],
  );
  const contextBookAssignedUserUid = contextBookDocument?.assignedUserUid ?? null;
  const contextBookSourceCompositionUid =
    contextBook === null
      ? null
      : contextBook.uid === bookDetail?.uid
        ? bookDetail.sourceCompositionUid
        : contextBook.sourceCompositionUid;
  const [contextEdition, setContextEdition] = React.useState<EditionResponse | null>(null);
  const [contextDocument, setContextDocument] = React.useState<DocumentResponse | null>(null);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <DialogContent className="flex h-[80svh] w-[min(96rem,92vw)] flex-col gap-0 p-0 sm:max-w-5xl" showCloseButton={false}>
          <DialogHeader className="shrink-0 border-b px-4 py-2">
            <DialogTitle>{title?.name ?? '출판물'}</DialogTitle>
            <DialogDescription>
              발행본과 문서를 선택한 뒤 편집기를 엽니다.
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 flex-1 grid-cols-[16rem_1fr] overflow-hidden">
            <aside className="flex flex-col overflow-hidden border-r">
              <div className="flex items-center gap-1 border-b px-2 py-2">
                <Search className="size-3.5 text-muted-foreground" />
                <Input
                  aria-label="발행본 또는 문서 검색"
                  className="h-7 flex-1"
                  placeholder="발행본/문서 검색"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <Button
                  className="ml-2"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditionDialogOpen(true);
                  }}
                >
                  <Plus />
                  새 발행본
                </Button>
              </div>
              <ContextMenu>
                <ContextMenuTrigger className="block min-h-0 flex-1 overflow-auto p-1">
                {loading ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    발행본을 불러오는 중…
                  </div>
                ) : filteredEditions.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    발행본이 없습니다.
                  </div>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {filteredEditions.map((edition) => {
                      const docs = documentsByEdition[edition.uid] ?? [];
                      const selected = edition.uid === selectedEditionUid;
                      return (
                        <li key={edition.uid}>
                          <button
                            type="button"
                            aria-current={selected ? 'true' : undefined}
                            className={cn(
                              'flex h-10 w-full flex-col items-start justify-center gap-0.5 rounded-sm px-2 text-left transition-colors',
                              selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
                            )}
                            onClick={() => {
                              setSelectedEditionUid(edition.uid);
                              setSelectedDocumentUid(null);
                              setSelectedBookUid(null);
                              setSelectedBookDocumentUid(null);
                              setBookDetail(null);
                            }}
                            onContextMenu={() => setContextEdition(edition)}
                          >
                            <span className="text-sm font-medium">{edition.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {docs.length}개 문서
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </ContextMenuTrigger>
              <ContextMenuContent>
                {contextEdition !== null && (
                  <>
                    <ContextMenuItem
                      onClick={() => {
                        setEditingEdition(contextEdition);
                        setEditionDialogOpen(true);
                      }}
                    >
                      정보 수정
                    </ContextMenuItem>
                    <ContextMenuItem
                      onClick={() => setStatusEdition(contextEdition)}
                    >
                      상태 변경
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={title === null}
                      onClick={() => setForkEdition(contextEdition)}
                    >
                      복제
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onClick={() => {
                        setSelectedEditionUid(contextEdition.uid);
                        setSelectedDocumentUid(null);
                        setSelectedBookUid(null);
                        setSelectedBookDocumentUid(null);
                        setBookDetail(null);
                        setDocumentEditionUid(contextEdition.uid);
                        setDocumentDialogOpen(true);
                      }}
                    >
                      문서 추가
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      variant="destructive"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteDocumentTarget(undefined);
                        setDeleteEditionTarget(contextEdition);
                      }}
                    >
                      <Trash2 />
                      삭제
                    </ContextMenuItem>
                  </>
                )}
              </ContextMenuContent>
            </ContextMenu>
            </aside>
            <section className="flex min-h-0 flex-col overflow-hidden">
              {selectedEdition === undefined ? (
                <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                  발행본을 선택하세요.
                </div>
              ) : (
                <>
                  <div className="border-b px-3 py-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold">{selectedEdition.name}</h3>
                      <span className="rounded border px-2 py-0.5 text-xs text-muted-foreground">
                        {formatEditionStatus(selectedEdition.status)}
                      </span>
                      <div className="ml-auto flex items-center gap-2">
                        <div
                          className="flex items-center gap-0.5 rounded-sm border p-0.5"
                          role="group"
                          aria-label="문서·북 보기 전환"
                        >
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-pressed={bookTab === 'documents'}
                            className={cn(
                              'h-7',
                              bookTab === 'documents' && 'bg-accent text-accent-foreground',
                            )}
                            onClick={() => setBookTab('documents')}
                          >
                            문서
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-pressed={bookTab === 'books'}
                            className={cn(
                              'h-7',
                              bookTab === 'books' && 'bg-accent text-accent-foreground',
                            )}
                            onClick={() => setBookTab('books')}
                          >
                            북
                          </Button>
                        </div>
                        {bookTab === 'documents' ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setEditingDocument(undefined);
                              setDocumentEditionUid(selectedEdition.uid);
                              setDocumentDialogOpen(true);
                            }}
                          >
                            문서 추가
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => {
                              setEditingBook(undefined);
                              setBookDefaultEditionUid(selectedEdition.uid);
                              setBookDialogOpen(true);
                            }}
                          >
                            북 추가
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                  {bookTab === 'documents' ? (
                    <ContextMenu>
                      <ContextMenuTrigger className="block min-h-0 flex-1 overflow-auto">
                      {selectedEditionDocs.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                          문서가 없습니다.
                        </div>
                      ) : (
                        <ul className="h-full divide-y">
                          {selectedEditionDocs.map((doc) => {
                            const assignedName = lookupUserName(doc.assignedUserUid);
                            return (
                            <li
                              key={doc.uid}
                              className={cn(
                                'flex flex-col gap-1 px-3 py-1.5 text-sm transition-colors',
                                doc.uid === selectedDocumentUid
                                  ? 'bg-accent text-accent-foreground'
                                  : 'hover:bg-accent/40',
                              )}
                            >
                              <button
                                type="button"
                                className="flex flex-col items-start gap-0.5 text-left"
                                onClick={() => setSelectedDocumentUid(doc.uid)}
                                onContextMenu={() => setContextDocument(doc)}
                              >
                                <span className="font-medium">{doc.title}</span>
                                <span className="text-xs text-muted-foreground">
                                  v{doc.version}
                                </span>
                                {assignedName !== null && (
                                  <span className="text-xs text-muted-foreground">
                                    담당 · {assignedName}
                                  </span>
                                )}
                              </button>
                            </li>
                            );
                          })}
                        </ul>
                      )}
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        {contextDocument !== null && (
                          <>
                            <ContextMenuItem
                              onClick={() => handleOpenEditor(contextDocument.uid)}
                            >
                              편집기 열기
                            </ContextMenuItem>
                            <ContextMenuItem
                              disabled={templateLoading}
                              onClick={() => void handleOpenSaveTemplate(contextDocument)}
                            >
                              템플릿으로 저장
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            {contextDocument.assignedUserUid !== null && (
                              <ContextMenuItem
                                onClick={() => void handleUnassignDocument(contextDocument.uid)}
                              >
                                담당 해제
                              </ContextMenuItem>
                            )}
                            <ContextMenuItem
                              onClick={() =>
                                openAssignDialog(
                                  contextDocument.uid,
                                  contextDocument.title,
                                  contextDocument.assignedUserUid,
                                )
                              }
                            >
                              담당 배정
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              onClick={() => {
                                setEditingDocument(contextDocument);
                                setDocumentDialogOpen(true);
                              }}
                            >
                              정보 수정
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              variant="destructive"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteEditionTarget(undefined);
                                setDeleteDocumentTarget(contextDocument);
                              }}
                            >
                              <Trash2 />
                              삭제
                            </ContextMenuItem>
                          </>
                        )}
                      </ContextMenuContent>
                    </ContextMenu>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                      <ContextMenu>
                        <ContextMenuTrigger className="block max-h-56 shrink-0 overflow-auto border-b">
                          {selectedEditionBooks.length === 0 ? (
                            <div className="flex items-center justify-center px-3 py-6 text-sm text-muted-foreground">
                              북이 없습니다.
                            </div>
                          ) : (
                            <ul className="divide-y">
                              {selectedEditionBooks.map((book) => (
                                <li key={book.uid}>
                                  <button
                                    type="button"
                                    aria-current={book.uid === selectedBookUid ? 'true' : undefined}
                                    className={cn(
                                      'flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left text-sm transition-colors',
                                      book.uid === selectedBookUid
                                        ? 'bg-accent text-accent-foreground'
                                        : 'hover:bg-accent/40',
                                    )}
                                    onClick={() => handleSelectBook(book)}
                                    onContextMenu={() => setContextBook(book)}
                                  >
                                    <span className="font-medium">{book.name}</span>
                                    <span className="text-xs text-muted-foreground">
                                      {book.documentCount}개 문서
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          {contextBook !== null && (
                            <>
                              <ContextMenuItem
                                disabled={contextBook.documentCount === 0}
                                onClick={() => void handleOpenBookFirstDocument(contextBook)}
                              >
                                문서 열기
                              </ContextMenuItem>
                              <ContextMenuItem
                                onClick={() => {
                                  if (selectedBookUid !== contextBook.uid) {
                                    setSelectedBookUid(contextBook.uid);
                                    setSelectedBookDocumentUid(null);
                                    setBookDetail(null);
                                    void refreshBookDetail(contextBook.uid);
                                  }
                                  setAddDocsBook(contextBook);
                                }}
                              >
                                북 문서 추가
                              </ContextMenuItem>
                              <ContextMenuItem
                                onClick={() => {
                                  setEditingBook(contextBook);
                                  setBookDefaultEditionUid(undefined);
                                  setBookDialogOpen(true);
                                }}
                              >
                                정보 수정
                              </ContextMenuItem>
                              {contextBookSourceCompositionUid !== null && (
                                <ContextMenuItem
                                  onClick={() => void handlePrepareReorder(contextBook)}
                                >
                                  북 구성 순서로 재정렬
                                </ContextMenuItem>
                              )}
                              <ContextMenuSeparator />
                              <ContextMenuItem
                                variant="destructive"
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleteEditionTarget(undefined);
                                  setDeleteDocumentTarget(undefined);
                                  setDeleteBookTarget(contextBook);
                                }}
                              >
                                <Trash2 />
                                삭제
                              </ContextMenuItem>
                            </>
                          )}
                        </ContextMenuContent>
                      </ContextMenu>
                      <div className="min-h-0 flex-1 overflow-auto">
                        {selectedBookUid === null ? (
                          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                            북을 선택하세요.
                          </div>
                        ) : bookLoading ? (
                          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                            북 정보를 불러오는 중…
                          </div>
                        ) : selectedBookDocuments.length === 0 ? (
                          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                            북에 문서가 없습니다.
                          </div>
                        ) : (
                          <div className="flex min-h-full flex-col">
                            <div className="border-b px-3 py-1.5 text-xs text-muted-foreground">
                              예정 {expectedPagesTotal}쪽 · 실제 {actualPagesTotal}쪽
                            </div>
                            <ContextMenu>
                            <ContextMenuTrigger className="block min-h-0 flex-1 overflow-auto">
                              <ul className="divide-y">
                                {selectedBookDocuments.map((doc) => {
                                  const expectedPages = doc.expectedPages;
                                  const actualPages = doc.cachedPageRange?.pageCount ?? null;
                                  const assignedName = lookupUserName(doc.assignedUserUid);
                                  return (
                                  <li
                                    key={doc.uid}
                                    className={cn(
                                      'flex flex-col gap-1 px-3 py-1.5 text-sm transition-colors',
                                      doc.documentUid === selectedBookDocumentUid
                                        ? 'bg-accent text-accent-foreground'
                                        : 'hover:bg-accent/40',
                                    )}
                                  >
                                    <button
                                      type="button"
                                      className="flex flex-col items-start gap-0.5 text-left"
                                      onClick={() => setSelectedBookDocumentUid(doc.documentUid)}
                                      onDoubleClick={() => handleOpenEditor(doc.documentUid)}
                                      onContextMenu={() => setContextBookDocument(doc)}
                                    >
                                      <span className="font-medium">{doc.title}</span>
                                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                        <span>v{doc.version}</span>
                                        {doc.lockUserName !== null && (
                                          <span className="rounded border px-1.5 py-0.5">
                                            잠금 · {doc.lockUserName}
                                          </span>
                                        )}
                                        {doc.lockUserName === null && doc.isLock && (
                                          <span className="rounded border px-1.5 py-0.5">
                                            잠금
                                          </span>
                                        )}
                                      </span>
                                      <span className="text-xs text-muted-foreground">
                                        예정 {expectedPages ?? '—'} · 실제 {actualPages ?? '—'}
                                      </span>
                                      {assignedName !== null && (
                                        <span className="text-xs text-muted-foreground">
                                          담당 · {assignedName}
                                        </span>
                                      )}
                                    </button>
                                  </li>
                                  );
                                })}
                              </ul>
                            </ContextMenuTrigger>
                            <ContextMenuContent>
                              {contextBookDocument !== null && (
                                <>
                                  <ContextMenuItem
                                    onClick={() => handleOpenEditor(contextBookDocument.documentUid)}
                                  >
                                    편집기 열기
                                  </ContextMenuItem>
                                  <ContextMenuItem
                                    onClick={() =>
                                      openExpectedPagesDialog(
                                        bookDetail?.uid ?? selectedBookUid ?? '',
                                        contextBookDocument.documentUid,
                                        contextBookDocument.title,
                                        contextBookDocument.expectedPages,
                                      )
                                    }
                                  >
                                    예정 쪽수 수정
                                  </ContextMenuItem>
                                  <ContextMenuItem
                                    onClick={() =>
                                      setRemoveBookDocTarget({
                                        bookUid: bookDetail?.uid ?? selectedBookUid ?? '',
                                        documentUid: contextBookDocument.documentUid,
                                        title: contextBookDocument.title,
                                      })
                                    }
                                  >
                                    북에서 제거
                                  </ContextMenuItem>
                                  <ContextMenuSeparator />
                                  {contextBookAssignedUserUid !== null && (
                                    <ContextMenuItem
                                      onClick={() =>
                                        void handleUnassignDocument(contextBookDocument.documentUid)
                                      }
                                    >
                                      담당 해제
                                    </ContextMenuItem>
                                  )}
                                  <ContextMenuItem
                                    onClick={() =>
                                      openAssignDialog(
                                        contextBookDocument.documentUid,
                                        contextBookDocument.title,
                                        contextBookAssignedUserUid,
                                      )
                                    }
                                  >
                                    담당 배정
                                  </ContextMenuItem>
                                  <ContextMenuSeparator />
                                  <ContextMenuItem
                                    variant="destructive"
                                    onClick={() => {
                                      setDeleteError(null);
                                      setDeleteEditionTarget(undefined);
                                      setDeleteBookTarget(undefined);
                                      setDeleteDocumentTarget({
                                        uid: contextBookDocument.documentUid,
                                        title: contextBookDocument.title,
                                      });
                                    }}
                                  >
                                    <Trash2 />
                                    삭제
                                  </ContextMenuItem>
                                </>
                              )}
                            </ContextMenuContent>
                          </ContextMenu>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
          {truncatedNotice !== null && (
            <div className="border-t px-6 py-2 text-xs text-muted-foreground" role="status">
              {truncatedNotice}
            </div>
          )}
          <DialogFooter className="shrink-0 border-t px-4 py-2">
            <DialogClose render={<Button variant="outline" />}>닫기</DialogClose>
            <span
              title={
                bookTab === 'books' &&
                selectedBookUid !== null &&
                !bookLoading &&
                firstBookDocumentUid === null
                  ? '북에 문서가 없습니다.'
                  : undefined
              }
            >
              <Button
                disabled={
                  bookTab === 'documents'
                    ? selectedDocument === null || loading
                    : selectedBookUid === null || bookLoading || firstBookDocumentUid === null || loading
                }
                onClick={() => {
                  if (bookTab === 'documents') {
                    if (selectedDocument === null) return;
                    handleOpenEditor(selectedDocument.uid);
                    return;
                  }
                  if (firstBookDocumentUid === null) return;
                  handleOpenEditor(firstBookDocumentUid);
                }}
              >
                편집기 열기
              </Button>
            </span>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <EditionDialog
        open={editionDialogOpen}
        onOpenChange={setEditionDialogOpen}
        onSaved={() => undefined}
        edition={editingEdition}
        titles={title !== null ? [title] : []}
        outputPresets={outputPresets}
        fixedTitleUid={titleUid}
        onLoadData={handleLoadEdition}
        onSubmit={handleEditionSubmit}
        onDelete={handleEditionDelete}
      />
      <EditionStatusDialog
        open={statusEdition !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setStatusEdition(undefined);
        }}
        edition={statusEdition}
        onSubmit={handleStatusChange}
        checkSyncDrift={(edition) => collectEditionBookSyncDrift(edition.uid)}
      />
      <ForkDialog
        open={forkEdition !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setForkEdition(undefined);
        }}
        edition={forkEdition}
        publicationType={title?.publicationType ?? 'BOOK'}
        onSubmit={handleFork}
      />
      <DocumentDialog
        open={documentDialogOpen}
        onOpenChange={setDocumentDialogOpen}
        onSaved={() => undefined}
        document={editingDocument}
        editions={editions}
        defaultEditionUid={documentEditionUid}
        templates={templates}
        onLoadData={handleLoadDocument}
        onSubmit={handleDocumentSubmit}
        onDelete={handleDocumentDelete}
      />
      <SaveAsTemplateDialog
        open={templateOpen}
        onOpenChange={(nextOpen) => {
          setTemplateOpen(nextOpen);
          if (!nextOpen) setTemplateData(null);
        }}
        data={templateData}
        titleUid={titleUid}
        defaultScope="title"
        initialName={templateInitialName}
        onCreated={(created) =>
          setTemplates((prev) =>
            prev.some((item) => item.uid === created.uid) ? prev : [...prev, created],
          )
        }
        createdActions={(created) => (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenEditor(created.uid)}
          >
            작성 화면에서 열기
          </Button>
        )}
      />
      <BookDialog
        open={bookDialogOpen}
        onOpenChange={(nextOpen) => {
          setBookDialogOpen(nextOpen);
          if (!nextOpen) {
            setEditingBook(undefined);
            setBookDefaultEditionUid(undefined);
          }
        }}
        onSaved={() => undefined}
        book={editingBook}
        editions={editions}
        defaultEditionUid={bookDefaultEditionUid}
        onLoadData={handleLoadBook}
        onSubmit={handleBookSubmit}
        onDelete={handleBookDelete}
      />
      <AddExistingDocumentsDialog
        open={addDocsBook !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAddDocsBook(undefined);
        }}
        editionDocuments={selectedEditionDocs}
        existingDocUids={addDocsExistingUids}
        loading={addDocsBook !== undefined && (bookLoading || bookDetail?.uid !== addDocsBook.uid)}
        onSubmit={handleAddExistingDocuments}
      />
      <Dialog
        open={assignTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setAssignTarget(undefined);
            setAssignUserUid('');
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>담당 배정</DialogTitle>
            <DialogDescription>
              {assignTarget?.title ?? ''} 문서의 담당자를 선택하세요.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="document-assignee">담당자</Label>
            <Select
              value={assignUserUid === '' ? null : assignUserUid}
              onValueChange={(value) => {
                if (value !== null) setAssignUserUid(value);
              }}
            >
              <SelectTrigger id="document-assignee" className="w-full">
                <SelectValue placeholder="담당자를 선택하세요">
                  {users.find((user) => user.uid === assignUserUid)?.name ??
                    '담당자를 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {users.map((user) => (
                  <SelectItem key={user.uid} value={user.uid}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              type="button"
              disabled={assignUserUid === '' || assignSaving}
              onClick={() => void handleAssignSubmit()}
            >
              {assignSaving ? '저장 중...' : '배정'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={expectedPagesTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setExpectedPagesTarget(undefined);
            setExpectedPagesInput('');
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>예정 쪽수 수정</DialogTitle>
            <DialogDescription>
              {expectedPagesTarget?.title ?? ''} 문서의 예정 쪽수를 입력하세요. 비워
              두면 미정으로 저장됩니다.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="book-document-expected-pages">예정 쪽수</Label>
            <UnitInput
              id="book-document-expected-pages"
              min={1}
              step={1}
              placeholder="예정 쪽수 (미정)"
              value={expectedPagesInput === '' ? null : Number(expectedPagesInput)}
              onChange={(event) => setExpectedPagesInput(event.target.value)}
            />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button
              type="button"
              disabled={expectedPagesSaving}
              onClick={() => void handleExpectedPagesSubmit()}
            >
              {expectedPagesSaving ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReorderPreviewDialog
        open={reorderTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setReorderTarget(undefined);
        }}
        bookUid={reorderTarget?.bookUid ?? ''}
        documents={reorderTarget?.documents ?? []}
        orderedDocUids={reorderTarget?.orderedDocUids ?? []}
        onReordered={async () => {
          if (reorderTarget !== undefined) {
            await handleReorderApplied(reorderTarget.bookUid);
          }
        }}
      />
      <AlertDialog
        open={deleteEditionTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!deleting) {
            setDeleteEditionTarget(undefined);
            if (!nextOpen) setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>발행본 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteError !== null
                ? deleteError
                : `"${deleteEditionTarget?.name ?? ''}" 발행본을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmDeleteEdition();
              }}
            >
              {deleting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={deleteDocumentTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!deleting) {
            setDeleteDocumentTarget(undefined);
            if (!nextOpen) setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>문서 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteError !== null
                ? deleteError
                : `"${deleteDocumentTarget?.title ?? ''}" 문서를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmDeleteDocument();
              }}
            >
              {deleting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={deleteBookTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!deleting) {
            setDeleteBookTarget(undefined);
            if (!nextOpen) setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>북 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteError !== null
                ? deleteError
                : `"${deleteBookTarget?.name ?? ''}" 북을 삭제하시겠습니까? 북의 문서 목록 연결만 해제되며 문서 자체는 유지됩니다.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmDeleteBook();
              }}
            >
              {deleting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={removeBookDocTarget !== undefined}
        onOpenChange={(nextOpen) => {
          if (!deleting) {
            setRemoveBookDocTarget(undefined);
            if (!nextOpen) setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>북에서 문서 제거</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteError !== null
                ? deleteError
                : `"${removeBookDocTarget?.title ?? ''}" 문서를 북에서 제거하시겠습니까? 문서 자체는 발행본에 유지되고 북 연결만 해제됩니다.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>취소</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmRemoveBookDocument();
              }}
            >
              {deleting ? '제거 중...' : '제거'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

async function fetchEditions(titleUid: string): Promise<EditionListResponse | undefined> {
  return await fetchApi<EditionListResponse>(
    `/editions?titleUid=${encodeURIComponent(titleUid)}&page=1&limit=100`,
  );
}

async function fetchTitle(titleUid: string): Promise<TitleResponse | undefined> {
  return await fetchApi<TitleResponse>(`/titles/${encodeURIComponent(titleUid)}`);
}

async function fetchTemplates(titleUid: string): Promise<DocumentTemplateListResponse | undefined> {
  return await fetchApi<DocumentTemplateListResponse>(
    `/document-templates?titleUid=${encodeURIComponent(titleUid)}`,
  );
}

async function fetchOutputPresets(): Promise<OutputPresetListResponse | undefined> {
  return await fetchApi<OutputPresetListResponse>(
    '/resources/output-presets?sortBy=name&sortOrder=asc',
  );
}

async function fetchEdition(uid: string): Promise<EditionResponse | undefined> {
  return await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(uid)}`);
}

function patchEdition(uid: string, payload: UpdateEditionRequest): Promise<unknown> {
  return fetchApi(`/editions/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

function createEdition(titleUid: string, payload: CreateEditionRequest): Promise<unknown> {
  return fetchApi('/editions', {
    method: 'POST',
    body: JSON.stringify({ ...payload, titleUid }),
  });
}

function deleteEdition(uid: string): Promise<unknown> {
  return fetchApi(`/editions/${encodeURIComponent(uid)}`, { method: 'DELETE' });
}

function patchEditionStatus(uid: string, to: EditionStatus): Promise<unknown> {
  return fetchApi(`/editions/${encodeURIComponent(uid)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ to }),
  });
}

function requestEditionFork(uid: string, payload: ForkEditionRequest): Promise<unknown> {
  return fetchApi(`/editions/${encodeURIComponent(uid)}/fork`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

async function fetchDocument(uid: string): Promise<DocumentResponse | undefined> {
  return await fetchApi<DocumentResponse>(`/documents/${encodeURIComponent(uid)}`);
}

function patchDocument(uid: string, formData: DocumentFormData): Promise<unknown> {
  return fetchApi(`/documents/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify({ title: formData.title }),
  });
}

function createDocument(formData: DocumentFormData): Promise<unknown> {
  return fetchApi('/documents', {
    method: 'POST',
    body: JSON.stringify({
      editionUid: formData.editionUid,
      title: formData.title,
      ...(formData.documentTemplateUid !== '' && {
        documentTemplateUid: formData.documentTemplateUid,
      }),
    }),
  });
}

function deleteDocument(uid: string): Promise<unknown> {
  return fetchApi(`/documents/${encodeURIComponent(uid)}`, { method: 'DELETE' });
}

async function fetchDocuments(editionUid: string): Promise<DocumentListResponse | undefined> {
  return await fetchApi<DocumentListResponse>(
    `/documents?editionUid=${encodeURIComponent(editionUid)}&page=1&limit=100`,
  );
}

async function fetchBooks(editionUid: string): Promise<BookListResponse | undefined> {
  return await fetchApi<BookListResponse>(
    `/books?editionUid=${encodeURIComponent(editionUid)}`,
  );
}

async function fetchBookDetail(uid: string): Promise<BookDetailResponse | undefined> {
  return await fetchApi<BookDetailResponse>(`/books/${encodeURIComponent(uid)}`);
}

/**
 * Loads a book composition template for source-slot display or reorder computation.
 *
 * @param uid - Book composition template UID.
 * @returns The composition response, or `undefined` when no body is returned.
 * @throws Propagates API errors from `fetchApi`.
 *
 * @example
 * ```ts
 * const composition = await fetchBookComposition(uid);
 * ```
 */
async function fetchBookComposition(
  uid: string,
): Promise<BookCompositionResponse | undefined> {
  return await fetchApi<BookCompositionResponse>(
    `/book-compositions/${encodeURIComponent(uid)}`,
  );
}

function createBook(payload: CreateBookRequest): Promise<unknown> {
  return fetchApi('/books', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

function patchBook(uid: string, payload: UpdateBookRequest): Promise<unknown> {
  return fetchApi(`/books/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

function deleteBook(uid: string): Promise<unknown> {
  return fetchApi(`/books/${encodeURIComponent(uid)}`, { method: 'DELETE' });
}

function addBookDocument(bookUid: string, documentUid: string): Promise<unknown> {
  return fetchApi(`/books/${encodeURIComponent(bookUid)}/documents`, {
    method: 'POST',
    body: JSON.stringify({ documentUid }),
  });
}

function deleteBookDocument(bookUid: string, documentUid: string): Promise<unknown> {
  return fetchApi(
    `/books/${encodeURIComponent(bookUid)}/documents/${encodeURIComponent(documentUid)}`,
    { method: 'DELETE' },
  );
}

/**
 * Updates or clears a document's assigned user.
 *
 * @param uid - Document UID.
 * @param assignedUserUid - Assignee user UID, or `null` to clear.
 * @returns The API response promise.
 * @throws Propagates API errors from `fetchApi`.
 *
 * @example
 * ```ts
 * await patchDocumentAssignment(documentUid, null);
 * ```
 */
function patchDocumentAssignment(
  uid: string,
  assignedUserUid: string | null,
): Promise<unknown> {
  return fetchApi(`/documents/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify({ assignedUserUid }),
  });
}

/**
 * Updates or clears the expected page count snapshot of a book document entry.
 *
 * @param bookUid - Book UID.
 * @param documentUid - Document UID linked to the book.
 * @param expectedPages - Expected page count, or `null` to clear.
 * @returns The API response promise.
 * @throws Propagates API errors from `fetchApi`.
 *
 * @example
 * ```ts
 * await patchBookDocumentExpectedPages(bookUid, documentUid, 24);
 * ```
 */
function patchBookDocumentExpectedPages(
  bookUid: string,
  documentUid: string,
  expectedPages: number | null,
): Promise<unknown> {
  return fetchApi(
    `/books/${encodeURIComponent(bookUid)}/documents/${encodeURIComponent(documentUid)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ expectedPages }),
    },
  );
}
