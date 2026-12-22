import * as React from 'react';
import { fetchApi, getErrorMessage } from '@publix/core';
import type {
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
  cn,
  toast,
} from '@publix/ui';
import { Plus, Search, Trash2 } from 'lucide-react';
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
  const [deleteDocumentTarget, setDeleteDocumentTarget] = React.useState<DocumentResponse | undefined>(undefined);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateData, setTemplateData] = React.useState<Record<string, unknown> | null>(null);
  const [templateInitialName, setTemplateInitialName] = React.useState('');
  const [templateLoading, setTemplateLoading] = React.useState(false);
  const templateSeqRef = React.useRef(0);
  const refreshSeqRef = React.useRef(0);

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
                      <Button
                        className="ml-auto"
                        size="sm"
                        onClick={() => {
                          setEditingDocument(undefined);
                          setDocumentEditionUid(selectedEdition.uid);
                          setDocumentDialogOpen(true);
                        }}
                      >
                        문서 추가
                      </Button>
                    </div>
                  </div>
                  <ContextMenu>
                    <ContextMenuTrigger className="block min-h-0 flex-1 overflow-auto">
                    {selectedEditionDocs.length === 0 ? (
                      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                        문서가 없습니다.
                      </div>
                    ) : (
                      <ul className="h-full divide-y">
                        {selectedEditionDocs.map((doc) => (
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
                            </button>
                          </li>
                        ))}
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
            <Button
              disabled={selectedDocument === null || loading}
              onClick={() => {
                if (selectedDocument === null) return;
                handleOpenEditor(selectedDocument.uid);
              }}
            >
              편집기 열기
            </Button>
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
