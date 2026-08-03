import * as React from 'react';
import { createFileRoute, Outlet, redirect, useNavigate, useRouterState } from '@tanstack/react-router';
import {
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
import { NewPageLayoutDialog, type NewPageLayoutFormData } from '@/components/page-layout/new-page-layout-dialog';
import { OpenPageLayoutDialog, type EditionOption } from '@/components/page-layout/open-page-layout-dialog';
import { CopyLayoutDialog } from '@/components/page-layout/copy-layout-dialog';
import { useWorkspace } from '@/contexts/workspace-context';
import { EditorDialogProvider, type EditorActions, type EditorActionsRegistration } from '@/contexts/editor-dialog-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import type {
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

const noop = (): void => { };

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

export const Route = createFileRoute('/editor')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorLayout,
});

function EditorLayout(): React.ReactElement {
  const { mediaUid, medias } = useWorkspace();
  const [pubDate, setPubDate] = React.useState<string>(today());
  const navigate = useNavigate();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });

  const isEditing = locationPath !== '/editor' && locationPath !== '/editor/';

  const editingUid = React.useMemo(() => {
    if (!isEditing) return '';
    const segment = locationPath.replace(/^\/editor\/?/, '');
    return segment || '';
  }, [isEditing, locationPath]);

  const [newDialogOpen, setNewDialogOpen] = React.useState(false);
  const [newDialogEditionUid, setNewDialogEditionUid] = React.useState('');
  const [openDialogOpen, setOpenDialogOpen] = React.useState(false);
  const [openDialogLoading, setOpenDialogLoading] = React.useState(false);
  const [openDialogError, setOpenDialogError] = React.useState<string | null>(null);
  const [pageLayouts, setPageLayouts] = React.useState<PageLayoutListResponse['items']>([]);
  const [editions, setEditions] = React.useState<EditionOption[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [isPressed, setIsPressed] = React.useState(false);
  const [currentEditionUid, setCurrentEditionUid] = React.useState('');
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [allEditions, setAllEditions] = React.useState<EditionResponse[]>([]);

  const actionsRef = React.useRef<EditorActions | null>(null);
  const registerActions = React.useCallback((registration: EditorActionsRegistration): void => {
    actionsRef.current = registration.actions;
    setIsPressed(registration.pressed);
    setCurrentEditionUid(registration.editionUid);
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
      description: '현재 편집 중인 데이터를 저장하고 강판 상태로 변경합니다.',
      onConfirm: (): void => {
        actionsRef.current?.press();
        setConfirmDialog(null);
      },
    });
  }, []);

  const handleSidebarUnpress = React.useCallback((): void => {
    setConfirmDialog({
      title: '강판 해제',
      description: '강판 상태를 해제합니다.',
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
      toast.add({ type: 'error', description: '판 목록을 불러올 수 없습니다.' });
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

  const handleCreateNewPage = React.useCallback(async (editionUid?: string): Promise<void> => {
    if (!mediaUid) {
      toast.add({ type: 'error', description: '매체를 먼저 선택해주세요.' });
      return;
    }
    if (editionUid) setNewDialogEditionUid(editionUid);
    setNewDialogOpen(true);
  }, [mediaUid]);

  const handleOpenPage = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      toast.add({ type: 'error', description: '매체를 먼저 선택해주세요.' });
      return;
    }

    setOpenDialogLoading(true);
    setOpenDialogError(null);
    try {
      const qs = buildQueryString({ mediaUid, pubDate });
      const result = await fetchApi<PageLayoutListResponse>(`/editor/page-layout${qs}`);
      if (result) {
        setPageLayouts(result.items);
        const editionMap = new Map<string, EditionOption>();
        for (const item of result.items) {
          if (!editionMap.has(item.editionUid)) {
            editionMap.set(item.editionUid, {
              uid: item.editionUid,
              name: item.editionName,
              sort: item.editionSort,
            });
          }
        }
        setEditions(Array.from(editionMap.values()).sort((a, b) => a.sort - b.sort));
        setOpenDialogOpen(true);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.status === 404
            ? '선택한 게재일의 일일 계획이 생성되지 않았습니다. 먼저 일일 계획을 생성해주세요.'
            : `지면 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '지면 목록을 불러올 수 없습니다.';
      setPageLayouts([]);
      setOpenDialogError(message);
      setOpenDialogOpen(true);
    } finally {
      setOpenDialogLoading(false);
    }
  }, [mediaUid, pubDate]);

  const handleUnlockPage = React.useCallback(async (uid: string): Promise<void> => {
    try {
      await fetchApi(`/editor/page-layout/${uid}/unlock`, { method: 'POST' });
      toast.add({ type: 'success', description: '잠금이 해제되었습니다.' });
      void handleOpenPage();
    } catch {
      toast.add({ type: 'error', description: '잠금 해제에 실패했습니다.' });
    }
  }, [handleOpenPage]);

  const handleDialogPubDateChange = React.useCallback((value: string): void => {
    setPubDate(value);
  }, []);

  const lastLoadedPubDateRef = React.useRef<string>('');
  React.useEffect(() => {
    if (openDialogOpen && pubDate !== lastLoadedPubDateRef.current) {
      lastLoadedPubDateRef.current = pubDate;
      void handleOpenPage();
    }
  }, [pubDate, openDialogOpen, handleOpenPage]);

  const handleSelectPage = React.useCallback(
    async (uid: string, planUid: string, editionUid: string): Promise<void> => {
      setOpenDialogOpen(false);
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
        toast.add({
          type: 'error',
          description: err instanceof ApiError
            ? `지면 생성에 실패했습니다. (HTTP ${err.status})`
            : '지면 생성에 실패했습니다.',
        });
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
          pubDate: formData.pubDate,
          editionUid: formData.editionUid,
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

        const created = await fetchApi<{ uid: string }>('/editor/page-layout/new', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (created?.uid) {
          setNewDialogOpen(false);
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
    [],
  );

  const baseGroups: readonly NavGroup[] = [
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
              openNewPageDialog: (): void => { void handleCreateNewPage(); },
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
            >
              <Outlet />
            </AppShell>

            <NewPageLayoutDialog
              open={newDialogOpen}
              onOpenChange={(open): void => {
                setNewDialogOpen(open);
                if (!open) {
                  setNewDialogEditionUid('');
                  void handleOpenPage();
                }
              }}
              onSaved={(): void => { }}
              mediaUid={mediaUid || undefined}
              defaultPubDate={pubDate}
              defaultEditionUid={newDialogEditionUid || undefined}
              onSubmit={handleSubmitNewPage}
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
                  `/code/page-header${buildQueryString({ mediaUid })}`,
                );
                return result?.items ?? [];
              }}
              onLoadPageTemplates={async (): Promise<PageTemplateListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageTemplateListResponse>(
                  `/code/page-template${buildQueryString({ mediaUid })}`,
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
                  `/code/page${buildQueryString({ mediaUid })}`,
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
              onCreateNewPage={(editionUid): void => {
                void handleCreateNewPage(editionUid);
              }}
              onUnlockPage={handleUnlockPage}
              editingUid={editingUid}
              pubDate={pubDate}
              onPubDateChange={handleDialogPubDateChange}
              error={openDialogError}
            />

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