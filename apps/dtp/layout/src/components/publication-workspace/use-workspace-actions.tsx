import * as React from 'react';
import { getErrorMessage } from '@publix/core';
import type {
  DocumentResponse,
  DocumentTemplateResponse,
  EditionResponse,
  OutputPresetResponse,
  TitleResponse,
  UserOptionResponse,
  WorkspaceBookResponse,
  WorkspaceDocumentResponse,
  WorkspaceEditionResponse,
  WorkspaceTitleNode,
} from '@publix/dtp-dto';
import { Button, Input, Label, toast } from '@publix/ui';
import { AddExistingDocumentsDialog, BookDialog } from '@/components/book';
import { ReorderPreviewDialog, computeTemplateReorder } from '@/components/book-composition';
import { DocumentDialog } from '@/components/document';
import { EditionDialog, EditionStatusDialog, ForkDialog } from '@/components/edition';
import { InitializeWizardDialog } from '@/components/initialize';
import { SaveAsTemplateDialog } from '@/components/template';
import { TitleDialog } from '@/components/title';
import { collectEditionBookSyncDrift, loadSourceDocumentTemplateData } from '@/lib/book';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { ConfirmDialog, type ConfirmRequest } from './confirm-dialog';
import { AssignDialog, ExpectedPagesDialog } from './field-dialogs';
import { workspaceApi } from './workspace-api';
import type { WorkspaceView } from './workspace-model';

type ActiveDialog =
  | { kind: 'wizard' }
  | { kind: 'title'; title: TitleResponse | undefined }
  | { kind: 'edition'; titleUid: string; edition: EditionResponse | undefined }
  | { kind: 'edition-status'; edition: EditionResponse }
  | { kind: 'edition-fork'; edition: EditionResponse }
  | { kind: 'document'; document: DocumentResponse | undefined }
  | { kind: 'assign'; document: WorkspaceDocumentResponse }
  | { kind: 'template'; titleUid: string; name: string; data: Record<string, unknown> }
  | { kind: 'book'; book: WorkspaceBookResponse | undefined }
  | { kind: 'book-documents'; bookUid: string }
  | { kind: 'book-reorder'; bookUid: string; orderedDocUids: string[] }
  | {
      kind: 'expected-pages';
      bookUid: string;
      document: WorkspaceDocumentResponse;
      expectedPages: number | null;
    };

type UseWorkspaceActionsOptions = {
  open: boolean;
  titles: readonly WorkspaceTitleNode[];
  /** Edition currently shown; document and book dialogs act on it. */
  current: WorkspaceEditionResponse | null;
  refresh: () => Promise<void>;
  setView: (view: WorkspaceView | null) => void;
  onOpenDocument: (documentUid: string) => void;
  onOpenTemplate: (template: DocumentTemplateResponse) => void;
};

export type WorkspaceActions = {
  /** Whether the caller may list users, i.e. pick an assignee. */
  canPickAssignee: boolean;
  openDocument: (documentUid: string) => void;
  startWizard: () => void;
  editTitle: (title?: TitleResponse) => void;
  deleteTitle: (title: TitleResponse) => void;
  editEdition: (titleUid: string, edition?: EditionResponse) => void;
  changeEditionStatus: (edition: EditionResponse) => void;
  forkEdition: (edition: EditionResponse) => void;
  deleteEdition: (edition: EditionResponse) => void;
  editDocument: (document?: DocumentResponse) => void;
  assignDocument: (document: WorkspaceDocumentResponse) => void;
  unassignDocument: (document: WorkspaceDocumentResponse) => void;
  forceUnlock: (document: WorkspaceDocumentResponse) => void;
  saveAsTemplate: (document: WorkspaceDocumentResponse) => void;
  deleteDocument: (document: WorkspaceDocumentResponse) => void;
  editBook: (book?: WorkspaceBookResponse) => void;
  deleteBook: (book: WorkspaceBookResponse) => void;
  pickBookDocuments: (book: WorkspaceBookResponse) => void;
  addToBook: (book: WorkspaceBookResponse, document: WorkspaceDocumentResponse) => void;
  removeFromBook: (book: WorkspaceBookResponse, document: WorkspaceDocumentResponse) => void;
  reorderBook: (book: WorkspaceBookResponse, orderedDocUids: string[]) => void;
  previewTemplateOrder: (book: WorkspaceBookResponse) => void;
  editExpectedPages: (
    book: WorkspaceBookResponse,
    document: WorkspaceDocumentResponse,
    expectedPages: number | null,
  ) => void;
};

const notifySuccess = (description: string): void => {
  toast.add({ type: 'success', description });
};

const notifyError = (err: unknown, fallback: string): void => {
  toast.add({ type: 'error', description: getErrorMessage(err, fallback) });
};

/** Rethrows API failures as the inline message shown by the form dialogs. */
const withSubmitError = async (task: () => Promise<unknown>, message: string): Promise<void> => {
  try {
    await task();
  } catch (err) {
    throw new Error(resolveSubmitError(err, message));
  }
};

/**
 * Owns every mutation of the publication workspace together with its dialogs.
 *
 * Only one form dialog and one confirmation can be active at a time. Each
 * successful mutation refreshes the tree and the current view.
 *
 * @param options - Current workspace data, refresh/view callbacks and editor navigation.
 * @returns Action callbacks and the dialog elements to render.
 */
export const useWorkspaceActions = ({
  open,
  titles,
  current,
  refresh,
  setView,
  onOpenDocument,
  onOpenTemplate,
}: UseWorkspaceActionsOptions): { actions: WorkspaceActions; dialogs: React.ReactElement } => {
  const [dialog, setDialog] = React.useState<ActiveDialog | null>(null);
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);
  const [unlockTarget, setUnlockTarget] = React.useState<WorkspaceDocumentResponse | null>(null);
  const [unlockReason, setUnlockReason] = React.useState('');
  const [users, setUsers] = React.useState<UserOptionResponse[]>([]);
  const [outputPresets, setOutputPresets] = React.useState<OutputPresetResponse[]>([]);
  const [templates, setTemplates] = React.useState<DocumentTemplateResponse[]>([]);

  const closeDialog = React.useCallback((): void => setDialog(null), []);
  const closeConfirm = React.useCallback((): void => {
    setConfirm(null);
    setUnlockTarget(null);
  }, []);

  React.useEffect(() => {
    if (!open) {
      setDialog(null);
      setConfirm(null);
      setUnlockTarget(null);
      return;
    }
    let cancelled = false;
    // The user list is PLANNER-only and presets are optional: failures just hide the related choices.
    void workspaceApi.listUsers().then(
      (result) => !cancelled && setUsers(result.items),
      () => !cancelled && setUsers([]),
    );
    void workspaceApi.listOutputPresets().then(
      (result) => !cancelled && setOutputPresets(result.items),
      () => !cancelled && setOutputPresets([]),
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  const templateTitleUid =
    dialog?.kind === 'document' && dialog.document === undefined
      ? current?.edition.titleUid
      : undefined;
  React.useEffect(() => {
    if (templateTitleUid === undefined) return;
    let cancelled = false;
    void workspaceApi.listTemplates(templateTitleUid).then(
      (result) => !cancelled && setTemplates(result.items),
      (err: unknown) => {
        if (!cancelled) notifyError(err, '문서 템플릿 목록을 불러올 수 없습니다.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [templateTitleUid]);

  /** Runs a one-click mutation and reports its outcome as a toast. */
  const run = async (
    task: () => Promise<unknown>,
    success: string,
    failure: string,
  ): Promise<void> => {
    try {
      await task();
      notifySuccess(success);
    } catch (err) {
      notifyError(err, failure);
    }
    await refresh();
  };

  const confirmThenRefresh = (
    request: Omit<ConfirmRequest, 'onConfirm'>,
    task: () => Promise<unknown>,
  ): void => {
    setConfirm({
      ...request,
      onConfirm: async () => {
        await task();
        await refresh();
      },
    });
  };

  const saveAsTemplate = async (document: WorkspaceDocumentResponse): Promise<void> => {
    if (current === null) return;
    try {
      const source = await loadSourceDocumentTemplateData(document.uid);
      if (source === null) throw new Error('문서 내용을 불러올 수 없습니다.');
      setDialog({
        kind: 'template',
        titleUid: current.edition.titleUid,
        name: source.title,
        data: source.data,
      });
    } catch (err) {
      notifyError(err, '문서 내용을 불러올 수 없습니다.');
    }
  };

  const previewTemplateOrder = async (book: WorkspaceBookResponse): Promise<void> => {
    if (book.sourceCompositionUid === null) return;
    try {
      const composition = await workspaceApi.getComposition(book.sourceCompositionUid);
      const result = computeTemplateReorder(book.entries, composition.items);
      if (result.unchanged) {
        toast.add({ type: 'info', description: '이미 북 구성 순서와 같습니다.' });
        return;
      }
      setDialog({
        kind: 'book-reorder',
        bookUid: book.uid,
        orderedDocUids: result.orderedDocUids,
      });
    } catch (err) {
      notifyError(err, '북 구성 순서를 계산할 수 없습니다.');
    }
  };

  const addDocumentsToBook = async (bookUid: string, documentUids: string[]): Promise<void> => {
    let addedCount = 0;
    const failures: string[] = [];
    // Sequential on purpose: each call appends, so the selection order becomes the book order.
    for (const documentUid of documentUids) {
      try {
        await workspaceApi.addBookDocument(bookUid, documentUid);
        addedCount += 1;
      } catch (err) {
        failures.push(getErrorMessage(err, '문서를 추가할 수 없습니다.'));
      }
    }
    if (failures.length === 0) {
      notifySuccess(`${addedCount}건 추가했습니다.`);
    } else {
      toast.add({
        type: 'error',
        description: `${addedCount}건 추가 · ${failures.length}건 실패: ${failures[0] ?? ''}`,
      });
    }
    await refresh();
  };

  const actions: WorkspaceActions = {
    canPickAssignee: users.length > 0,
    openDocument: onOpenDocument,
    startWizard: () => setDialog({ kind: 'wizard' }),
    editTitle: (title) => setDialog({ kind: 'title', title }),
    deleteTitle: (title) =>
      confirmThenRefresh(
        {
          title: '출판물 삭제',
          description: `"${title.name}" 출판물을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`,
          confirmLabel: '삭제',
        },
        () => workspaceApi.deleteTitle(title.uid),
      ),
    editEdition: (titleUid, edition) => setDialog({ kind: 'edition', titleUid, edition }),
    changeEditionStatus: (edition) => setDialog({ kind: 'edition-status', edition }),
    forkEdition: (edition) => setDialog({ kind: 'edition-fork', edition }),
    deleteEdition: (edition) =>
      confirmThenRefresh(
        {
          title: '발행본 삭제',
          description: `"${edition.name}" 발행본을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`,
          confirmLabel: '삭제',
        },
        () => workspaceApi.deleteEdition(edition.uid),
      ),
    editDocument: (document) => setDialog({ kind: 'document', document }),
    assignDocument: (document) => setDialog({ kind: 'assign', document }),
    unassignDocument: (document) =>
      void run(
        () => workspaceApi.assignDocument(document.uid, null),
        '담당 배정을 해제했습니다.',
        '담당 해제에 실패했습니다.',
      ),
    forceUnlock: (document) => {
      setUnlockReason('');
      setUnlockTarget(document);
    },
    saveAsTemplate: (document) => void saveAsTemplate(document),
    deleteDocument: (document) =>
      confirmThenRefresh(
        {
          title: '문서 삭제',
          description: `"${document.title}" 문서를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`,
          confirmLabel: '삭제',
        },
        () => workspaceApi.deleteDocument(document.uid),
      ),
    editBook: (book) => setDialog({ kind: 'book', book }),
    deleteBook: (book) =>
      confirmThenRefresh(
        {
          title: '북 삭제',
          description: `"${book.name}" 북을 삭제하시겠습니까? 북의 문서 목록 연결만 해제되며 문서 자체는 유지됩니다.`,
          confirmLabel: '삭제',
        },
        () => workspaceApi.deleteBook(book.uid),
      ),
    pickBookDocuments: (book) => setDialog({ kind: 'book-documents', bookUid: book.uid }),
    addToBook: (book, document) =>
      void run(
        () => workspaceApi.addBookDocument(book.uid, document.uid),
        `"${book.name}" 북에 추가했습니다.`,
        '북에 문서를 추가하지 못했습니다.',
      ),
    removeFromBook: (book, document) =>
      confirmThenRefresh(
        {
          title: '북에서 문서 제거',
          description: `"${document.title}" 문서를 "${book.name}" 북에서 제거하시겠습니까? 문서 자체는 발행본에 유지되고 북 연결만 해제됩니다.`,
          confirmLabel: '제거',
        },
        () => workspaceApi.removeBookDocument(book.uid, document.uid),
      ),
    reorderBook: (book, orderedDocUids) =>
      void run(
        () => workspaceApi.reorderBook(book.uid, orderedDocUids),
        '북 순서를 변경했습니다.',
        '북 순서를 변경하지 못했습니다.',
      ),
    previewTemplateOrder: (book) => void previewTemplateOrder(book),
    editExpectedPages: (book, document, expectedPages) =>
      setDialog({ kind: 'expected-pages', bookUid: book.uid, document, expectedPages }),
  };

  const unlockReasonRef = React.useRef(unlockReason);
  unlockReasonRef.current = unlockReason;

  const unlockRequest = React.useMemo<ConfirmRequest | null>(
    () =>
      unlockTarget === null
        ? null
        : {
            title: '편집 잠금 강제 해제',
            description: `${unlockTarget.lockUserName ?? '다른 사용자'} 님이 "${unlockTarget.title}" 문서를 편집하고 있습니다. 해제하면 저장하지 않은 변경 내용이 사라질 수 있습니다.`,
            confirmLabel: '강제 해제',
            onConfirm: async () => {
              await workspaceApi.forceUnlockDocument(unlockTarget.uid, unlockReasonRef.current.trim());
              notifySuccess('편집 잠금을 해제했습니다.');
              await refresh();
            },
          },
    [refresh, unlockTarget],
  );

  const currentEditions = current !== null ? [current.edition] : [];
  const reorderBook =
    dialog?.kind === 'book-reorder'
      ? current?.books.find((book) => book.uid === dialog.bookUid)
      : undefined;
  const documentsBook =
    dialog?.kind === 'book-documents'
      ? current?.books.find((book) => book.uid === dialog.bookUid)
      : undefined;
  const titleOf = (uid: string | undefined): WorkspaceTitleNode | undefined =>
    titles.find((title) => title.uid === uid);
  const editionTitle = dialog?.kind === 'edition' ? titleOf(dialog.titleUid) : undefined;
  const handleDialogOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) closeDialog();
  };

  const dialogs = (
    <>
      <InitializeWizardDialog
        open={dialog?.kind === 'wizard'}
        onOpenChange={handleDialogOpenChange}
      />
      <TitleDialog
        open={dialog?.kind === 'title'}
        onOpenChange={handleDialogOpenChange}
        onSaved={() => void refresh()}
        title={dialog?.kind === 'title' ? dialog.title : undefined}
        onLoadData={workspaceApi.getTitle}
        onSubmit={(form, isEdit, titleUid) =>
          withSubmitError(
            () => workspaceApi.saveTitle(form, isEdit ? titleUid : undefined),
            `출판물 ${isEdit ? '수정' : '생성'}에 실패했습니다.`,
          )
        }
        onDelete={async (titleUid) => {
          await workspaceApi.deleteTitle(titleUid);
        }}
      />
      <EditionDialog
        open={dialog?.kind === 'edition'}
        onOpenChange={handleDialogOpenChange}
        onSaved={() => undefined}
        edition={dialog?.kind === 'edition' ? dialog.edition : undefined}
        titles={editionTitle !== undefined ? [editionTitle] : []}
        outputPresets={outputPresets}
        fixedTitleUid={dialog?.kind === 'edition' ? dialog.titleUid : undefined}
        onLoadData={workspaceApi.getEdition}
        onSubmit={async (payload, isEdit, editionUid) => {
          if (dialog?.kind !== 'edition') return;
          const { titleUid } = dialog;
          await withSubmitError(async () => {
            if (isEdit && editionUid !== undefined) {
              await workspaceApi.updateEdition(editionUid, payload.update);
              await refresh();
              return;
            }
            const created = await workspaceApi.createEdition(titleUid, payload.create);
            await refresh();
            if (created !== undefined) setView({ kind: 'edition', editionUid: created.uid });
          }, `발행본 ${isEdit ? '수정' : '생성'}에 실패했습니다.`);
        }}
        onDelete={async (editionUid) => {
          await workspaceApi.deleteEdition(editionUid);
          await refresh();
        }}
      />
      <EditionStatusDialog
        open={dialog?.kind === 'edition-status'}
        onOpenChange={handleDialogOpenChange}
        edition={dialog?.kind === 'edition-status' ? dialog.edition : undefined}
        onSubmit={async (edition, to) => {
          await workspaceApi.changeEditionStatus(edition.uid, to);
          await refresh();
        }}
        checkSyncDrift={(edition) => collectEditionBookSyncDrift(edition.uid)}
      />
      <ForkDialog
        open={dialog?.kind === 'edition-fork'}
        onOpenChange={handleDialogOpenChange}
        edition={dialog?.kind === 'edition-fork' ? dialog.edition : undefined}
        publicationType={
          titleOf(dialog?.kind === 'edition-fork' ? dialog.edition.titleUid : undefined)
            ?.publicationType ?? 'BOOK'
        }
        onSubmit={async (edition, payload) => {
          const created = await workspaceApi.forkEdition(edition.uid, payload);
          await refresh();
          if (created !== undefined) setView({ kind: 'edition', editionUid: created.uid });
        }}
      />
      <DocumentDialog
        open={dialog?.kind === 'document'}
        onOpenChange={handleDialogOpenChange}
        onSaved={() => void refresh()}
        document={dialog?.kind === 'document' ? dialog.document : undefined}
        editions={currentEditions}
        defaultEditionUid={current?.edition.uid ?? ''}
        templates={templates}
        onLoadData={workspaceApi.getDocument}
        onSubmit={(form, isEdit, documentUid) =>
          withSubmitError(
            () =>
              isEdit && documentUid !== undefined
                ? workspaceApi.renameDocument(documentUid, form.title)
                : workspaceApi.createDocument(form),
            `문서 ${isEdit ? '수정' : '생성'}에 실패했습니다.`,
          )
        }
        onDelete={async (documentUid) => {
          await workspaceApi.deleteDocument(documentUid);
        }}
      />
      {dialog?.kind === 'assign' && (
        <AssignDialog
          documentTitle={dialog.document.title}
          currentUserUid={dialog.document.assignedUserUid}
          users={users}
          onClose={closeDialog}
          onSubmit={async (userUid) => {
            await workspaceApi.assignDocument(dialog.document.uid, userUid);
            notifySuccess('담당을 배정했습니다.');
            await refresh();
          }}
        />
      )}
      {dialog?.kind === 'expected-pages' && (
        <ExpectedPagesDialog
          documentTitle={dialog.document.title}
          currentExpectedPages={dialog.expectedPages}
          onClose={closeDialog}
          onSubmit={async (expectedPages) => {
            await workspaceApi.setExpectedPages(dialog.bookUid, dialog.document.uid, expectedPages);
            notifySuccess('예정 쪽수를 저장했습니다.');
            await refresh();
          }}
        />
      )}
      {dialog?.kind === 'template' && (
        <SaveAsTemplateDialog
          open
          onOpenChange={handleDialogOpenChange}
          data={dialog.data}
          titleUid={dialog.titleUid}
          defaultScope="title"
          initialName={dialog.name}
          createdActions={(created) => (
            <Button size="sm" variant="outline" onClick={() => onOpenTemplate(created)}>
              작성 화면에서 열기
            </Button>
          )}
        />
      )}
      <BookDialog
        open={dialog?.kind === 'book'}
        onOpenChange={handleDialogOpenChange}
        onSaved={() => void refresh()}
        book={dialog?.kind === 'book' ? dialog.book : undefined}
        editions={currentEditions}
        defaultEditionUid={current?.edition.uid}
        onLoadData={workspaceApi.getBook}
        onSubmit={(form, isEdit, bookUid, version) =>
          withSubmitError(async () => {
            const name = form.name.trim();
            const description = form.description.trim();
            if (isEdit && bookUid !== undefined) {
              if (version === null) {
                throw new Error('북 버전 정보를 불러오지 못해 수정할 수 없습니다.');
              }
              await workspaceApi.updateBook(bookUid, {
                name,
                description: description === '' ? null : description,
                version,
              });
              notifySuccess('북을 수정했습니다.');
              return;
            }
            await workspaceApi.createBook({
              editionUid: form.editionUid,
              name,
              ...(description !== '' && { description }),
            });
            notifySuccess('북을 추가했습니다.');
          }, `북 ${isEdit ? '수정' : '생성'}에 실패했습니다.`)
        }
        onDelete={async (bookUid) => {
          await workspaceApi.deleteBook(bookUid);
        }}
      />
      <AddExistingDocumentsDialog
        open={documentsBook !== undefined}
        onOpenChange={handleDialogOpenChange}
        editionDocuments={current?.documents ?? []}
        existingDocUids={new Set(documentsBook?.entries.map((entry) => entry.documentUid))}
        onSubmit={async (documentUids) => {
          if (documentsBook !== undefined) await addDocumentsToBook(documentsBook.uid, documentUids);
        }}
      />
      <ReorderPreviewDialog
        open={reorderBook !== undefined}
        onOpenChange={handleDialogOpenChange}
        bookUid={reorderBook?.uid ?? ''}
        documents={(reorderBook?.entries ?? []).map((entry) => ({
          documentUid: entry.documentUid,
          title: current?.documents.find((doc) => doc.uid === entry.documentUid)?.title ?? '',
        }))}
        orderedDocUids={dialog?.kind === 'book-reorder' ? dialog.orderedDocUids : []}
        onReordered={refresh}
      />
      <ConfirmDialog request={unlockRequest ?? confirm} onClose={closeConfirm}>
        {unlockTarget !== null && (
          <div className="grid gap-2">
            <Label htmlFor="force-unlock-reason">해제 사유 (선택)</Label>
            <Input
              id="force-unlock-reason"
              value={unlockReason}
              onChange={(event) => setUnlockReason(event.target.value)}
              placeholder="감사 로그에 기록됩니다"
            />
          </div>
        )}
      </ConfirmDialog>
    </>
  );

  return { actions, dialogs };
};
