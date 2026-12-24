import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import {
  FolderOpen,
  X,
  Save,
  Printer,
  Lock,
  LockOpen,
  LayoutGrid,
} from 'lucide-react';
import {
  SidebarProvider,
  TooltipProvider,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  toast,
  useUnsavedChangesGuard,
  type NavGroup,
} from '@publix/ui';
import { AppShell, MediaSelector } from '@/components/layout';
import { OpenAdLayoutDialog, SetAdRegionDialog, type EditionOption } from '@/components/page-layout-ad';
import { CopyLayoutDialog } from '@/components/page-layout';
import { LayoutEditor, type LayoutEditorHandle, type ZoomMode } from '@publix/layout-editor';
import { CTS_LAYOUT_FEATURES } from '@/lib/cts-layout-features';
import { ProofPrinterSelectDialog } from '@/components/printer-info';
import { useWorkspace } from '@/contexts/workspace-context';
import { AdEditorDialogProvider } from '@/contexts/ad-editor-dialog-context';
import { UnitProvider } from '@publix/layout-editor';
import { useEditorUidParamSync } from '@/hooks/use-editor-uid-param-sync';
import { SidebarAutoToggle } from '@/hooks/use-sidebar-auto-toggle';
import { fetchApi, ApiError, buildQueryString, getErrorMessage, createLogger } from '@publix/core';
import { setLock, clearLock, transitionLock, peekLock } from '@/lib/layout-lock';
import { formatPubDate } from '@/lib/utils';
import type { DocumentData, FrameData } from 'layout-element/react';
import { extractEditorMetadata, injectEditorMetadata, type EditorMetadata } from '@publix/layout-editor';
import { migrateLegacyEditorMetadata } from '@/lib/editor-metadata-legacy';
import { buildEditorPanels, buildDefaultSidebarTab, PageInfoProvider, type PageInfo } from '@/components/panels';
import { useAuth } from '@/stores/auth-store';
import type {
  EditionListResponse,
  EditionResponse,
  AdLayoutListResponse,
  AdRegionListResponse,
  AdInfoListResponse,
  AdLayoutResponse,
  AdLayoutOpenResponse,
  PrinterInfoListResponse,
} from '@publix/cts-dto';

const logger = createLogger('AdEditor');

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

/** 광고지면편집(role='ad') 사이드바 패널 조립 — info + page + 광고. */
const adEditorPanels = buildEditorPanels('ad');
const adEditorDefaultTab = buildDefaultSidebarTab('ad');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 문서 트리에서 광고프레임(role='ad') 하위에 배치된 광고의 UID(contentUid)를 추출한다.
 *
 * role='ad' 프레임 자신과 그 모든 자손 프레임를 DFS 순회하며, 가장 먼저 발견된
 * contentUid(광고 placegun이 기록한 Ad.uid)를 반환한다.
 * 여러 개라면 트리 순회상 첫 번째를 사용한다.
 * contentUid가 UUID 형식이 아니면 undefined를 반환한다.
 *
 * @param doc - 현재 문서 데이터
 * @returns 배치된 광고의 UID 또는 undefined
 *
 * @example
 * // page.children 안에 role='ad' 프레임가 있고 그 하위에 contentUid가 있으면:
 * const adUid = extractAdUid(pageData); // 'aaaa-bbbb-...'
 */
const extractAdUid = (page: DocumentData): string | undefined => {
  const findContentUidInFrame = (frame: FrameData): string | undefined => {
    if (frame.contentUid && UUID_PATTERN.test(frame.contentUid)) return frame.contentUid;
    if (Array.isArray(frame.children)) {
      for (const child of frame.children as FrameData[]) {
        const found = findContentUidInFrame(child);
        if (found) return found;
      }
    }
    return undefined;
  };

  const findAdFrameContentUid = (frames: FrameData[] | undefined): string | undefined => {
    if (!frames) return undefined;
    for (const frame of frames) {
      if (frame.role === 'ad') {
        const uid = findContentUidInFrame(frame);
        if (uid) return uid;
      }
      if (Array.isArray(frame.children)) {
        const nested = findAdFrameContentUid(frame.children as FrameData[]);
        if (nested) return nested;
      }
    }
    return undefined;
  };

  return findAdFrameContentUid(page.children);
};

export const Route = createFileRoute('/ad-editor/{-$uid}')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isAd } = context.auth.user ?? {};
    if (isAdmin !== true && isAd !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdEditorPage,
});

function AdEditorPage(): React.ReactElement {
  const { mediaUid } = useWorkspace();
  const { user } = useAuth();
  const { uid: urlUid } = Route.useParams();
  const navigate = useNavigate();
  const [pubDate, setPubDate] = React.useState<string>(today());

  // ── 편집 상태 (기존 $uid.tsx + index.tsx 흡수) ─────────────────────────
  const [editingUid, setEditingUid] = React.useState<string | null>(null);
  const [injectedPageData, setInjectedPageData] = React.useState<DocumentData | null>(null);
  const [editorMetadata, setEditorMetadata] = React.useState<EditorMetadata | undefined>(undefined);
  const [isDirty, setIsDirty] = React.useState(false);
  const [adLayout, setAdLayout] = React.useState<AdLayoutResponse | null>(null);
  const [pageStatus, setPageStatus] = React.useState<AdLayoutOpenResponse['status'] | null>(null);

  const isEditing = editingUid !== null;
  const isPressed = pageStatus === 'PRESS';

  const isClosingRef = React.useRef(false);

  /** editingUid의 최신값 미러 — 닫기 진행 중 다른 지면이 열렸는지 감지한다. */
  const editingUidRef = React.useRef<string | null>(editingUid);
  editingUidRef.current = editingUid;

  const editorRef = React.useRef<LayoutEditorHandle>(null);

  // ── 다이얼로그 / 목록 상태 ────────────────────────────────────────────
  const [openDialogOpen, setOpenDialogOpen] = React.useState(false);
  const [openDialogLoading, setOpenDialogLoading] = React.useState(false);
  const [openDialogError, setOpenDialogError] = React.useState<string | null>(null);
  const [pageLayouts, setPageLayouts] = React.useState<AdLayoutListResponse['items']>([]);
  const [editions, setEditions] = React.useState<EditionOption[]>([]);
  const [submitting] = React.useState(false);
  const [currentEditionUid, setCurrentEditionUid] = React.useState('');
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [allEditions, setAllEditions] = React.useState<EditionResponse[]>([]);
  const [setAdRegionDialogOpen, setSetAdRegionDialogOpen] = React.useState(false);
  const [setAdRegionItem, setSetAdRegionItem] = React.useState<AdLayoutListResponse['items'][number] | null>(null);
  const [adRegions, setAdRegions] = React.useState<AdRegionListResponse['items']>([]);
  const [adInfos, setAdInfos] = React.useState<AdInfoListResponse['items']>([]);
  const [setAdRegionSubmitting, setSetAdRegionSubmitting] = React.useState(false);

  const [confirmDialog, setConfirmDialog] = React.useState<{
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);

  const [hasProofPrinter, setHasProofPrinter] = React.useState(false);
  const [proofDialogOpen, setProofDialogOpen] = React.useState(false);

  const setPressedState = React.useCallback((pressed: boolean): void => {
    setPageStatus((prev) => (prev === null ? prev : (pressed ? 'PRESS' : 'EDIT')));
  }, []);

  // ── 지면 열기 / 닫기 / 전환 (프로그래밍적 lock 관리) ────────────────────
  /**
   * 지면을 연다. 기존 편집 중인 지면이 있으면 close API로 lock을 해제한 후
   * open API로 새 lock을 획득하고 편집 상태를 설정한다.
   *
   * @param uid - 열 광고 지면 uid
   * @returns 완료 시 resolve
   *
   * @example
   * // 지면 열기 다이얼로그에서 선택 시:
   * await openLayout('abc-123');
   */
  const openLayout = React.useCallback(async (uid: string): Promise<boolean> => {
    try {
      const current = peekLock();
      let openResult: AdLayoutOpenResponse | undefined;
      if (current && current.kind === 'ad-editor' && current.uid !== uid) {
        openResult = await transitionLock<AdLayoutOpenResponse>('ad-editor', current.uid, uid, '/ad-editor');
      } else {
        const res = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${uid}/open`, { method: 'POST' });
        if (res) setLock('ad-editor', uid, '/ad-editor');
        openResult = res;
      }
      const layoutResult = await fetchApi<AdLayoutResponse>(`/ad-editor/ad-layout/${uid}`);
      if (!openResult || !layoutResult) {
        throw new Error('광고 지면 열기에 실패했습니다.');
      }
      setEditingUid(uid);
      const pageData = openResult.pageData as DocumentData;
      const metadata = migrateLegacyEditorMetadata(extractEditorMetadata(openResult.pageData));
      setInjectedPageData(pageData);
      setEditorMetadata(metadata);
      setIsDirty(false);
      setAdLayout(layoutResult);
      setPageStatus(openResult.status);
      setCurrentEditionUid(layoutResult.editionUid);
      logger.debug('ad layout opened', { uid, status: openResult.status });
      return true;
    } catch (err) {
      logger.error('Failed to open ad layout', { uid, error: err });
      toast.add({ type: 'error', description: getErrorMessage(err, '광고 지면을 불러올 수 없습니다.') });
      return false;
    }
  }, []);

  /**
   * 지면을 닫는다. close API를 호출하고 lock을 해제한 후 편집 상태를 초기화한다.
   *
   * @param layoutUid - 닫을 광고 지면 uid
   * @returns 완료 시 resolve
   */
  const closeLayout = React.useCallback(async (layoutUid: string): Promise<void> => {
    try {
      await fetchApi(`/ad-editor/ad-layout/${layoutUid}/close`, { method: 'POST', keepalive: true });
    } catch (err) {
      logger.warn('Failed to close ad layout', { uid: layoutUid, error: err });
    }
  }, []);

  /**
   * 현재 편집 중인 지면을 닫고 인트로로 돌아간다.
   *
   * @returns 완료 시 resolve
   */
  const handleClose = React.useCallback(async (): Promise<void> => {
    if (!editingUid) return;
    const uid = editingUid;
    isClosingRef.current = true;
    try {
      await closeLayout(uid);
      // 닫기 진행 중 다른 지면이 열렸으면 새 편집 상태를 보존한다 —
      // 초기화가 새 지면을 지우고 lock B를 누수시키는 것을 방지한다.
      if (editingUidRef.current !== uid) return;
      clearLock('ad-editor', uid);
      setEditingUid(null);
      setInjectedPageData(null);
      setEditorMetadata(undefined);
      setIsDirty(false);
      setAdLayout(null);
      setPageStatus(null);
      setCurrentEditionUid('');
    } finally {
      // 닫기 우회 플래그를 복원한다 — true로 남으면 이후 편집 세션의
      // dirty 가드(confirmIfDirty, useBlocker)가 영구적으로 비활성화된다.
      isClosingRef.current = false;
    }
  }, [editingUid, closeLayout]);

  // ── URL optional path param ↔ 편집 상태 동기화 ─────────────────────────
  // state(editingUid)가 원천이고 URL은 mirror + deep link 진입점이다.
  // 동작 원리와 remount 회피 근거는 useEditorUidParamSync JSDoc 참조.
  /**
   * 편집 중 지면 uid를 URL(optional path param)에 반영하거나 제거한다.
   *
   * @param uid - URL에 반영할 지면 uid. `null`이면 bare 경로(`/ad-editor`)로 되돌린다
   * @returns void — navigate는 fire-and-forget이다
   */
  const syncUrl = React.useCallback((uid: string | null): void => {
    void navigate({ to: '/ad-editor/{-$uid}', params: { uid: uid ?? undefined }, replace: true });
  }, [navigate]);

  /**
   * URL 기반 open이 완료되기 전에 라우트를 떠난 경우, 획득된 lock을 반납한다.
   *
   * @param uid - open이 완료된 지면 uid
   * @returns void — close API는 fire-and-forget이다
   */
  const handleAbandonedOpen = React.useCallback((uid: string): void => {
    void closeLayout(uid);
    clearLock('ad-editor', uid);
  }, [closeLayout]);

  const { isSyncing } = useEditorUidParamSync({
    urlUid,
    editingUid,
    openLayout,
    closeLayout: handleClose,
    mirrorToUrl: syncUrl,
    onAbandonedOpen: handleAbandonedOpen,
  });

  /**
   * 열린 광고 지면의 매체에 지정된 교정프린터(사용중) 존재 여부를 조회한다.
   * 교정프린터가 없으면 사이드바의 교정출력 항목과 분리선을 숨긴다.
   *
   * @example
   * // 광고 지면 열기(adLayout 설정) 시 자동 실행:
   * // GET /code/printer-info?mediaUid=...&isUse=true → items.length > 0
   */
  React.useEffect(() => {
    const mediaUidOfLayout = adLayout?.mediaUid;
    if (!mediaUidOfLayout) {
      setHasProofPrinter(false);
      return;
    }
    let cancelled = false;
    void (async (): Promise<void> => {
      try {
        const result = await fetchApi<PrinterInfoListResponse>(
          `/code/printer-info${buildQueryString({ mediaUid: mediaUidOfLayout, isUse: true })}`,
        );
        if (!cancelled) {
          setHasProofPrinter((result?.items.length ?? 0) > 0);
        }
      } catch (err) {
        logger.warn('Failed to load proof printers', { mediaUid: mediaUidOfLayout, error: err });
        if (!cancelled) setHasProofPrinter(false);
      }
    })();
    return (): void => {
      cancelled = true;
    };
  }, [adLayout?.mediaUid]);

  // ── 저장 / 강판 / 강판해제 / 개판 ──────────────────────────────────────
  const handleDirtyChange = React.useCallback((): void => {
    if (!isPressed) setIsDirty(true);
  }, [isPressed]);

  const applyOpenResult = React.useCallback((result: AdLayoutOpenResponse): void => {
    const data = result.pageData as DocumentData;
    setInjectedPageData(data);
    setIsDirty(false);
    setPageStatus(result.status);
  }, []);

  const handleSave = React.useCallback(async (): Promise<void> => {
    if (!editingUid) return;
    const data = editorRef.current?.getPageData();
    if (!data) return;
    const adUid = extractAdUid(data);
    const metadata = editorRef.current?.getEditorMetadata();
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${editingUid}/save`, {
        method: 'PUT',
        body: JSON.stringify({ pageData: metadata ? injectEditorMetadata(data, metadata) : data, ...(adUid ? { adUid } : {}) }),
      });
      if (result) {
        applyOpenResult(result);
        toast.add({ type: 'success', description: '저장되었습니다.' });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '저장에 실패했습니다.') });
    }
  }, [editingUid, applyOpenResult]);

  const handlePress = React.useCallback(async (): Promise<void> => {
    if (!editingUid) return;
    const data = editorRef.current?.getPageData();
    if (!data) return;
    const adUid = extractAdUid(data);
    const metadata = editorRef.current?.getEditorMetadata();
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${editingUid}/press`, {
        method: 'PUT',
        body: JSON.stringify({ pageData: metadata ? injectEditorMetadata(data, metadata) : data, ...(adUid ? { adUid } : {}) }),
      });
      if (result) {
        applyOpenResult(result);
        toast.add({ type: 'success', description: '강판되었습니다.' });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판에 실패했습니다.') });
    }
  }, [editingUid, applyOpenResult]);

  const handleUnpress = React.useCallback(async (): Promise<void> => {
    if (!editingUid) return;
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${editingUid}/unpress`, {
        method: 'PUT',
      });
      if (result) {
        applyOpenResult(result);
        toast.add({ type: 'success', description: '강판이 해제되었습니다.' });
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '강판 해제에 실패했습니다.') });
    }
  }, [editingUid, applyOpenResult]);

  const handleCopyToEdition = React.useCallback(async (targetEditionUid: string): Promise<void> => {
    if (!editingUid) return;
    const data = editorRef.current?.getPageData();
    if (!data) return;
    const metadata = editorRef.current?.getEditorMetadata();
    const prevUid = editingUid;
    try {
      const result = await fetchApi<AdLayoutOpenResponse>(`/ad-editor/ad-layout/${editingUid}/copy`, {
        method: 'POST',
        body: JSON.stringify({ editionUid: targetEditionUid, pageData: metadata ? injectEditorMetadata(data, metadata) : data }),
      });
      if (result?.uid) {
        const openResult = await transitionLock<AdLayoutOpenResponse>('ad-editor', prevUid, result.uid, '/ad-editor');
        const newLayout = await fetchApi<AdLayoutResponse>(`/ad-editor/ad-layout/${result.uid}`);
        setEditingUid(result.uid);
        if (openResult) {
          const openMetadata = migrateLegacyEditorMetadata(extractEditorMetadata(openResult.pageData));
          setInjectedPageData(openResult.pageData as DocumentData);
          setEditorMetadata(openMetadata);
          setIsDirty(false);
          setPageStatus(openResult.status);
        }
        if (newLayout) {
          setAdLayout(newLayout);
          setCurrentEditionUid(newLayout.editionUid);
        }
      }
    } catch (err) {
      toast.add({ type: 'error', description: getErrorMessage(err, '개판에 실패했습니다.') });
    }
  }, [editingUid]);

  // ── 사이드바 핸들러 ──────────────────────────────────────────────────
  const confirmIfDirty = React.useCallback(
    (title: string, description: string, onConfirm: () => void): boolean => {
      if (!isDirty || isClosingRef.current) return true;
      setConfirmDialog({ title, description, onConfirm: () => { onConfirm(); setConfirmDialog(null); } });
      return false;
    },
    [isDirty],
  );

  const handleSidebarClose = React.useCallback((): void => {
    if (!confirmIfDirty(
      '저장하지 않은 변경사항이 있습니다',
      '저장하지 않고 닫으면 변경사항이 손실됩니다.',
      () => { void handleClose(); },
    )) return;
    void handleClose();
  }, [confirmIfDirty, handleClose]);

  const handleSidebarSave = React.useCallback((): void => {
    setConfirmDialog({
      title: '저장',
      description: '현재 편집 중인 데이터를 저장합니다.',
      onConfirm: (): void => { void handleSave(); setConfirmDialog(null); },
    });
  }, [handleSave]);

  const handleSidebarPress = React.useCallback((): void => {
    setConfirmDialog({
      title: '강판',
      description: '현재 편집 중인 데이터를 저장하고 강판 상태로 변경합니다.',
      onConfirm: (): void => { void handlePress(); setConfirmDialog(null); },
    });
  }, [handlePress]);

  const handleSidebarUnpress = React.useCallback((): void => {
    setConfirmDialog({
      title: '강판 해제',
      description: '강판 상태를 해제합니다.',
      onConfirm: (): void => { void handleUnpress(); setConfirmDialog(null); },
    });
  }, [handleUnpress]);

  const handleSidebarCopy = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) return;
    try {
      const result = await fetchApi<EditionListResponse>(`/code/edition${buildQueryString({ mediaUid })}`);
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
    void handleCopyToEdition(targetEditionUid);
  }, [handleCopyToEdition]);

  const handleSidebarProof = React.useCallback((): void => {
    setProofDialogOpen(true);
  }, []);

  const handleProofConfirm = React.useCallback(
    async (printerUid: string): Promise<void> => {
      if (!editingUid) return;
      const data = editorRef.current?.getPageData();
      if (!data) return;
      const metadata = editorRef.current?.getEditorMetadata();
      try {
        await fetchApi(`/ad-editor/ad-layout/${editingUid}/proof`, {
          method: 'POST',
          body: JSON.stringify({ printerUid, pageData: metadata ? injectEditorMetadata(data, metadata) : data }),
        });
        toast.add({ type: 'success', description: '교정출력을 요청했습니다.' });
      } catch (err) {
        toast.add({ type: 'error', description: getErrorMessage(err, '교정출력 요청에 실패했습니다.') });
      }
    },
    [editingUid],
  );

  // ── 지면 열기 다이얼로그 ─────────────────────────────────────────────
  const lastLoadedPubDateRef = React.useRef<string>('');
  /**
   * 광고 지면 열기 다이얼로그를 열고 광고 지면 목록을 로드한다.
   *
   * @param overridePubDate - 명시적으로 조회할 게재일(YYYYMMDD). 생략 시 편집 중 지면의 pubDate, 없으면 state의 pubDate 사용.
   * @returns 완료 시 resolve
   *
   * @example
   * // 사이드바 "열기":
   * await handleOpenPage();
   * // 다이얼로그 게재일 변경(useEffect):
   * await handleOpenPage(pubDate);
   */
  const handleOpenPage = React.useCallback(async (overridePubDate?: string): Promise<void> => {
    if (!mediaUid) {
      toast.add({ type: 'error', description: '매체를 먼저 선택해주세요.' });
      return;
    }
    const queryPubDate = overridePubDate ?? adLayout?.pubDate ?? pubDate;
    if (adLayout && overridePubDate === undefined) {
      lastLoadedPubDateRef.current = queryPubDate;
      setPubDate(queryPubDate);
    }
    setOpenDialogLoading(true);
    setOpenDialogError(null);
    try {
      const qs = buildQueryString({ mediaUid, pubDate: queryPubDate });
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
      if (regionResult) setAdRegions(regionResult.items);
      if (adInfoResult) setAdInfos(adInfoResult.items);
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
  }, [mediaUid, pubDate, adLayout]);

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

  React.useEffect(() => {
    if (openDialogOpen && pubDate !== lastLoadedPubDateRef.current) {
      lastLoadedPubDateRef.current = pubDate;
      void handleOpenPage(pubDate);
    }
  }, [pubDate, openDialogOpen, handleOpenPage]);

  const handleSelectPage = React.useCallback((uid: string): void => {
    // deep link open이 진행 중이면 무시한다 (완료 후 다시 시도할 수 있다).
    if (!isEditing && isSyncing) return;
    const proceed = async (): Promise<void> => {
      const ok = await openLayout(uid);
      if (ok) setOpenDialogOpen(false);
    };
    if (!confirmIfDirty(
      '저장하지 않은 변경사항이 있습니다',
      '저장하지 않고 다른 지면을 열면 변경사항이 손실됩니다.',
      (): void => { void proceed(); },
    )) return;
    void proceed();
  }, [confirmIfDirty, isEditing, isSyncing, openLayout]);

  // ── 광고지역 설정 다이얼로그 ──────────────────────────────────────────
  const handleSetAdRegion = React.useCallback((item: AdLayoutListResponse['items'][number]): void => {
    setSetAdRegionItem(item);
    setSetAdRegionDialogOpen(true);
  }, []);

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

  // ── unsaved changes guard: in-app navigation + beforeunload 차단 ──────
  const ConfirmLeaveDialog = useUnsavedChangesGuard({ isDirty: !isPressed && isDirty, isClosingRef });

  // ── 사이드바 그룹 ─────────────────────────────────────────────────────
  const baseGroups: readonly NavGroup[] = [
    { items: [{ label: '열기', icon: FolderOpen, onClick: () => { void handleOpenPage(); } }] },
  ];

  const groups = React.useMemo<readonly NavGroup[]>(
    () => {
      if (!isEditing) return baseGroups;
      return [
        {
          items: [
            { label: '열기', icon: FolderOpen, onClick: () => { void handleOpenPage(); } },
            { label: '닫기', icon: X, onClick: handleSidebarClose },
          ],
        },
        { items: [{ label: '저장', icon: Save, onClick: handleSidebarSave }] },
        ...(hasProofPrinter ? [{ items: [{ label: '교정출력', icon: Printer, onClick: handleSidebarProof }] }] : []),
        {
          items: isPressed
            ? [{ label: '강판해제', icon: LockOpen, onClick: handleSidebarUnpress }]
            : [{ label: '강판', icon: Lock, onClick: handleSidebarPress }],
        },
        { items: [{ label: '개판', icon: LayoutGrid, onClick: handleSidebarCopy }] },
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isEditing, isPressed, hasProofPrinter, handleOpenPage, handleSidebarClose, handleSidebarSave, handleSidebarProof, handleSidebarPress, handleSidebarUnpress, handleSidebarCopy],
  );

  const pageInfo = React.useMemo<PageInfo | null>(() => {
    if (!adLayout) return null;
    return {
      mediaUid: adLayout.mediaUid,
      pubDate: adLayout.pubDate,
      page: adLayout.page,
      editionUid: adLayout.editionUid,
    };
  }, [adLayout]);

  const infoItems = React.useMemo(() => {
    if (!adLayout) return [];
    return [
      { label: '매체', value: adLayout.mediaName },
      { label: '게재일', value: formatPubDate(adLayout.pubDate) },
      { label: '면', value: String(adLayout.page) },
      { label: '섹션', value: `${adLayout.sectionName}${String(adLayout.sectionPage)}` },
      { label: '지역', value: adLayout.regionName },
      { label: '판', value: adLayout.editionName },
      { label: '면명', value: adLayout.pageName },
      { label: '광고지역', value: adLayout.adRegionName ?? '-' },
      { label: '광고규격', value: adLayout.adInfoName ?? '-' },
    ];
  }, [adLayout]);

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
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
            }}
          >
            <SidebarAutoToggle active={isEditing} />
            <AppShell
              roleLabel="광고편집"
              groups={groups}
              mediaSelector={<MediaSelector />}
            >
              {editingUid && adLayout && injectedPageData && pageInfo ? (
                <div className="flex h-full flex-col">
                  <div className="flex items-center gap-4 px-4 pb-2 text-sm">
                    {infoItems.map((item) => (
                      <div key={item.label} className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">{item.label}</span>
                        <span className="font-medium">{item.value}</span>
                      </div>
                    ))}
                  </div>
                  <div className="min-h-0 flex-1">
                    <PageInfoProvider value={pageInfo}>
                      <LayoutEditor
                        key={editingUid}
                        ref={editorRef}
                        initialPageData={injectedPageData}
                        onDirtyChange={handleDirtyChange}
                        role={isPressed ? 'viewer' : 'ad'}
                        initialZoomMode={editorMetadata?.zoom?.mode}
                        initialCustomZoom={editorMetadata?.zoom?.customZoom}
                        initialEditorMetadata={editorMetadata}
                        panels={adEditorPanels}
                        defaultSidebarTab={adEditorDefaultTab}
                        features={CTS_LAYOUT_FEATURES}
                      />
                    </PageInfoProvider>
                  </div>
                </div>
              ) : urlUid !== undefined && isSyncing ? (
                <div className="flex h-full flex-col items-center justify-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
                  <p className="text-sm text-muted-foreground">광고 지면을 불러오는 중입니다.</p>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Card className="w-full max-w-md">
                    <CardHeader className="text-center">
                      <CardTitle className="text-xl">광고 편집기</CardTitle>
                      <CardDescription>편집할 광고 지면을 열어주세요.</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <Button variant="outline" size="lg" className="w-full" onClick={(): void => { void handleOpenPage(); }}>
                        <FolderOpen className="size-4" />
                        광고 지면 열기
                      </Button>
                    </CardContent>
                  </Card>
                </div>
              )}
            </AppShell>

            <OpenAdLayoutDialog
              open={openDialogOpen}
              onOpenChange={setOpenDialogOpen}
              items={pageLayouts}
              loading={openDialogLoading}
              onSelectPage={handleSelectPage}
              onSetAdRegion={handleSetAdRegion}
              onUnlockPage={handleUnlockPage}
              editingUid={editingUid ?? ''}
              editions={editions}
              pubDate={pubDate}
              onPubDateChange={handleDialogPubDateChange}
              error={openDialogError}
              defaultEditionUid={adLayout?.editionUid}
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

            <ProofPrinterSelectDialog
              open={proofDialogOpen}
              onOpenChange={setProofDialogOpen}
              mediaUid={adLayout?.mediaUid ?? null}
              onConfirm={(printer): void => {
                setProofDialogOpen(false);
                void handleProofConfirm(printer.uid);
              }}
            />

            {ConfirmLeaveDialog}
          </AdEditorDialogProvider>
        </TooltipProvider>
      </SidebarProvider>
      </div>
    </UnitProvider>
  );
}