import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { BookmarkPlus, Save, X } from 'lucide-react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import {
  Button,
  SidebarProvider,
  TooltipProvider,
  toast,
  useUnsavedChangesGuard,
  type NavGroup,
} from '@publix/ui';
import {
  LayoutEditor,
  DTP_PROFILE,
  UnitProvider,
  shouldConnectLayoutSession,
  type BookHostAdapter,
  type LayoutEditorHandle,
  type LayoutEditorRole,
} from '@publix/layout-editor';
import { MCP_LIMIT_DISABLED } from '@publix/dto';
import type {
  BookListResponse,
  DocumentContentResponse,
  DocumentResponse,
  EditionResponse,
  TitleResponse,
} from '@publix/dtp-dto';
import type { DocumentData } from 'layout-element/react';
import { useDocumentPicker } from '@/components/book';
import { formatEditionStatus } from '@/components/edition';
import { AppShell } from '@/components/layout';
import { SaveAsTemplateDialog } from '@/components/template';
import { EditorContextProvider } from '@/components/panels';
import {
  buildDefaultSidebarTab,
  buildEditorPanels,
} from '@/components/panels/panel-registrations';
import { releaseAssetImageCache } from '@/lib/asset-image-loader';
import { createApiBookAdapter, loadSourceDocumentTemplateData } from '@/lib/book';
import { resolvePlaceGunItem } from '@/lib/place-gun-resolver';
import {
  buildDocumentLockPath,
  createDocumentLockApi,
  createDocumentLockController,
  getEditorSessionId,
  releaseEditorLockOnUnload,
  type DocumentLockController,
  type DocumentLockState,
} from '@/lib/document-lock';
import {
  hasLayoutFonts,
  LAYOUT_FONTS_REQUIRED_MESSAGE,
  setLayoutResourceTitleUid,
} from '@/lib/layout-loader';
import { useAuth } from '@/stores/auth-store';

const EditorPage = (): React.ReactElement => {
  const { documentUid } = Route.useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const editorRef = React.useRef<LayoutEditorHandle | null>(null);
  const mountedRef = React.useRef(true);
  const lockControllerRef = React.useRef<DocumentLockController | null>(null);
  const documentVersionsRef = React.useRef<Map<string, number>>(new Map());
  const [documentData, setDocumentData] = React.useState<DocumentData | null>(null);
  const [version, setVersion] = React.useState(0);
  const [isDirty, setIsDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [bookAdapter, setBookAdapter] = React.useState<BookHostAdapter | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [edition, setEdition] = React.useState<EditionResponse | null>(null);
  const [documentTitle, setDocumentTitle] = React.useState<string>('');
  const [titleName, setTitleName] = React.useState<string>('');
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateData, setTemplateData] = React.useState<Record<string, unknown> | null>(null);
  const [templateInitialName, setTemplateInitialName] = React.useState('');
  const [preferredTemplateUid, setPreferredTemplateUid] = React.useState<string | null>(null);
  const newDocumentTemplatesRef = React.useRef(new Map<string, string>());
  const documentUidRef = React.useRef(documentUid);
  documentUidRef.current = documentUid;
  const documentTitleRef = React.useRef(documentTitle);
  documentTitleRef.current = documentTitle;
  const [lockState, setLockState] = React.useState<DocumentLockState>({
    status: 'idle',
    lockExpiresAt: null,
  });
  const previousLockStatusRef = React.useRef<DocumentLockState['status']>('idle');

  const registerNewDocument = React.useCallback(
    (entry: { id: string; title: string; templateUid: string }): void => {
      newDocumentTemplatesRef.current.set(entry.id, entry.templateUid);
    },
    [],
  );

  const handleSaveDocumentAsTemplate = React.useCallback(
    async (sourceDocumentId: string): Promise<void> => {
      if (sourceDocumentId === documentUidRef.current) {
        const data = editorRef.current?.getPageData();
        if (data === null || data === undefined) {
          toast.add({ type: 'error', description: '문서 데이터를 불러올 수 없습니다.' });
          return;
        }
        setTemplateData(data as unknown as Record<string, unknown>);
        setTemplateInitialName(documentTitleRef.current);
        setTemplateOpen(true);
        return;
      }
      try {
        const source = await loadSourceDocumentTemplateData(sourceDocumentId);
        if (source === null) {
          toast.add({ type: 'error', description: '문서 내용을 불러올 수 없습니다.' });
          return;
        }
        setTemplateData(source.data);
        setTemplateInitialName(source.title);
        setTemplateOpen(true);
      } catch (err) {
        toast.add({
          type: 'error',
          description: getErrorMessage(err, '문서 내용을 불러올 수 없습니다.'),
        });
      }
    },
    [],
  );

  const { pickDocumentsToAdd, pickerElement } = useDocumentPicker({
    editionUid: edition?.uid ?? '',
    titleUid: edition?.titleUid ?? '',
    preferredTemplateUid,
    registerNewDocument,
  });

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setLayoutResourceTitleUid(null);
      releaseAssetImageCache();
    };
  }, []);

  React.useEffect(() => {
    const previousStatus = previousLockStatusRef.current;
    previousLockStatusRef.current = lockState.status;
    if (previousStatus === lockState.status) return;
    if (lockState.status === 'locked-by-other') {
      toast.add({
        type: 'warning',
        description: '다른 사용자 또는 다른 탭에서 편집 중인 문서입니다. 읽기 전용으로 표시됩니다.',
      });
    } else if (lockState.status === 'immutable') {
      toast.add({
        type: 'info',
        description: '발행 완료 또는 보관된 발행본의 문서입니다. 읽기 전용으로 표시됩니다.',
      });
    } else if (lockState.status === 'forbidden') {
      toast.add({
        type: 'info',
        description: '편집 권한이 없어 읽기 전용으로 표시됩니다.',
      });
    } else if (lockState.status === 'error') {
      toast.add({
        type: 'error',
        description: '편집 잠금 상태를 유지할 수 없습니다. 저장 전 네트워크 상태를 확인하세요.',
        actionProps: {
          children: '잠금 다시 시도',
          onClick: () => {
            void lockControllerRef.current?.acquire();
          },
        },
      });
    }
  }, [lockState.status]);

  React.useEffect(() => {
    const controller = createDocumentLockController(documentUid, createDocumentLockApi(), {
      onStateChange: (next) => {
        if (mountedRef.current) setLockState(next);
      },
    });
    lockControllerRef.current = controller;
    void controller.acquire();

    const releaseOnUnload = (): void => {
      if (controller.getState().status !== 'locked') return;
      releaseEditorLockOnUnload(buildDocumentLockPath(documentUid));
    };

    window.addEventListener('pagehide', releaseOnUnload);
    return () => {
      window.removeEventListener('pagehide', releaseOnUnload);
      lockControllerRef.current = null;
      void controller.release();
    };
  }, [documentUid]);

  const loadDocument = React.useCallback(
    async (cancelled: () => boolean): Promise<boolean> => {
      try {
        const encodedDocUid = encodeURIComponent(documentUid);
        const [meta, content] = await Promise.all([
          fetchApi<DocumentResponse>(`/documents/${encodedDocUid}`),
          fetchApi<DocumentContentResponse>(`/documents/${encodedDocUid}/content`),
        ]);
        if (cancelled()) return false;
        if (meta === undefined || content === undefined) {
          toast.add({ type: 'error', description: '문서를 찾을 수 없습니다.' });
          return false;
        }
        const edition = await fetchApi<EditionResponse>(
          `/editions/${encodeURIComponent(meta.editionUid)}`,
        );
        if (cancelled()) return false;
        if (edition === undefined) {
          toast.add({ type: 'error', description: '발행본 정보를 찾을 수 없습니다.' });
          return false;
        }
        setLayoutResourceTitleUid(edition.titleUid);
        if (!(await hasLayoutFonts())) {
          if (cancelled()) return false;
          toast.add({ type: 'error', description: LAYOUT_FONTS_REQUIRED_MESSAGE });
          void navigate({ to: '/' });
          return false;
        }
        setEdition(edition);
        setDocumentTitle(meta.title);
        let title: TitleResponse | undefined;
        try {
          title = await fetchApi<TitleResponse>(
            `/titles/${encodeURIComponent(edition.titleUid)}`,
          );
        } catch {
          title = undefined;
        }
        if (cancelled()) return false;
        if (title !== undefined) setTitleName(title.name);
        documentVersionsRef.current.set(documentUid, content.version);
        setVersion(content.version);
        setDocumentData(content.data as DocumentData);
        setIsDirty(false);
        try {
          const books = await fetchApi<BookListResponse>(
            `/books?editionUid=${encodeURIComponent(meta.editionUid)}&documentUid=${encodeURIComponent(documentUid)}`,
          );
          const summary = books?.items?.[0];
          if (summary !== undefined && !cancelled()) {
            const adapter = await createApiBookAdapter({
              bookUid: summary.uid,
              activeDocumentId: documentUid,
              edition,
              documentVersions: documentVersionsRef.current,
              onDocumentVersionChange: (changedDocUid, nextVersion) => {
                if (mountedRef.current && changedDocUid === documentUid) {
                  setVersion(nextVersion);
                }
              },
              onOpenDocument: async (id) => {
                await navigate({ to: '/editor/$documentUid', params: { documentUid: id } });
              },
              pickDocumentsToAdd,
              saveDocumentAsTemplate: handleSaveDocumentAsTemplate,
              resolveNewDocumentTemplateUid: (entry) =>
                newDocumentTemplatesRef.current.get(entry.id),
            });
            if (!cancelled() && adapter.book?.documents.some((doc) => doc.id === documentUid)) {
              setBookAdapter(adapter);
            }
          }
        } catch (bookErr) {
          if (!(bookErr instanceof ApiError && bookErr.status === 404) && !cancelled()) {
            toast.add({
              type: 'error',
              description: getErrorMessage(bookErr, '북 정보를 불러올 수 없습니다.'),
            });
          }
        }
        return true;
      } catch (err) {
        if (!cancelled()) {
          toast.add({ type: 'error', description: getErrorMessage(err) });
        }
        return false;
      } finally {
        if (!cancelled()) setLoading(false);
      }
    },
    [documentUid, navigate, pickDocumentsToAdd, handleSaveDocumentAsTemplate],
  );

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDocumentData(null);
    setVersion(0);
    setIsDirty(false);
    setBookAdapter(null);
    setEdition(null);
    setDocumentTitle('');
    setTitleName('');
    setPreferredTemplateUid(null);
    setLayoutResourceTitleUid(null);
    void loadDocument(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadDocument]);

  const handleReload = React.useCallback(async (): Promise<void> => {
    setLoading(true);
    await loadDocument(() => !mountedRef.current);
  }, [loadDocument]);

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    const data = editorRef.current?.getPageData();
    if (data === undefined) return;
    const baseVersion = documentVersionsRef.current.get(documentUid) ?? version;
    setSaving(true);
    try {
      const response = await fetchApi<{ version: number }>(
        `/documents/${encodeURIComponent(documentUid)}/content`,
        {
          method: 'PUT',
          body: JSON.stringify({ data, baseVersion, sessionId: getEditorSessionId() }),
        },
      );
      if (response !== undefined) {
        documentVersionsRef.current.set(documentUid, response.version);
        setVersion(response.version);
      }
      setIsDirty(false);
      toast.add({ type: 'success', description: '저장되었습니다.' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        toast.add({
          type: 'error',
          description:
            '문서가 이미 갱신되었습니다. 현재 편집 내용이 덮어쓰이지 않도록 자동 새로고침을 보류했습니다.',
          actionProps: {
            children: '다시 불러오기',
            onClick: () => {
              void handleReload();
            },
          },
        });
      } else {
        toast.add({ type: 'error', description: getErrorMessage(err, '저장에 실패했습니다.') });
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleOpenSaveTemplate = (): void => {
    const data = editorRef.current?.getPageData();
    setTemplateData(data === null || data === undefined ? null : (data as unknown as Record<string, unknown>));
    setTemplateInitialName(documentTitle);
    setTemplateOpen(true);
  };

  const readOnly =
    lockState.status === 'locked-by-other' ||
    lockState.status === 'immutable' ||
    lockState.status === 'forbidden';
  const editorRole: LayoutEditorRole = readOnly ? 'viewer' : 'layout';

  const editorNavItems: NavGroup['items'] = [
    ...(readOnly
      ? []
      : [{ label: '저장', icon: Save, onClick: (): void => { void handleSave(); } }]),
    { label: '닫기', icon: X, onClick: (): void => { void navigate({ to: '/' }); } },
  ];
  const groups: readonly NavGroup[] = [{ items: editorNavItems }];

  const infoItems = [
    { label: '출판물', value: titleName },
    { label: '발행본', value: edition?.name ?? '' },
    { label: '상태', value: edition !== null ? formatEditionStatus(edition.status) : '' },
    { label: '문서', value: documentTitle },
    { label: '버전', value: String(version) },
  ];

  // ── 저장되지 않은 변경 가드: in-app navigation + beforeunload 차단 ──
  const ConfirmLeaveDialog = useUnsavedChangesGuard({ isDirty: !readOnly && isDirty });

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
      <div className="flex h-svh overflow-hidden">
        <SidebarProvider defaultOpen={false}>
          <TooltipProvider>
            <AppShell roleLabel="문서편집" groups={groups}>
              <div className="flex h-full flex-col">
                <div className="flex items-center gap-4 px-4 pb-2 text-sm">
                  {infoItems.map((item) => (
                    <div key={item.label} className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">{item.label}</span>
                      <span className="font-medium">{item.value}</span>
                    </div>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    disabled={loading || documentData === null}
                    onClick={handleOpenSaveTemplate}
                  >
                    <BookmarkPlus />
                    템플릿으로 저장
                  </Button>
                </div>
                <div className="min-h-0 flex-1">
                  {loading && (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">문서를 불러오는 중…</div>
                  )}
                  {!loading && documentData !== null && edition !== null && (
                    <EditorContextProvider
                      value={{ titleUid: edition.titleUid, editionUid: edition.uid, documentUid }}
                    >
                      <LayoutEditor
                        key={documentUid}
                        ref={editorRef}
                        initialPageData={documentData}
                        features={DTP_PROFILE}
                        role={editorRole}
                        onDirtyChange={() => {
                          if (!readOnly) setIsDirty(true);
                        }}
                        {...(shouldConnectLayoutSession(
                          readOnly,
                          user?.mcpLimit !== MCP_LIMIT_DISABLED,
                        )
                          ? { layoutSessionLayoutUid: documentUid }
                          : {})}
                        panels={buildEditorPanels(editorRole)}
                        defaultSidebarTab={buildDefaultSidebarTab(editorRole)}
                        resolvePlaceGunItem={resolvePlaceGunItem}
                        {...(bookAdapter !== null && { bookAdapter })}
                      />
                    </EditorContextProvider>
                  )}
                </div>
                {pickerElement}
                <SaveAsTemplateDialog
                  open={templateOpen}
                  onOpenChange={setTemplateOpen}
                  data={templateData}
                  titleUid={edition?.titleUid ?? ''}
                  defaultScope="title"
                  initialName={templateInitialName}
                  onCreated={(created) => setPreferredTemplateUid(created.uid)}
                  createdActions={(created) => (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void navigate({
                          to: '/templates/$templateUid',
                          params: { templateUid: created.uid },
                        })
                      }
                    >
                      작성 화면에서 열기
                    </Button>
                  )}
                />
              </div>
            </AppShell>

            {ConfirmLeaveDialog}
          </TooltipProvider>
        </SidebarProvider>
      </div>
    </UnitProvider>
  );
};

export const Route = createFileRoute('/editor/$documentUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: EditorPage,
});
