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
import { OpenAdLayoutDialog, type EditionOption } from '@/components/page-layout-ad/open-ad-layout-dialog';
import { SetAdRegionDialog } from '@/components/page-layout-ad/set-ad-region-dialog';
import { CopyLayoutDialog } from '@/components/page-layout/copy-layout-dialog';
import { useWorkspace } from '@/contexts/workspace-context';
import { AdEditorDialogProvider, type AdEditorActions, type AdEditorActionsRegistration } from '@/contexts/ad-editor-dialog-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import type {
  EditionListResponse,
  EditionResponse,
  AdLayoutListResponse,
  AdRegionListResponse,
  AdInfoListResponse,
} from '@paper-gen/dto';

const noop = (): void => { };

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

export const Route = createFileRoute('/ad-editor')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isAd } = context.auth.user ?? {};
    if (isAdmin !== true && isAd !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdEditorLayout,
});

function AdEditorLayout(): React.ReactElement {
  const { mediaUid, medias } = useWorkspace();
  const [pubDate, setPubDate] = React.useState<string>(today());
  const navigate = useNavigate();
  const locationPath = useRouterState({ select: (s) => s.location.pathname });

  const isEditing = locationPath !== '/ad-editor' && locationPath !== '/ad-editor/';

  const editingUid = React.useMemo(() => {
    if (!isEditing) return '';
    const segment = locationPath.replace(/^\/ad-editor\/?/, '');
    return segment || '';
  }, [isEditing, locationPath]);

  const [openDialogOpen, setOpenDialogOpen] = React.useState(false);
  const [openDialogLoading, setOpenDialogLoading] = React.useState(false);
  const [openDialogError, setOpenDialogError] = React.useState<string | null>(null);
  const [pageLayouts, setPageLayouts] = React.useState<AdLayoutListResponse['items']>([]);
  const [editions, setEditions] = React.useState<EditionOption[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [isPressed, setIsPressed] = React.useState(false);
  const [currentEditionUid, setCurrentEditionUid] = React.useState('');
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [allEditions, setAllEditions] = React.useState<EditionResponse[]>([]);
  const [setAdRegionDialogOpen, setSetAdRegionDialogOpen] = React.useState(false);
  const [setAdRegionItem, setSetAdRegionItem] = React.useState<AdLayoutListResponse['items'][number] | null>(null);
  const [adRegions, setAdRegions] = React.useState<AdRegionListResponse['items']>([]);
  const [adInfos, setAdInfos] = React.useState<AdInfoListResponse['items']>([]);
  const [setAdRegionSubmitting, setSetAdRegionSubmitting] = React.useState(false);

  const actionsRef = React.useRef<AdEditorActions | null>(null);
  const registerActions = React.useCallback((registration: AdEditorActionsRegistration): void => {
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
      description: '편집 중인 광고를 닫습니다. 저장되지 않은 변경사항은 손실됩니다.',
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

  const handleOpenPage = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      toast.add({ type: 'error', description: '매체를 먼저 선택해주세요.' });
      return;
    }

    setOpenDialogLoading(true);
    setOpenDialogError(null);
    try {
      const qs = buildQueryString({ mediaUid, pubDate });
      const [layoutResult, regionResult, adInfoResult] = await Promise.all([
        fetchApi<AdLayoutListResponse>(`/ad-editor/ad-layout${qs}`),
        fetchApi<AdRegionListResponse>(`/code/ad-region${buildQueryString({ mediaUid })}`),
        fetchApi<AdInfoListResponse>(`/code/ad-info${buildQueryString({ mediaUid })}`),
      ]);
      if (layoutResult) {
        setPageLayouts(layoutResult.items);
        const editionMap = new Map<string, EditionOption>();
        for (const item of layoutResult.items) {
          if (!editionMap.has(item.editionUid)) {
            editionMap.set(item.editionUid, {
              uid: item.editionUid,
              name: item.editionName,
              sort: item.editionSort,
            });
          }
        }
        setEditions(Array.from(editionMap.values()).sort((a, b) => a.sort - b.sort));
      }
      if (regionResult) {
        setAdRegions(regionResult.items);
      }
      if (adInfoResult) {
        setAdInfos(adInfoResult.items);
      }
      setOpenDialogOpen(true);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.status === 404
            ? '선택한 게재일의 일일 계획이 생성되지 않았습니다. 먼저 일일 계획을 생성해주세요.'
            : `광고 지면 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '광고 지면 목록을 불러올 수 없습니다.';
      setPageLayouts([]);
      setOpenDialogError(message);
      setOpenDialogOpen(true);
    } finally {
      setOpenDialogLoading(false);
    }
  }, [mediaUid, pubDate]);

  const handleUnlockPage = React.useCallback(async (uid: string): Promise<void> => {
    try {
      await fetchApi(`/ad-editor/ad-layout/${uid}/unlock`, { method: 'POST' });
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
    (uid: string): void => {
      setOpenDialogOpen(false);
      void navigate({ to: '/ad-editor/$uid', params: { uid } });
    },
    [navigate],
  );

  const handleSetAdRegion = React.useCallback(
    (item: AdLayoutListResponse['items'][number]): void => {
      setSetAdRegionItem(item);
      setSetAdRegionDialogOpen(true);
    },
    [],
  );

  const initialSelectedRegionUids = React.useMemo((): string[] | undefined => {
    if (!setAdRegionItem) return undefined;
    if (!setAdRegionItem.uid) return undefined;
    return pageLayouts
      .filter(
        (p) =>
          p.planUid === setAdRegionItem.planUid &&
          p.editionUid === setAdRegionItem.editionUid &&
          p.uid !== '' &&
          p.adRegionUid !== null,
      )
      .map((p) => p.adRegionUid as string);
  }, [setAdRegionItem, pageLayouts]);

  const refreshAdLayouts = React.useCallback(async (): Promise<void> => {
    const qs = buildQueryString({ mediaUid, pubDate });
    const layoutResult = await fetchApi<AdLayoutListResponse>(`/ad-editor/ad-layout${qs}`);
    if (layoutResult) {
      setPageLayouts(layoutResult.items);
      const editionMap = new Map<string, EditionOption>();
      for (const item of layoutResult.items) {
        if (!editionMap.has(item.editionUid)) {
          editionMap.set(item.editionUid, {
            uid: item.editionUid,
            name: item.editionName,
            sort: item.editionSort,
          });
        }
      }
      setEditions(Array.from(editionMap.values()).sort((a, b) => a.sort - b.sort));
    }
  }, [mediaUid, pubDate]);

  const handleSetAdRegionSubmit = React.useCallback(
    async (adRegionUids: string[]): Promise<void> => {
      if (!setAdRegionItem) return;
      const isUpdate = setAdRegionItem.uid !== '';
      setSetAdRegionSubmitting(true);
      try {
        const url = '/ad-editor/ad-layout/batch';
        const body = JSON.stringify({
          planUid: setAdRegionItem.planUid,
          editionUid: setAdRegionItem.editionUid,
          adRegionUids,
        });
        await fetchApi<{ items: AdLayoutListResponse['items'] }>(url, {
          method: isUpdate ? 'PUT' : 'POST',
          body,
        });
        setSetAdRegionDialogOpen(false);
        setSetAdRegionItem(null);

        await refreshAdLayouts();
      } catch (err) {
        toast.add({
          type: 'error',
          description: err instanceof ApiError
            ? `광고지역 ${isUpdate ? '수정' : '설정'}에 실패했습니다. (HTTP ${err.status})`
            : `광고지역 ${isUpdate ? '수정' : '설정'}에 실패했습니다.`,
        });
      } finally {
        setSetAdRegionSubmitting(false);
      }
    },
    [setAdRegionItem, refreshAdLayouts],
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
    [isEditing, isPressed, handleOpenPage, handleSidebarClose, handleSidebarSave, handleSidebarPress, handleSidebarUnpress, handleSidebarCopy],
  );

  return (
    <div className="flex h-svh overflow-hidden">
      <SidebarProvider>
        <TooltipProvider>
          <AdEditorDialogProvider
            value={{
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
              roleLabel="AdEditor"
              groups={groups}
              mediaSelector={<MediaSelector />}
            >
              <Outlet />
            </AppShell>

            <OpenAdLayoutDialog
              open={openDialogOpen}
              onOpenChange={setOpenDialogOpen}
              items={pageLayouts}
              loading={openDialogLoading}
              onSelectPage={handleSelectPage}
              onSetAdRegion={handleSetAdRegion}
              onUnlockPage={handleUnlockPage}
              editingUid={editingUid}
              editions={editions}
              pubDate={pubDate}
              onPubDateChange={handleDialogPubDateChange}
              error={openDialogError}
            />

            <SetAdRegionDialog
              open={setAdRegionDialogOpen}
              onOpenChange={setSetAdRegionDialogOpen}
              item={setAdRegionItem}
              adRegions={adRegions}
              adInfos={adInfos.map((ai) => ({ uid: ai.uid, name: ai.name, height: ai.height, width: ai.width }))}
              submitting={setAdRegionSubmitting}
              initialSelectedRegionUids={initialSelectedRegionUids}
              onSubmit={handleSetAdRegionSubmit}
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
          </AdEditorDialogProvider>
        </TooltipProvider>
      </SidebarProvider>
    </div>
  );
}