import * as React from 'react';
import { createFileRoute, Outlet, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  FilePlus2,
  FolderOpen,
  X,
  Save,
  Printer,
  FileCheck2,
  Lock,
  LockOpen,
  LayoutGrid,
} from 'lucide-react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { AppShell, type NavGroup } from '@/components/layout/app-shell';
import { MediaSelector } from '@/components/layout/media-selector';
import { PubDateSelector } from '@/components/layout/pub-date-selector';
import { NewPageLayoutDialog, type NewPageLayoutFormData } from '@/components/page-layout/new-page-layout-dialog';
import { OpenPageLayoutDialog, type EditionOption } from '@/components/page-layout/open-page-layout-dialog';
import { CopyLayoutDialog } from '@/components/page-layout/copy-layout-dialog';
import { useWorkspace } from '@/contexts/workspace-context';
import { EditorDialogProvider, type EditorActions } from '@/contexts/editor-dialog-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { createLogger } from '@paper-gen/core';
import type {
  DailyPlanResponse,
  PublishResponse,
  PublishListResponse,
  SectionListResponse,
  RegionListResponse,
  PageStructListResponse,
  PageHeaderListResponse,
  PageTemplateListResponse,
  AdInfoListResponse,
  PageListResponse,
  EditionListResponse,
  EditionResponse,
  PageLayoutListResponse,
} from '@paper-gen/dto';

const logger = createLogger('EditorLayout');

const noop = (): void => { };

export const Route = createFileRoute('/editor')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorLayout,
});

function EditorLayout(): React.ReactElement {
  const { mediaUid, medias, pubDate } = useWorkspace();
  const navigate = useNavigate();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });

  const isEditing = locationPath !== '/editor' && locationPath !== '/editor/';

  const [newDialogOpen, setNewDialogOpen] = React.useState(false);
  const [openDialogOpen, setOpenDialogOpen] = React.useState(false);
  const [openDialogLoading, setOpenDialogLoading] = React.useState(false);
  const [pageLayouts, setPageLayouts] = React.useState<PageLayoutListResponse['items']>([]);
  const [editions, setEditions] = React.useState<EditionOption[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [publishes, setPublishes] = React.useState<PublishResponse[]>([]);
  const [publishesLoaded, setPublishesLoaded] = React.useState(false);
  const [pageOpenError, setPageOpenError] = React.useState<string | null>(null);
  const [isPressed, setIsPressed] = React.useState(false);
  const [currentEditionUid, setCurrentEditionUid] = React.useState('');
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [allEditions, setAllEditions] = React.useState<EditionResponse[]>([]);

  const actionsRef = React.useRef<EditorActions | null>(null);
  const registerActions = React.useCallback((actions: EditorActions | null): void => {
    actionsRef.current = actions;
    setIsPressed(false);
    setCurrentEditionUid('');
  }, []);

  const setPressedState = React.useCallback((pressed: boolean): void => {
    setIsPressed(pressed);
  }, []);

  const [confirmDialog, setConfirmDialog] = React.useState<{
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);

  const handleSidebarClose = React.useCallback((): void => {
    setConfirmDialog({
      title: '편집 닫기',
      description: '편집 중인 지면을 닫습니다. 저장되지 않은 변경사항은 손실됩니다.',
      onConfirm: (): void => {
        actionsRef.current?.close();
        setConfirmDialog(null);
      },
    });
  }, []);

  const handleSidebarSave = React.useCallback((): void => {
    setConfirmDialog({
      title: '저장',
      description: '현재 편집 중인 데이터를 저장합니다.',
      onConfirm: (): void => {
        actionsRef.current?.save();
        setConfirmDialog(null);
      },
    });
  }, []);

  const handleSidebarPress = React.useCallback((): void => {
    setConfirmDialog({
      title: '강판',
      description: '현재 편집 중인 데이터를 저장하고 강판(PRESS) 상태로 변경합니다.',
      onConfirm: (): void => {
        actionsRef.current?.press();
        setConfirmDialog(null);
      },
    });
  }, []);

  const handleSidebarUnpress = React.useCallback((): void => {
    setConfirmDialog({
      title: '강판 해제',
      description: '강판 상태를 편집(EDIT) 상태로 변경합니다.',
      onConfirm: (): void => {
        actionsRef.current?.unpress();
        setConfirmDialog(null);
      },
    });
  }, []);

  const handleSidebarCopy = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) return;
    try {
      const result = await fetchApi<EditionListResponse>(
        `/code/edition${buildQueryString({ mediaUid })}`,
      );
      if (result) {
        setAllEditions(result.items);
        setCopyDialogOpen(true);
      }
    } catch {
      setPageOpenError('판 목록을 불러올 수 없습니다.');
    }
  }, [mediaUid]);

  const handleCopyConfirm = React.useCallback((targetEditionUid: string): void => {
    setCopyDialogOpen(false);
    actionsRef.current?.copyToEdition(targetEditionUid);
  }, []);

  const currentMedia = React.useMemo(
    () => medias.find((m) => m.uid === mediaUid),
    [medias, mediaUid],
  );

  const currentPublish = React.useMemo(
    () => (pubDate ? publishes.find((p) => p.pubDate === pubDate) : undefined),
    [pubDate, publishes],
  );
  const publishUid = currentPublish?.uid;

  const refreshPublishes = React.useCallback(async (): Promise<void> => {
    try {
      const qs = buildQueryString({ ...(mediaUid ? { mediaUid } : {}) });
      const result = await fetchApi<PublishListResponse>(`/planner/publish${qs}`);
      if (result) {
        setPublishes(result.items);
      }
    } catch {
      setPublishes([]);
    } finally {
      setPublishesLoaded(true);
    }
  }, [mediaUid]);

  React.useEffect(() => {
    void refreshPublishes();
  }, [refreshPublishes]);

  const requirePublish = React.useCallback(async (): Promise<string | null> => {
    setPageOpenError(null);
    if (!mediaUid) {
      setPageOpenError('매체를 먼저 선택해주세요.');
      return null;
    }
    if (!pubDate) {
      setPageOpenError('게재일을 먼저 선택해주세요.');
      return null;
    }

    let list = publishes;
    if (!publishesLoaded) {
      try {
        const qs = buildQueryString({ mediaUid });
        const result = await fetchApi<PublishListResponse>(`/planner/publish${qs}`);
        if (result) {
          list = result.items;
          setPublishes(result.items);
        }
      } catch (err) {
        const message =
          err instanceof ApiError
            ? `게재정보를 불러올 수 없습니다. (HTTP ${err.status})`
            : '게재정보를 불러올 수 없습니다.';
        setPageOpenError(message);
        return null;
      } finally {
        setPublishesLoaded(true);
      }
    }

    const found = list.find((p) => p.pubDate === pubDate);
    if (!found) {
      setPageOpenError('선택한 게재일의 일일 계획이 생성되지 않았습니다. 먼저 일일 계획을 생성해주세요.');
      return null;
    }
    return found.uid;
  }, [mediaUid, pubDate, publishes, publishesLoaded]);

  const handleCreateNewPage = React.useCallback(async (): Promise<void> => {
    const uid = await requirePublish();
    if (!uid) return;
    setNewDialogOpen(true);
  }, [requirePublish]);

  const handleOpenPage = React.useCallback(async (): Promise<void> => {
    const uid = await requirePublish();
    if (!uid) return;

    setOpenDialogLoading(true);
    setOpenDialogOpen(true);
    try {
      const qs = buildQueryString({ mediaUid: mediaUid!, pubDate: pubDate! });
      const result = await fetchApi<PageLayoutListResponse>(`/editor/page-layout${qs}`);
      if (result) {
        setPageLayouts(result.items);
        const editionMap = new Map<number, EditionOption>();
        for (const item of result.items) {
          if (!editionMap.has(item.editionId)) {
            editionMap.set(item.editionId, {
              id: item.editionId,
              name: item.editionName,
              sort: item.editionSort,
            });
          }
        }
        setEditions(Array.from(editionMap.values()).sort((a, b) => a.sort - b.sort));
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `지면 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '지면 목록을 불러올 수 없습니다.';
      setPageOpenError(message);
      setOpenDialogOpen(false);
    } finally {
      setOpenDialogLoading(false);
    }
  }, [requirePublish, mediaUid, pubDate]);

  const handleSelectPage = React.useCallback(
    async (uid: string, planUid: string, editionUid: string): Promise<void> => {
      setOpenDialogOpen(false);
      actionsRef.current?.unlock();
      if (uid) {
        void navigate({ to: '/editor/$uid', params: { uid } });
        return;
      }
      try {
        const created = await fetchApi<{ uid: string }>('/editor/page-layout', {
          method: 'POST',
          body: JSON.stringify({ planUid, editionUid }),
        });
        if (created?.uid) {
          void navigate({ to: '/editor/$uid', params: { uid: created.uid } });
        }
      } catch (err) {
        setPageOpenError(
          err instanceof ApiError
            ? `지면 생성에 실패했습니다. (HTTP ${err.status})`
            : '지면 생성에 실패했습니다.',
        );
      }
    },
    [navigate],
  );

  const handleSubmitNewPage = React.useCallback(
    async (formData: NewPageLayoutFormData): Promise<void> => {
      setSubmitting(true);
      try {
        const body: Record<string, unknown> = {
          mediaUid: formData.mediaUid,
          publishUid: formData.publishUid,
          sectionUid: formData.sectionUid,
          regionUid: formData.regionUid,
          pageStructUid: formData.pageStructUid,
          pageName: formData.pageName,
          page: formData.page,
          sectionPage: formData.sectionPage,
          colorType: formData.colorType,
        };
        if (formData.adInfoUid !== undefined) {
          body.adInfoUid = formData.adInfoUid;
        }
        if (formData.pageHeaderUid !== undefined) {
          body.pageHeaderUid = formData.pageHeaderUid;
        } else if (formData.pageTemplateUid !== undefined) {
          body.pageTemplateUid = formData.pageTemplateUid;
        }

        const created = await fetchApi<DailyPlanResponse>('/planner/daily-plan', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        logger.log('daily plan created from editor', {
          uid: created?.uid,
          page: created?.page,
        });

        if (created?.uid && formData.editionUid) {
          const pageLayout = await fetchApi<{ uid: string }>('/editor/page-layout', {
            method: 'POST',
            body: JSON.stringify({
              planUid: created.uid,
              editionUid: formData.editionUid,
            }),
          });
          if (pageLayout?.uid) {
            setNewDialogOpen(false);
            void navigate({ to: '/editor/$uid', params: { uid: pageLayout.uid } });
          }
        }
      } catch (err) {
        const message =
          err instanceof ApiError
            ? `면 추가에 실패했습니다. (HTTP ${err.status})`
            : '면 추가에 실패했습니다.';
        throw new Error(message);
      } finally {
        setSubmitting(false);
      }
    },
    [navigate],
  );

  const baseGroups: readonly NavGroup[] = [
    {
      items: [
        { label: '새 지면', icon: FilePlus2, onClick: handleCreateNewPage },
      ],
    },
    {
      items: [
        { label: '열기', icon: FolderOpen, onClick: handleOpenPage },
      ],
    },
  ];

  const groups = React.useMemo<readonly NavGroup[]>(
    () => {
      if (!isEditing) return baseGroups;
      return [
        {
          items: [
            { label: '새 지면', icon: FilePlus2, onClick: handleCreateNewPage },
          ],
        },
        {
          items: [
            { label: '열기', icon: FolderOpen, onClick: handleOpenPage },
            { label: '닫기', icon: X, onClick: handleSidebarClose },
          ],
        },
        {
          items: [
            { label: '저장', icon: Save, onClick: handleSidebarSave },
          ],
        },
        {
          items: [
            { label: '교정출력', icon: Printer, onClick: noop },
          ],
        },
        {
          items: isPressed
            ? [{ label: '강판해제', icon: LockOpen, onClick: handleSidebarUnpress }]
            : [{ label: '강판', icon: Lock, onClick: handleSidebarPress }],
        },
        {
          items: [
            { label: '개판', icon: LayoutGrid, onClick: handleSidebarCopy },
          ],
        },
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isEditing, isPressed, handleCreateNewPage, handleOpenPage, handleSidebarClose, handleSidebarSave, handleSidebarPress, handleSidebarUnpress, handleSidebarCopy],
  );

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <EditorDialogProvider
            value={{
              openNewPageDialog: handleCreateNewPage,
              openOpenPageDialog: handleOpenPage,
              submitting,
              isEditing,
              isPressed,
              currentEditionUid,
              setPressedState,
              setCurrentEditionUid,
              registerActions,
            }}
          >
            <AppShell
              roleLabel="Editor"
              groups={groups}
              mediaSelector={<MediaSelector />}
              pubDateSelector={<PubDateSelector />}
            >
              <Outlet />
            </AppShell>

            <NewPageLayoutDialog
              open={newDialogOpen}
              onOpenChange={setNewDialogOpen}
              onSaved={(): void => { }}
              mediaUid={mediaUid || undefined}
              defaultPublishUid={publishUid}
              onSubmit={handleSubmitNewPage}
              onLoadPublishes={async (): Promise<PublishResponse[]> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PublishListResponse>(
                  `/planner/publish${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadEditions={async (): Promise<EditionListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<EditionListResponse>(
                  `/code/edition${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadSections={async (): Promise<SectionListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<SectionListResponse>(
                  `/code/section${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadRegions={async (): Promise<RegionListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<RegionListResponse>(
                  `/code/region${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadPageStructs={async (): Promise<PageStructListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageStructListResponse>(
                  `/code/page-struct${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadPageHeaders={async (): Promise<PageHeaderListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageHeaderListResponse>(
                  `/planner/page-header${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadPageTemplates={async (): Promise<PageTemplateListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageTemplateListResponse>(
                  `/planner/page-template${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadAdInfos={async (): Promise<AdInfoListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<AdInfoListResponse>(
                  `/code/ad-info${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadPageNames={async (): Promise<string[]> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageListResponse>(
                  `/planner/page${buildQueryString({ mediaUid })}`,
                );
                return result?.items.map((p) => p.name) ?? [];
              }}
            />

            <OpenPageLayoutDialog
              open={openDialogOpen}
              onOpenChange={setOpenDialogOpen}
              items={pageLayouts}
              loading={openDialogLoading}
              onSelectPage={handleSelectPage}
              editions={editions}
            />

            {pageOpenError && (
              <div className="fixed bottom-4 left-4 z-50 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive shadow-lg">
                {pageOpenError}
              </div>
            )}

            {confirmDialog && (
              <AlertDialog open onOpenChange={(open): void => { if (!open) setConfirmDialog(null); }}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{confirmDialog.title}</AlertDialogTitle>
                    <AlertDialogDescription>{confirmDialog.description}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>취소</AlertDialogCancel>
                    <AlertDialogAction onClick={confirmDialog.onConfirm}>확인</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}

            <CopyLayoutDialog
              open={copyDialogOpen}
              onOpenChange={setCopyDialogOpen}
              editions={allEditions}
              currentEditionUid={currentEditionUid}
              onConfirm={handleCopyConfirm}
            />
          </EditorDialogProvider>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}