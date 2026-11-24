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
  type NavGroup,
} from '@publix/ui';
import { AppShell, MediaSelector } from '@/components/layout';
import { NewPageLayoutDialog, OpenPageLayoutDialog, CopyLayoutDialog, type NewPageLayoutFormData, type EditionOption } from '@/components/page-layout';
import { LayoutEditor, type LayoutAgentExecutor, type LayoutEditorHandle, type ZoomMode } from '@publix/layout-editor';
import { EditorResourceRegistry, applyStyleResources } from '@publix/layout-editor';
import { ProofPrinterSelectDialog } from '@/components/printer-info';
import { useWorkspace } from '@/contexts/workspace-context';
import { EditorDialogProvider } from '@/contexts/editor-dialog-context';
import { UnitProvider } from '@publix/layout-editor';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';
import { useEditorUidParamSync } from '@/hooks/use-editor-uid-param-sync';
import { SidebarAutoToggle } from '@/hooks/use-sidebar-auto-toggle';
import { fetchApi, ApiError, buildQueryString, getErrorMessage, createLogger } from '@publix/core';
import { setLock, clearLock, transitionLock, peekLock } from '@/lib/layout-lock';
import { formatPubDate } from '@/lib/utils';
import { shouldConnectLayoutSession } from '@publix/layout-editor';
import type { DocumentData, NamedStyleDefinition, CMYKColorSet } from 'layout-element/react';
import { ColorRegistry } from 'layout-element';
import { extractEditorMetadata, injectEditorMetadata, type EditorMetadata } from '@publix/layout-editor';
import { migrateLegacyEditorMetadata } from '@/lib/editor-metadata-legacy';
import { resolvePlaceGunItem } from '@/lib/place-gun-resolver';
import { buildCtsWebMcpTools } from '@/lib/cts-web-mcp-tools';
import {
  buildEditorPanels,
  buildDefaultSidebarTab,
  PageInfoProvider,
  savePagePatternForMedia,
  type PageInfo,
} from '@/components/panels';
import { useAuth } from '@/stores/auth-store';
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
  PageLayoutResponse,
  PageLayoutOpenResponse,
  PrinterInfoListResponse,
  PrinterInfoResponse,
} from '@publix/cts-dto';
import { MCP_LIMIT_DISABLED } from '@publix/cts-dto';

const logger = createLogger('Editor');


const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

/**
 * layout 세션 게이트웨이 WS URL을 해석한다. 원격 origin 배포는 env를,
 * 그 외에는 현재 위치 기반 기본값을 사용한다.
 *
 * @returns WebSocket URL (`wss://.../ws/layout` 또는 `ws://.../api/ws/layout`)
 */
const layoutSessionResolveWsUrl = (): string => {
  const origin = import.meta.env.VITE_API_ORIGIN || '';
  if (origin !== '') return `${origin.replace(/^http/, 'ws')}/ws/layout`;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/ws/layout`;
};

/** 지면편집(role='layout') 사이드바 패널 조립 — page/frame + 기사/화상/패턴/광고. */
const editorPanels = buildEditorPanels('layout');
const editorDefaultTab = buildDefaultSidebarTab('layout');

export const Route = createFileRoute('/editor/{-$uid}')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isEditor, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isEditor !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: EditorPage,
});

/**
 * 문서 데이터에 호스트의 현재 스타일·색 리소스를 재주입한다 (host-wins, §7.2·§7.3).
 *
 * 지면 JSON을 여는 모든 경로(openLayout·개판 handleCopyToEdition)가 공용으로
 * 호출해, 스타일 콤보의 단일 소스(`documentData.styles`)와 PDF 색 스냅샷이
 * 일관되게 주입되도록 한다. 세션 중 재주입은 없다 — 저장은 메모리의 문서를 그대로 직렬화한다.
 *
 * @param pageData - 재주입 대상 문서 데이터 (변이하지 않음)
 * @returns styles·colors가 기록된 새 문서 데이터
 * @throws 없음 — 로더 실패는 빈 목록으로 안전 폴백
 */
const injectHostStyleResources = async (pageData: DocumentData): Promise<DocumentData> => {
  const [presets, colorOptions] = await Promise.all([
    EditorResourceRegistry.loadStylePresets(),
    EditorResourceRegistry.loadColors(),
  ]);
  const styles: NamedStyleDefinition[] = presets.map((p) => ({
    name: p.name,
    ...(p.styleType === 'character' && { type: 'character' as const }),
    ...(p.sort !== undefined && { sort: p.sort }),
    textStyle: p.textStyle,
    ...(p.styleType !== 'character' && { paragraphStyle: p.paragraphStyle }),
  }));
  const colors: CMYKColorSet = Object.fromEntries(
    colorOptions.map((c) => [c.name, { c: c.cyan, m: c.magenta, y: c.yellow, k: c.black }]),
  );
  return applyStyleResources(pageData, styles, colors);
};

function EditorPage(): React.ReactElement {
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
  const [pageLayout, setPageLayout] = React.useState<PageLayoutResponse | null>(null);
  const [pageStatus, setPageStatus] = React.useState<PageLayoutOpenResponse['status'] | null>(null);

  const isEditing = editingUid !== null;
  const isPressed = pageStatus === 'PRESS';

  const isClosingRef = React.useRef(false);

  /** editingUid의 최신값 미러 — 닫기 진행 중 다른 지면이 열렸는지 감지한다. */
  const editingUidRef = React.useRef<string | null>(editingUid);
  editingUidRef.current = editingUid;

  const editorRef = React.useRef<LayoutEditorHandle>(null);

  // ── 다이얼로그 / 목록 상태 ────────────────────────────────────────────
  const [newDialogOpen, setNewDialogOpen] = React.useState(false);
  const [newDialogEditionUid, setNewDialogEditionUid] = React.useState('');
  const [openDialogOpen, setOpenDialogOpen] = React.useState(false);
  const [openDialogLoading, setOpenDialogLoading] = React.useState(false);
  const [openDialogError, setOpenDialogError] = React.useState<string | null>(null);
  const [pageLayouts, setPageLayouts] = React.useState<PageLayoutListResponse['items']>([]);
  const [editions, setEditions] = React.useState<EditionOption[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [currentEditionUid, setCurrentEditionUid] = React.useState('');
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);
  const [allEditions, setAllEditions] = React.useState<EditionResponse[]>([]);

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

  // ── 편집 중 스타일셋 실시간 반영 (탭 포커스 복귀/가시성) ──────────────────
  // 어드민(다른 탭/창)에서 스타일·색을 수정하고 편집 탭으로 돌아오면 이를 감지해
  // 비파괴로 재주입한다 (updateStyleResources — resetHistory/포커스/커서 보존).
  React.useEffect(() => {
    let cancelled = false;
    const reloadStyleResources = async (): Promise<void> => {
      if (cancelled || !editorRef.current) return;
      try {
        const [presets, colorOptions] = await Promise.all([
          EditorResourceRegistry.loadStylePresets(),
          EditorResourceRegistry.loadColors(),
        ]);
        if (cancelled) return;
        const styles: NamedStyleDefinition[] = presets.map((p) => ({
          name: p.name,
          ...(p.styleType === 'character' && { type: 'character' as const }),
          ...(p.sort !== undefined && { sort: p.sort }),
          textStyle: p.textStyle,
          ...(p.styleType !== 'character' && { paragraphStyle: p.paragraphStyle }),
        }));
        const colors: CMYKColorSet = Object.fromEntries(
          colorOptions.map((c) => [c.name, { c: c.cyan, m: c.magenta, y: c.yellow, k: c.black }]),
        );
        // :host 색 렌더링도 새 CMYK로 갱신한다 (로더의 meta 캐시로 무변경 시 재사용).
        await ColorRegistry.getInstance().init();
        editorRef.current?.updateStyleResources(styles, colors);
      } catch (err) {
        logger.warn('Failed to reload style resources', { error: err });
      }
    };
    const onFocus = (): void => { void reloadStyleResources(); };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') void reloadStyleResources();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // ── 지면 열기 / 닫기 / 전환 (프로그래밍적 lock 관리) ────────────────────
  /**
   * 지면을 연다. 기존 편집 중인 지면이 있으면 close API로 lock을 해제한 후
   * open API로 새 lock을 획득하고 편집 상태를 설정한다.
   *
   * @param uid - 열 지면 uid
   * @returns 완료 시 resolve
   *
   * @example
   * // 지면 열기 다이얼로그에서 선택 시:
   * await openLayout('abc-123');
   */
  const openLayout = React.useCallback(async (uid: string): Promise<boolean> => {
    try {
      const current = peekLock();
      let openResult: PageLayoutOpenResponse | undefined;
      if (current && current.kind === 'editor' && current.uid !== uid) {
        openResult = await transitionLock<PageLayoutOpenResponse>('editor', current.uid, uid, '/editor');
      } else {
        const res = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${uid}/open`, { method: 'POST' });
        if (res) setLock('editor', uid, '/editor');
        openResult = res;
      }
      const layoutResult = await fetchApi<PageLayoutResponse>(`/editor/page-layout/${uid}`);
      if (!openResult || !layoutResult) {
        throw new Error('지면 열기에 실패했습니다.');
      }
      setEditingUid(uid);
      const pageData = openResult.pageData as DocumentData;
      // host-wins 재주입(T8, §7.3): 로드 시 DB의 현재 스타일·색을 문서에 전면 기록한다.
      const injectedPageData = await injectHostStyleResources(pageData);
      const metadata = migrateLegacyEditorMetadata(extractEditorMetadata(openResult.pageData));
      setInjectedPageData(injectedPageData);
      setEditorMetadata(metadata);
      setIsDirty(false);
      setPageLayout(layoutResult);
      setPageStatus(openResult.status);
      setCurrentEditionUid(layoutResult.editionUid);
      logger.debug('page layout opened', { uid, status: openResult.status });
      return true;
    } catch (err) {
      logger.error('Failed to open page layout', { uid, error: err });
      toast.add({ type: 'error', description: getErrorMessage(err, '지면을 불러올 수 없습니다.') });
      return false;
    }
  }, []);

  /**
   * 지면을 닫는다. close API를 호출하고 lock을 해제한 후 편집 상태를 초기화한다.
   *
   * @param layoutUid - 닫을 지면 uid
   * @returns 완료 시 resolve
   */
  const closeLayout = React.useCallback(async (layoutUid: string): Promise<void> => {
    try {
      await fetchApi(`/editor/page-layout/${layoutUid}/close`, { method: 'POST', keepalive: true });
    } catch (err) {
      logger.warn('Failed to close page layout', { uid: layoutUid, error: err });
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
      clearLock('editor', uid);
      setEditingUid(null);
      setInjectedPageData(null);
      setEditorMetadata(undefined);
      setIsDirty(false);
      setPageLayout(null);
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
   * @param uid - URL에 반영할 지면 uid. `null`이면 bare 경로(`/editor`)로 되돌린다
   * @returns void — navigate는 fire-and-forget이다
   */
  const syncUrl = React.useCallback((uid: string | null): void => {
    void navigate({ to: '/editor/{-$uid}', params: { uid: uid ?? undefined }, replace: true });
  }, [navigate]);

  /**
   * URL 기반 open이 완료되기 전에 라우트를 떠난 경우, 획득된 lock을 반납한다.
   *
   * @param uid - open이 완료된 지면 uid
   * @returns void — close API는 fire-and-forget이다
   */
  const handleAbandonedOpen = React.useCallback((uid: string): void => {
    void closeLayout(uid);
    clearLock('editor', uid);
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
   * 열린 지면의 매체에 지정된 교정프린터(사용중) 존재 여부를 조회한다.
   * 교정프린터가 없으면 사이드바의 교정출력 항목과 분리선을 숨긴다.
   *
   * @example
   * // 지면 열기(pageLayout 설정) 시 자동 실행:
   * // GET /code/printer-info?mediaUid=...&isUse=true → items.length > 0
   */
  React.useEffect(() => {
    const mediaUidOfLayout = pageLayout?.mediaUid;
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
  }, [pageLayout?.mediaUid]);

  // ── 저장 / 강판 / 강판해제 / 개판 ──────────────────────────────────────
  const handleDirtyChange = React.useCallback((): void => {
    setIsDirty(true);
  }, []);

  const applyOpenResult = React.useCallback((result: PageLayoutOpenResponse): void => {
    const data = result.pageData as DocumentData;
    setInjectedPageData(data);
    setIsDirty(false);
    setPageStatus(result.status);
  }, []);

  const handleSave = React.useCallback(async (): Promise<void> => {
    if (!editingUid) return;
    const data = editorRef.current?.getPageData();
    if (!data) return;
    const metadata = editorRef.current?.getEditorMetadata();
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${editingUid}/save`, {
        method: 'PUT',
        body: JSON.stringify({ pageData: metadata ? injectEditorMetadata(data, metadata) : data }),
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
    const metadata = editorRef.current?.getEditorMetadata();
    try {
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${editingUid}/press`, {
        method: 'PUT',
        body: JSON.stringify({ pageData: metadata ? injectEditorMetadata(data, metadata) : data }),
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
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${editingUid}/unpress`, {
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
      const result = await fetchApi<PageLayoutOpenResponse>(`/editor/page-layout/${editingUid}/copy`, {
        method: 'POST',
        body: JSON.stringify({ editionUid: targetEditionUid, pageData: metadata ? injectEditorMetadata(data, metadata) : data }),
      });
      if (result?.uid) {
        const openResult = await transitionLock<PageLayoutOpenResponse>('editor', prevUid, result.uid, '/editor');
        const newLayout = await fetchApi<PageLayoutResponse>(`/editor/page-layout/${result.uid}`);
        setEditingUid(result.uid);
        if (openResult) {
          const openMetadata = migrateLegacyEditorMetadata(extractEditorMetadata(openResult.pageData));
          // 개판 후 새 지면을 열 때도 host-wins 재주입을 적용한다 — openLayout과
          // 동일한 단일 소스(`documentData.styles`/`colors`)를 보장한다 (§7.2).
          const injected = await injectHostStyleResources(openResult.pageData as DocumentData);
          setInjectedPageData(injected);
          setEditorMetadata(openMetadata);
          setIsDirty(false);
          setPageStatus(openResult.status);
        }
        if (newLayout) {
          setPageLayout(newLayout);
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
        await fetchApi(`/editor/page-layout/${editingUid}/proof`, {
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

  const handleCopyConfirm = React.useCallback((targetEditionUid: string): void => {
    setCopyDialogOpen(false);
    void handleCopyToEdition(targetEditionUid);
  }, [handleCopyToEdition]);

  // ── 새 지면 추가 / 지면 열기 다이얼로그 ───────────────────────────────
  const handleCreateNewPage = React.useCallback(async (editionUid?: string): Promise<void> => {
    if (!mediaUid) {
      toast.add({ type: 'error', description: '매체를 먼저 선택해주세요.' });
      return;
    }
    if (editionUid) setNewDialogEditionUid(editionUid);
    setNewDialogOpen(true);
  }, [mediaUid]);

  const lastLoadedPubDateRef = React.useRef<string>('');
  /**
   * 지면 열기 다이얼로그를 열고 지면 목록을 로드한다.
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
    const queryPubDate = overridePubDate ?? pageLayout?.pubDate ?? pubDate;
    if (pageLayout && overridePubDate === undefined) {
      lastLoadedPubDateRef.current = queryPubDate;
      setPubDate(queryPubDate);
    }
    setOpenDialogLoading(true);
    setOpenDialogError(null);
    try {
      const qs = buildQueryString({ mediaUid, pubDate: queryPubDate });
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
  }, [mediaUid, pubDate, pageLayout]);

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

  React.useEffect(() => {
    if (openDialogOpen && pubDate !== lastLoadedPubDateRef.current) {
      lastLoadedPubDateRef.current = pubDate;
      void handleOpenPage(pubDate);
    }
  }, [pubDate, openDialogOpen, handleOpenPage]);

  const handleSelectPage = React.useCallback(
    async (uid: string, planUid: string, editionUid: string): Promise<void> => {
      // deep link open이 진행 중이면 무시한다 (완료 후 다시 시도할 수 있다).
      if (!isEditing && isSyncing) return;
      const proceed = async (): Promise<void> => {
        if (uid) {
          const ok = await openLayout(uid);
          if (ok) setOpenDialogOpen(false);
          return;
        }
        // 새 지면 생성 후 open
        try {
          const created = await fetchApi<{ uid: string }>('/editor/page-layout', {
            method: 'POST',
            body: JSON.stringify({ planUid, editionUid }),
          });
          if (created?.uid) {
            const ok = await openLayout(created.uid);
            if (ok) setOpenDialogOpen(false);
          }
        } catch (err) {
          toast.add({
            type: 'error',
            description: err instanceof ApiError
              ? `지면 생성에 실패했습니다. (HTTP ${err.status})`
              : '지면 생성에 실패했습니다.',
          });
        }
      };

      if (!isDirty || isClosingRef.current) {
        await proceed();
        return;
      }
      setConfirmDialog({
        title: '저장하지 않은 변경사항이 있습니다',
        description: '저장하지 않고 다른 지면을 열면 변경사항이 손실됩니다.',
        onConfirm: (): void => { void proceed(); setConfirmDialog(null); },
      });
    },
    [isDirty, isEditing, isSyncing, openLayout],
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
        throw new Error(getErrorMessage(err, '면 추가에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  // ── unsaved changes guard: in-app navigation + beforeunload 차단 ──────
  const ConfirmLeaveDialog = useUnsavedChangesGuard({ isDirty, isClosingRef });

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
    [isEditing, isPressed, hasProofPrinter, handleCreateNewPage, handleOpenPage, handleSidebarClose, handleSidebarSave, handleSidebarProof, handleSidebarPress, handleSidebarUnpress, handleSidebarCopy],
  );

  const pageInfo = React.useMemo<PageInfo | null>(() => {
    if (!pageLayout) return null;
    return {
      mediaUid: pageLayout.mediaUid,
      pubDate: pageLayout.pubDate,
      page: pageLayout.page,
      editionUid: pageLayout.editionUid,
      regionUid: pageLayout.regionUid,
    };
  }, [pageLayout]);

  const infoItems = React.useMemo(() => {
    if (!pageLayout) return [];
    return [
      { label: '매체', value: pageLayout.mediaName },
      { label: '게재일', value: formatPubDate(pageLayout.pubDate) },
      { label: '면', value: String(pageLayout.page) },
      { label: '섹션', value: `${pageLayout.sectionName}${String(pageLayout.sectionPage)}` },
      { label: '지역', value: pageLayout.regionName },
      { label: '판', value: pageLayout.editionName },
      { label: '면명', value: pageLayout.pageName },
    ];
  }, [pageLayout]);

  const webMcpExtraTools = React.useMemo(() => {
    if (!pageLayout) return undefined;
    return (executor: LayoutAgentExecutor) => buildCtsWebMcpTools({ pageLayout, executor });
  }, [pageLayout]);

  return (
    <UnitProvider companyUid={user?.companyUid ?? ''}>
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
            }}
          >
            <SidebarAutoToggle active={isEditing} />
            <AppShell
              roleLabel="지면편집"
              groups={groups}
              mediaSelector={<MediaSelector />}
            >
              {editingUid && pageLayout && injectedPageData && pageInfo ? (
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
                        role={isPressed ? 'viewer' : 'layout'}
                        onSavePattern={(req): Promise<void> => savePagePatternForMedia(pageLayout.mediaUid, req)}
                        initialZoomMode={editorMetadata?.zoom?.mode}
                        initialCustomZoom={editorMetadata?.zoom?.customZoom}
                        initialEditorMetadata={editorMetadata}
                        panels={editorPanels}
                        defaultSidebarTab={editorDefaultTab}
                        resolvePlaceGunItem={resolvePlaceGunItem}
                        webMcpEnabled={!isPressed}
                        {...(webMcpExtraTools !== undefined && { webMcpExtraTools })}
                        {...(shouldConnectLayoutSession(isPressed, user?.mcpLimit !== MCP_LIMIT_DISABLED)
                          ? { layoutSessionLayoutUid: editingUid, layoutSessionResolveWsUrl }
                          : {})}
                      />
                    </PageInfoProvider>
                  </div>
                </div>
              ) : urlUid !== undefined && isSyncing ? (
                <div className="flex h-full flex-col items-center justify-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
                  <p className="text-sm text-muted-foreground">지면을 불러오는 중입니다.</p>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Card className="w-full max-w-md">
                    <CardHeader className="text-center">
                      <CardTitle className="text-xl">지면 편집기</CardTitle>
                      <CardDescription>편집할 지면을 열어주세요.</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <Button variant="outline" size="lg" className="w-full" onClick={(): void => { void handleOpenPage(); }}>
                        <FolderOpen className="size-4" />
                        지면 열기
                      </Button>
                    </CardContent>
                  </Card>
                </div>
              )}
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
                const result = await fetchApi<EditionListResponse>(`/code/edition${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadSections={async (): Promise<SectionListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<SectionListResponse>(`/code/section${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadRegions={async (): Promise<RegionListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<RegionListResponse>(`/code/region${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadPageStructs={async (): Promise<PageStructListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageStructListResponse>(`/code/page-struct${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadPageHeaders={async (): Promise<PageHeaderListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageHeaderListResponse>(`/code/page-header${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadPageTemplates={async (): Promise<PageTemplateListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageTemplateListResponse>(`/code/page-template${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadAdInfos={async (): Promise<AdInfoListResponse['items']> => {
                if (!mediaUid) return [];
                const result = await fetchApi<AdInfoListResponse>(`/code/ad-info${buildQueryString({ mediaUid })}`);
                return result?.items ?? [];
              }}
              onLoadPageNames={async (): Promise<string[]> => {
                if (!mediaUid) return [];
                const result = await fetchApi<PageListResponse>(`/code/page${buildQueryString({ mediaUid })}`);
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
              onCreateNewPage={(editionUid): void => { void handleCreateNewPage(editionUid); }}
              onUnlockPage={handleUnlockPage}
              editingUid={editingUid ?? ''}
              pubDate={pubDate}
              onPubDateChange={handleDialogPubDateChange}
              error={openDialogError}
              defaultEditionUid={pageLayout?.editionUid}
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
              mediaUid={pageLayout?.mediaUid ?? null}
              onConfirm={(printer): void => {
                setProofDialogOpen(false);
                void handleProofConfirm(printer.uid);
              }}
            />

            {ConfirmLeaveDialog}
          </EditorDialogProvider>
        </TooltipProvider>
      </SidebarProvider>
      </div>
    </UnitProvider>
  );
}