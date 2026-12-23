import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { Save, X } from 'lucide-react';
import { ApiError, fetchApi, getErrorMessage } from '@publix/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  SidebarProvider,
  TooltipProvider,
  toast,
  type NavGroup,
} from '@publix/ui';
import {
  DTP_PROFILE,
  LayoutEditor,
  UnitProvider,
  type LayoutEditorHandle,
} from '@publix/layout-editor';
import type { DocumentTemplateResponse, TitleResponse } from '@publix/dtp-dto';
import type { DocumentData } from 'layout-element/react';
import { AppShell } from '@/components/layout';
import {
  buildTemplateEditorDefaultTab,
  buildTemplateEditorPanels,
} from '@/components/panels';
import { formatTemplateScope, stripEditorMetadata } from '@/components/template';
import { releaseAssetImageCache } from '@/lib/asset-image-loader';
import { loadTemplateForEditor, type TemplateEditorSource } from '@/lib/book';
import {
  buildDocumentTemplateLockPath,
  createDocumentTemplateLockApi,
  createDocumentTemplateLockController,
  getEditorSessionId,
  releaseEditorLockOnUnload,
  type DocumentLockController,
  type DocumentLockState,
} from '@/lib/document-lock';
import { formatDate } from '@/lib/format-date';
import {
  hasLayoutFonts,
  LAYOUT_FONTS_REQUIRED_MESSAGE,
  setLayoutResourceTitleUid,
} from '@/lib/layout-loader';
import { useAuth } from '@/stores/auth-store';

const formatSaveError = (err: unknown): string => {
  if (err instanceof ApiError && err.status === 403) {
    return '문서 템플릿을 저장할 권한이 없습니다. 기획자 권한이 필요합니다.';
  }
  return getErrorMessage(err, '저장에 실패했습니다.');
};

const TemplateEditorPage = (): React.ReactElement => {
  const { templateUid } = Route.useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const editorRef = React.useRef<LayoutEditorHandle | null>(null);
  const mountedRef = React.useRef(true);
  const lockControllerRef = React.useRef<DocumentLockController | null>(null);
  const [lockState, setLockState] = React.useState<DocumentLockState>({
    status: 'idle',
    lockExpiresAt: null,
  });
  const previousLockStatusRef = React.useRef<DocumentLockState['status']>('idle');
  const [source, setSource] = React.useState<TemplateEditorSource | null>(null);
  const [titleName, setTitleName] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setSource(null);
    setTitleName('');
    setDirty(false);
    setSaving(false);
    setCloseConfirmOpen(false);
    setLayoutResourceTitleUid(null);
    void (async () => {
      try {
        const loaded = await loadTemplateForEditor(templateUid);
        if (cancelled) return;
        if (loaded === null) {
          toast.add({ type: 'error', description: '템플릿을 찾을 수 없습니다.' });
          return;
        }
        setLayoutResourceTitleUid(loaded.template.titleUid);
        if (!(await hasLayoutFonts())) {
          if (cancelled) return;
          toast.add({ type: 'error', description: LAYOUT_FONTS_REQUIRED_MESSAGE });
          void navigate({ to: '/templates' });
          return;
        }
        setSource(loaded);
        if (loaded.template.titleUid !== null) {
          try {
            const title = await fetchApi<TitleResponse>(
              `/titles/${encodeURIComponent(loaded.template.titleUid)}`,
            );
            if (!cancelled && title !== undefined) setTitleName(title.name);
          } catch {
            // Title name lookup is best-effort; the template still opens.
          }
        }
      } catch (err) {
        if (!cancelled) {
          toast.add({
            type: 'error',
            description: getErrorMessage(err, '템플릿을 불러올 수 없습니다.'),
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [templateUid, navigate]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setLayoutResourceTitleUid(null);
      releaseAssetImageCache();
    };
  }, []);

  React.useEffect(() => {
    const controller = createDocumentTemplateLockController(
      templateUid,
      createDocumentTemplateLockApi(),
      {
        onStateChange: (next) => {
          if (mountedRef.current) setLockState(next);
        },
      },
    );
    lockControllerRef.current = controller;
    void controller.acquire();

    const releaseOnUnload = (): void => {
      if (controller.getState().status !== 'locked') return;
      releaseEditorLockOnUnload(buildDocumentTemplateLockPath(templateUid));
    };

    window.addEventListener('pagehide', releaseOnUnload);
    window.addEventListener('beforeunload', releaseOnUnload);
    return () => {
      window.removeEventListener('pagehide', releaseOnUnload);
      window.removeEventListener('beforeunload', releaseOnUnload);
      lockControllerRef.current = null;
      void controller.release();
    };
  }, [templateUid]);

  React.useEffect(() => {
    const previousStatus = previousLockStatusRef.current;
    previousLockStatusRef.current = lockState.status;
    if (previousStatus === lockState.status) return;
    if (lockState.status === 'locked-by-other') {
      toast.add({
        type: 'warning',
        description:
          '다른 사용자 또는 다른 탭에서 편집 중인 템플릿입니다. 읽기 전용으로 표시됩니다.',
      });
    } else if (lockState.status === 'forbidden') {
      toast.add({
        type: 'info',
        description: '편집 권한이 없어 읽기 전용으로 표시됩니다.',
      });
    } else if (lockState.status === 'error') {
      toast.add({
        type: 'error',
        description: '편집 잠금 상태를 유지할 수 없습니다.',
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
    if (!dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [dirty]);

  const readOnly = lockState.status === 'locked-by-other' || lockState.status === 'forbidden';

  const handleSave = React.useCallback(async (): Promise<void> => {
    if (saving || readOnly) return;
    if (!dirty) {
      // 계획(WU-C03)은 저장 버튼을 !dirty 비활성로 명세했으나 AppShell NavItem에 disabled prop이
      // 없어(부록 D.7.2 편차) 항상 클릭 가능하므로, 클릭에 반응했음을 피드백한다.
      toast.add({ type: 'info', description: '변경 사항이 없습니다' });
      return;
    }
    const data = editorRef.current?.getPageData();
    if (data === null || data === undefined) return;
    setSaving(true);
    try {
      const payload = stripEditorMetadata(data as unknown as Record<string, unknown>);
      const updated = await fetchApi<DocumentTemplateResponse>(
        `/document-templates/${encodeURIComponent(templateUid)}/content`,
        {
          method: 'PUT',
          body: JSON.stringify({ data: payload, sessionId: getEditorSessionId() }),
        },
      );
      if (!mountedRef.current) return;
      if (updated !== undefined) {
        setSource((prev) => (prev !== null ? { ...prev, template: updated } : prev));
      }
      setDirty(false);
      toast.add({ type: 'success', description: '저장되었습니다' });
    } catch (err) {
      if (mountedRef.current) {
        toast.add({ type: 'error', description: formatSaveError(err) });
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, [saving, dirty, templateUid, readOnly]);

  const leaveEditor = React.useCallback((): void => {
    void navigate({ to: '/templates' });
  }, [navigate]);

  const handleClose = React.useCallback((): void => {
    if (saving) return;
    if (dirty) {
      setCloseConfirmOpen(true);
      return;
    }
    leaveEditor();
  }, [saving, dirty, leaveEditor]);

  const navItems: NavGroup['items'] = [
    ...(readOnly
      ? []
      : [{ label: '저장', icon: Save, onClick: (): void => { void handleSave(); } }]),
    { label: '닫기', icon: X, onClick: handleClose },
  ];
  const groups: readonly NavGroup[] = [{ items: navItems }];

  const scopeLabel =
    source === null
      ? ''
      : formatTemplateScope(source.template.titleUid, {
          titleLabel: () => (titleName !== '' ? titleName : undefined),
        });

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
      <div className="flex h-svh overflow-hidden">
        <SidebarProvider defaultOpen={false}>
          <TooltipProvider>
            <AppShell roleLabel="템플릿작성" groups={groups}>
              <div className="flex h-full flex-col">
                <div className="flex flex-wrap items-center gap-4 px-4 pb-2 text-sm">
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">템플릿</span>
                    <span className="font-medium">{source?.template.name ?? ''}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">범위</span>
                    <span className="font-medium">{scopeLabel}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">수정일</span>
                    <span className="font-medium">
                      {source !== null ? formatDate(source.template.updatedAt) : ''}
                    </span>
                  </div>
                  {readOnly ? (
                    <span className="text-xs font-medium text-muted-foreground">읽기 전용</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      한 탭에서만 편집할 수 있습니다.
                    </span>
                  )}
                  {dirty && (
                    <span data-template-dirty className="text-xs text-muted-foreground">
                      저장되지 않은 변경
                    </span>
                  )}
                </div>
                <div className="min-h-0 flex-1">
                  {loading && (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                      템플릿을 불러오는 중…
                    </div>
                  )}
                  {!loading && source !== null && (
                    <LayoutEditor
                      key={templateUid}
                      ref={editorRef}
                      initialPageData={source.data as unknown as DocumentData}
                      features={{ ...DTP_PROFILE, book: false }}
                      role={readOnly ? 'viewer' : 'layout'}
                      layoutSessionLayoutUid={templateUid}
                      panels={buildTemplateEditorPanels()}
                      defaultSidebarTab={buildTemplateEditorDefaultTab()}
                      onDirtyChange={() => {
                        setDirty(true);
                      }}
                    />
                  )}
                </div>
              </div>
            </AppShell>
          </TooltipProvider>
        </SidebarProvider>
      </div>
      <AlertDialog open={closeConfirmOpen} onOpenChange={setCloseConfirmOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>저장하지 않은 변경</AlertDialogTitle>
            <AlertDialogDescription>
              저장하지 않은 변경이 있습니다. 저장하지 않고 닫을까요?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>계속 편집</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setCloseConfirmOpen(false);
                leaveEditor();
              }}
            >
              저장하지 않고 닫기
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </UnitProvider>
  );
};

export const Route = createFileRoute('/templates/$templateUid')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (!context.auth.isAuthenticated) throw redirect({ to: '/login' });
  },
  component: TemplateEditorPage,
});
