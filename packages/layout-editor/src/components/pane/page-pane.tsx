import * as React from 'react';
import { createPortal } from 'react-dom';
import { Button, cn, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@publix/ui';
import { Minus, Plus, Settings2 } from 'lucide-react';
import type { MasterPageData } from 'layout-element/react';
import { useEditorFeatures } from '../features/features-context';
import {
  PAGE_FOCUS_MODE_OPTIONS,
  buildPageStripRows,
  type PageFocusMode,
  type PageListItem,
  type PageStripCell,
} from '../page/page-focus';
import { EditorContextMenu } from '../context-menu/editor-context-menu';
import type { ContextMenuItemDescriptor } from '../context-menu/context-menu';

/** 스트립 셀(미니 페이지)의 고정 폭(px). 높이는 페이지 종횡비로 계산한다. */
const CELL_WIDTH_PX = 33;

/** 포인터 드래그 시작 임계값(px) — 편집기 클릭/드래그 판정 관례. */
const PAGE_DRAG_THRESHOLD_PX = 3;

/** 커서 추적 프리뷰를 포인터에서 띄우는 오프셋(px) — 카드가 커서를 가리지 않게 한다. */
const DRAG_PREVIEW_OFFSET_PX = 10;

export type PagePaneProps = {
  /** 페이지 목록 (문서 순서, 종횡비 포함). */
  pages: PageListItem[];
  /** 스프레드 구성 페이지 수 (문서 spreadPages). */
  spreadPages: number;
  /** 첫 페이지 시작 방향 (문서 pageStart). */
  pageStart: 'left' | 'right';
  /** 펼침면 구성 페이지 수 변경 핸들러 — 문서 spreadPages를 갱신한다. */
  onSpreadPagesChange: (spreadPages: number) => void;
  /** 출력 모드 (문서 outputMode — 단일 소스, T10). */
  outputMode: 'pages' | 'spreads';
  /** 출력 모드 변경 핸들러 — 문서 outputMode를 갱신한다. */
  onOutputModeChange: (mode: 'pages' | 'spreads') => void;
  /** 빈 슬롯(ghost) 셀의 종횡비(h/w). 문서 기준 크기에서 계산해 전달한다. */
  ghostAspect: number;
  /** 포커스 페이지 id. */
  activePageId: string | null;
  /** 다중 선택된 페이지 id 목록. */
  selectedPageIds: ReadonlyArray<string>;
  /** 현재 추적 방식. */
  mode: PageFocusMode;
  /** 추적 방식 변경 핸들러. */
  onModeChange: (mode: PageFocusMode) => void;
  /** 셀 클릭 핸들러 — 수정자(Ctrl/Shift) 해석은 호스트가 수행한다. */
  onPageClick: (pageId: string, modifiers: { ctrl: boolean; shift: boolean }) => void;
  /** 셀 더블클릭(화면 이동) 핸들러. */
  onPageDoubleClick: (pageId: string) => void;
  /** 페이지 추가 사양 다이얼로그 열기 핸들러. */
  onAddPage?: () => void;
  /** 선택된 페이지 제거 요청 핸들러 — 실제 제거·확인 다이얼로그는 호스트가 담당한다. */
  onRemovePages?: (pageIds: string[]) => void;
  /** 단일 페이지 드래그 드롭 확정 핸들러 — 전체 id 순서와 드래그된 페이지 id를 전달한다. */
  onReorderPages?: (orderedPageIds: string[], draggedPageId: string) => void;
  /** 단일 페이지 면 번호 수정 다이얼로그 열기 핸들러 (우클릭 메뉴에서 호출). */
  onEditPageNumber?: (pageId: string) => void;
  /** 선택된 페이지들의 규격(용지 크기·여백·도련) 설정 다이얼로그 열기 핸들러. */
  onEditPageSpec?: (pageIds: string[]) => void;
  /** 문서 규격 설정 다이얼로그 열기 핸들러. */
  onEditDocumentSpec?: () => void;
  /** 문서의 마스터 페이지 목록 */
  masters?: ReadonlyArray<MasterPageData>;
  /** 현재 마스터 편집 중인 마스터 ID (없으면 null) */
  editingMasterId?: string | null;
  /** 마스터 편집 모드 진입 핸들러 */
  onEnterMasterEdit?: (masterId: string) => void;
  /** 새 마스터 생성 다이얼로그 열기 핸들러 */
  onCreateMaster?: () => void;
  /** 마스터 복제 핸들러 */
  onDuplicateMaster?: (masterId: string) => void;
  /** 마스터 옵션 수정 다이얼로그 열기 핸들러 */
  onEditMasterOptions?: (masterId: string) => void;
  /** 마스터 페이지 규격(용지 크기·여백·도련) 설정 다이얼로그 열기 핸들러 */
  onEditMasterSpec?: (masterId: string) => void;
  /** 마스터 삭제 핸들러 */
  onDeleteMaster?: (masterId: string) => void;
  /** 마스터를 지정된 페이지들에 적용/해제(null)하는 핸들러 */
  onApplyMasterToPages?: (pageIds: string[], masterId: string | null) => void;
  /** 마스터 로컬 수정(Override) 초기화 핸들러 */
  onResetMasterOverrides?: (pageIds: string[]) => void;
  /** 페이지의 모든 마스터 항목 잠금 해제 핸들러 */
  onOverrideAllMasterFrames?: (pageIds: string[]) => void;
  /** 내용 유지한 채 마스터 레이아웃 재적용 핸들러 */
  onReapplyMasterLayout?: (pageIds: string[]) => void;
  /** 페이지 내 모든 Override 프레임 마스터 연결 분리 핸들러 */
  onDetachAllMasterFrames?: (pageIds: string[]) => void;
  /** 연속 페이지 Primary Text Frame 스레드 연결 핸들러 */
  onConnectPrimaryTextFlow?: (pageIds: string[]) => void;
  /** 페이지별 잠금 해제 가능 항목 보유 여부 맵 */
  pageOverridableMap?: ReadonlyMap<string, boolean>;
  /** 페이지별 로컬 Override 보유 여부 맵 */
  pageOverriddenMap?: ReadonlyMap<string, boolean>;
};

/** 셀 클릭 수정자 — InDesign Pages panel 관례(클릭 단일 선택, Ctrl 토글, Shift 범위). */
type CellModifiers = { ctrl: boolean; shift: boolean };

/** 드롭 삽입선 히트 — `position`은 셀 왼쪽(before)/오른쪽(after) 삽입. */
type PageDropHit = { pageId: string; position: 'before' | 'after' };

/**
 * 셀 하나(미니 페이지 또는 ghost 슬롯)를 그린다.
 *
 * 페이지 셀은 실제 종횡비(width/height)를 반영하고, ghost는 문서 기준
 * 종횡비를 사용한다. 포커스(활성)는 채움, 다중 선택은 테두리 강조로
 * 구분한다. 드래그 중에는 삽입선(`dropIndicator`)을 셀 좌/우 가장자리에
 * 표시한다.
 *
 * 삽입선 색 계약: 삽입선은 `foreground` — 포커스(`bg-primary`)와 색을
 * 분리하고, halo(`var(--background)`)로 primary 채움 위에서도 윤곽을
 * 유지한다. `bg-primary`(포커스 중복)·`destructive`(삭제 의미) 사용 금지.
 *
 * @param props.cell - 페이지 항목. null이면 ghost 슬롯
 * @param props.active - 포커스 페이지 여부
 * @param props.selected - 다중 선택 여부
 * @param props.dragging - 이 셀이 현재 드래그 소스인지 (면 번호만 흐리게 표시)
 * @param props.aspect - ghost 셀 종횡비(h/w)
 * @param props.onClick - 셀 클릭
 * @param props.onDoubleClick - 셀 더블클릭
 * @param props.onPointerDown - 셀 포인터 다운 (드래그 시작)
 * @param props.dropIndicator - 드래그 삽입선 위치 (없으면 null)
 * @param props.registerRef - 셀 DOM 요소 등록
 * @param props.ghostKey - ghost 셀의 고유 키(드롭 위치 계산용)
 * @param props.registerGhostRef - ghost 셀 DOM 요소 등록
 * @returns 셀 요소
 */
const PageCell = ({
  cell,
  active,
  selected,
  dragging,
  aspect,
  ghostKey,
  onClick,
  onDoubleClick,
  onPointerDown,
  onContextMenu,
  onMasterDrop,
  dropIndicator,
  registerRef,
  registerGhostRef,
}: {
  cell: PageStripCell;
  active: boolean;
  selected: boolean;
  dragging: boolean;
  aspect: number;
  ghostKey: string;
  onClick: (modifiers: CellModifiers) => void;
  onDoubleClick: () => void;
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onMasterDrop?: (masterId: string | null) => void;
  dropIndicator: 'before' | 'after' | null;
  registerRef: (pageId: string, element: HTMLButtonElement | null) => void;
  registerGhostRef: (key: string, element: HTMLDivElement | null) => void;
}): React.ReactElement | null => {
  const [masterDragOver, setMasterDragOver] = React.useState(false);
  if (cell === null) {
    const height = Math.max(1, CELL_WIDTH_PX * aspect);
    return (
      <div
        aria-hidden
        ref={(element): void => registerGhostRef(ghostKey, element)}
        className="rounded-none border border-dashed border-muted-foreground/30 bg-transparent"
        style={{ width: `${CELL_WIDTH_PX}px`, height: `${height}px` }}
      />
    );
  }
  const height = Math.max(1, CELL_WIDTH_PX * (cell.height / cell.width));
  const titleText = cell.sectionName
    ? `${cell.pageNumber}면 (${cell.sectionName}) — 클릭: 선택, 더블클릭: 화면 이동`
    : `${cell.pageNumber}면 — 클릭: 선택, 더블클릭: 화면 이동`;
  return (
    <button
      type="button"
      ref={(element): void => registerRef(cell.id, element)}
      data-page-id={cell.id}
      title={titleText}
      onPointerDown={onPointerDown}
      onClick={(event): void => onClick({ ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey })}
      onDoubleClick={(): void => onDoubleClick()}
      onContextMenu={onContextMenu}
      onDragOver={(event) => {
        if (!onMasterDrop) return;
        if (event.dataTransfer.types.includes('application/x-publix-master-id')) {
          event.preventDefault();
          setMasterDragOver(true);
        }
      }}
      onDragLeave={() => setMasterDragOver(false)}
      onDrop={(event) => {
        setMasterDragOver(false);
        if (!onMasterDrop) return;
        if (event.dataTransfer.types.includes('application/x-publix-master-id')) {
          event.preventDefault();
          const droppedMasterId = event.dataTransfer.getData('application/x-publix-master-id');
          onMasterDrop(droppedMasterId.length > 0 ? droppedMasterId : null);
        }
      }}
      className={cn(
        'relative rounded-none p-0 focus-visible:outline-1 focus-visible:outline-ring',
        masterDragOver && 'ring-2 ring-indigo-500',
      )}
    >
      {/* 삽입선 = foreground(포커스 bg-primary와 분리) + halo(var(--background))로 윤곽 유지 — 계약 상세는 PageCell JSDoc. */}
      {dropIndicator !== null && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-0 z-10 w-[3px] rounded-full bg-foreground',
            'shadow-[0_0_0_1.5px_var(--background)]',
            dropIndicator === 'before' ? 'left-0' : 'right-0',
          )}
        />
      )}
      <span
        className={cn(
          'relative flex items-center justify-center text-[10px] leading-none font-medium tabular-nums transition-colors',
          active
            ? 'border border-primary bg-primary text-primary-foreground'
            : selected
              ? 'border border-primary bg-primary/15 text-foreground'
              : 'border border-border bg-background text-foreground hover:bg-muted',
          dragging && 'opacity-40',
        )}
        style={{ width: `${CELL_WIDTH_PX}px`, height: `${height}px` }}
      >
        {cell.masterPrefix && (
          <span
            data-testid="page-master-badge"
            className="pointer-events-none absolute top-0.5 left-0.5 text-[8px] font-bold leading-none opacity-80"
          >
            {cell.masterPrefix}
          </span>
        )}
        {cell.sectionName && (
          <span
            data-testid="page-section-marker"
            className="pointer-events-none absolute top-0.5 right-0.5 text-[8px] leading-none text-indigo-500"
          >
            §
          </span>
        )}
        {cell.pageNumber}
      </span>
    </button>
  );
};

/**
 * 페이지 패널 — 우측 사이드바의 문서 구조 탭.
 *
 * - 스프레드 스트립: 문서의 실제 페이지 배치(spreadPages·pageStart 기반,
 *   문서 요소 `_layoutPageOrder` 컨벤션과 동일)로 행을 구성하고 페이지
 *   종횡비를 미니 셀에 반영한다. 빈 슬롯은 ghost로 표시한다 (InDesign
 *   Pages panel 배치).
 * - 선택: 클릭 단일 선택, Ctrl/Cmd+클릭 토글, Shift+클릭 범위 선택.
 *   더블클릭 = 포커스 + 해당 페이지로 화면 이동.
 * - 페이지 포커스 추적 방식 콤보박스 (자동/선택/조작/보기/수동).
 * - 펼침면 구성 페이지 수 선택(단면/2면/3면/4면) — 문서 spreadPages를
 *   변경하여 스트립과 편집영역 배치가 함께 갱신된다.
 * - 헤더 액션: 페이지 추가(Plus)·제거(Minus). 셀 우클릭 메뉴: 추가·삭제·번호 수정.
 * - 단일 페이지 드래그 순서변경(v1): 포인터 이동 ≥3px에서 드래그
 *   모드로 진입하며, 드래그 중에는 커서 추적 프리뷰(`dragPreview`)·소스 셀
 *   dim·삽입선(= `foreground`)만 표시하고 데이터·핸들러는 호출하지 않는다.
 *   드롭 확정 시 전체 id 순서를 {@link PagePaneProps.onReorderPages}로
 *   전달한다. 다중 선택 드래그는 지원하지 않는다.
 * - ghost는 빈 스프레드 슬롯(`ghostRefs`·`ghostKey`), dragPreview는 드래그 중
 *   커서를 따라다니는 미니 카드다 — 서로 무관한 개념이다.
 *
 * @param props - {@link PagePaneProps}
 * @returns 페이지 패널 요소
 *
 * @example
 * <PagePane
 *   pages={focus.pages}
 *   spreadPages={doc.spreadPages ?? 1}
 *   pageStart={doc.pageStart ?? 'right'}
 *   onSpreadPagesChange={(value) => { doc.spreadPages = value; }}
 *   ghostAspect={doc.height / doc.width}
 *   activePageId={focus.activePageId}
 *   selectedPageIds={focus.selectedPageIds}
 *   mode={focus.mode}
 *   onModeChange={focus.setMode}
 *   onPageClick={handlePageCellClick}
 *   onPageDoubleClick={(id) => { focus.focusPage(id); focus.revealPage(id); }}
 *   onAddPage={() => setPageAddOpen(true)}
 *   onRemovePages={requestRemovePages}
 *   onReorderPages={handleReorderPages}
 *   onEditPageNumber={(id) => openPageNumberDialog(id)}
 * />
 */
export const PagePane = ({
  pages,
  spreadPages,
  pageStart,
  onSpreadPagesChange,
  outputMode,
  onOutputModeChange,
  ghostAspect,
  activePageId,
  selectedPageIds,
  mode,
  onModeChange,
  onPageClick,
  onPageDoubleClick,
  onAddPage,
  onRemovePages,
  onReorderPages,
  onEditPageNumber,
  onEditPageSpec,
  onEditDocumentSpec,
  masters = [],
  editingMasterId = null,
  onEnterMasterEdit,
  onCreateMaster,
  onDuplicateMaster,
  onEditMasterOptions,
  onEditMasterSpec,
  onDeleteMaster,
  onApplyMasterToPages,
  onResetMasterOverrides,
  onOverrideAllMasterFrames,
  onReapplyMasterLayout,
  onDetachAllMasterFrames,
  onConnectPrimaryTextFlow,
  pageOverridableMap,
  pageOverriddenMap,
}: PagePaneProps): React.ReactElement => {
  const { masterPages: masterPagesEnabled } = useEditorFeatures();
  const [masterContextMenu, setMasterContextMenu] = React.useState<{ masterId: string; x: number; y: number } | null>(null);
  const modeItems = React.useMemo(
    () => PAGE_FOCUS_MODE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
    [],
  );
  const modeDescription = PAGE_FOCUS_MODE_OPTIONS.find((option) => option.value === mode)?.description;
  const rows = React.useMemo(
    () => buildPageStripRows(pages, spreadPages, pageStart),
    [pages, spreadPages, pageStart],
  );
  const spreadItems = React.useMemo(() => {
    const current = Math.max(1, Math.floor(spreadPages));
    const values = [1, 2, 3, 4];
    if (!values.includes(current)) values.push(current);
    return values
      .sort((a, b) => a - b)
      .map((value) => ({ value: String(value), label: value === 1 ? '단면' : `${value}면` }));
  }, [spreadPages]);

  const outputModeItems = React.useMemo(
    () => [
      { value: 'pages', label: '면 단위' },
      { value: 'spreads', label: '스프레드' },
    ],
    [],
  );

  const rootRef = React.useRef<HTMLDivElement>(null);

  // ── 드래그 상태 (로컬 프리뷰만 — 데이터/핸들러 호출 없음) ─────────────
  const [dragPageId, setDragPageId] = React.useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = React.useState<PageDropHit | null>(null);
  const [dragPreview, setDragPreview] = React.useState<PageListItem | null>(null);
  const dragPageIdRef = React.useRef<string | null>(null);
  const dropIndicatorRef = React.useRef<PageDropHit | null>(null);
  const dragPreviewRef = React.useRef<HTMLDivElement | null>(null);
  const dragPointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = React.useRef(false);
  const cellRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const ghostRefs = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const dragCleanupRef = React.useRef<(() => void) | null>(null);
  const pagesRef = React.useRef<PageListItem[]>(pages);
  pagesRef.current = pages;
  const rowsRef = React.useRef<Array<Array<PageStripCell>>>(rows);
  rowsRef.current = rows;

  const registerRef = React.useCallback((pageId: string, element: HTMLButtonElement | null): void => {
    if (element === null) cellRefs.current.delete(pageId);
    else cellRefs.current.set(pageId, element);
  }, []);

  const registerGhostRef = React.useCallback((key: string, element: HTMLDivElement | null): void => {
    if (element === null) ghostRefs.current.delete(key);
    else ghostRefs.current.set(key, element);
  }, []);

  /**
   * 커서 추적 프리뷰를 포인터 좌표(+오프셋)로 옮긴다.
   *
   * React 상태를 거치지 않고 DOM 노드의 `transform`을 직접 갱신하므로
   * pointermove마다 재렌더가 발생하지 않는다.
   *
   * @param x - 포인터 clientX(px)
   * @param y - 포인터 clientY(px)
   * @returns 없음
   * @throws 없음 — 프리뷰가 아직 마운트되지 않았으면 아무것도 하지 않는다
   */
  const applyDragPreviewPosition = React.useCallback((x: number, y: number): void => {
    const element = dragPreviewRef.current;
    if (element === null) return;
    element.style.transform = `translate3d(${x + DRAG_PREVIEW_OFFSET_PX}px, ${y + DRAG_PREVIEW_OFFSET_PX}px, 0)`;
  }, []);

  // 상태 설정과 같은 틱에는 프리뷰 ref가 아직 없으므로, 마운트 직후(paint 전)
  // 최신 포인터 좌표를 적용해 카드가 (0,0)에서 한 프레임 보이지 않게 한다.
  React.useLayoutEffect(() => {
    const pointer = dragPointerRef.current;
    if (dragPreview === null || pointer === null) return;
    applyDragPreviewPosition(pointer.x, pointer.y);
  }, [dragPreview, applyDragPreviewPosition]);

  React.useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  /**
   * 단일 페이지 드래그 시작 — 이동 임계값(≥3px) 이후 드래그 모드로 진입한다.
   *
   * 드래그 중에는 {@link dragPageId}/{@link dropIndicator}/{@link dragPreview}만
   * 갱신해 소스 dim·삽입선·커서 추적 프리뷰를 표시하고, 데이터·핸들러는
   * 건드리지 않는다. pointerup에서 전체 id 순서를 계산해
   * {@link PagePaneProps.onReorderPages}에 전달하고, 뒤따르는 click을
   * 억제한다. ghost 셀은 다음 실존 페이지 앞(또는 끝)으로, 마지막 행 하단은
   * 끝으로 매핑한다.
   *
   * @param pageId - 드래그 시작 페이지 id
   * @param event - 포인터 다운 이벤트 (좌클릭만)
   * @returns 없음
   * @throws 없음
   */
  const handlePagePointerDown = React.useCallback((pageId: string, event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    if (typeof onReorderPages !== 'function') return;
    if (pagesRef.current.length < 2) return;
    dragCleanupRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    let finished = false;

    const findDrop = (clientX: number, clientY: number): PageDropHit | null => {
      for (const page of pagesRef.current) {
        if (page.id === pageId) continue;
        const element = cellRefs.current.get(page.id);
        if (element === undefined) continue;
        const rect = element.getBoundingClientRect();
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) continue;
        const position: 'before' | 'after' = clientX < rect.left + rect.width / 2 ? 'before' : 'after';
        return { pageId: page.id, position };
      }

      const nextRealPageId = (row: number, col: number): string | null => {
        const grid = rowsRef.current;
        for (let r = row; r < grid.length; r++) {
          const startCol = r === row ? col + 1 : 0;
          for (let c = startCol; c < (grid[r]?.length ?? 0); c++) {
            const cell = grid[r]?.[c];
            if (cell && cell.id !== pageId) return cell.id;
          }
        }
        return null;
      };

      let lastOtherPage: PageListItem | undefined;
      for (let i = pagesRef.current.length - 1; i >= 0; i--) {
        const page = pagesRef.current[i];
        if (page && page.id !== pageId) {
          lastOtherPage = page;
          break;
        }
      }

      for (const [key, element] of ghostRefs.current) {
        const rect = element.getBoundingClientRect();
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) continue;
        const parts = key.split('-');
        const next = nextRealPageId(Number(parts[1]), Number(parts[2]));
        if (next !== null) return { pageId: next, position: 'before' };
        if (lastOtherPage) return { pageId: lastOtherPage.id, position: 'after' };
        return null;
      }

      if (lastOtherPage === undefined) return null;
      let maxBottom = Number.NEGATIVE_INFINITY;
      for (const page of pagesRef.current) {
        const element = cellRefs.current.get(page.id);
        if (element !== undefined) maxBottom = Math.max(maxBottom, element.getBoundingClientRect().bottom);
      }
      for (const element of ghostRefs.current.values()) {
        maxBottom = Math.max(maxBottom, element.getBoundingClientRect().bottom);
      }
      if (clientY > maxBottom) return { pageId: lastOtherPage.id, position: 'after' };

      return null;
    };

    const cleanup = (): void => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragPageIdRef.current = null;
      dropIndicatorRef.current = null;
      dragPointerRef.current = null;
      dragCleanupRef.current = null;
      setDragPageId(null);
      setDropIndicator(null);
      setDragPreview(null);
    };

    const onMove = (moveEvent: PointerEvent): void => {
      dragPointerRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragging) {
        const dx = Math.abs(moveEvent.clientX - startX);
        const dy = Math.abs(moveEvent.clientY - startY);
        if (dx < PAGE_DRAG_THRESHOLD_PX && dy < PAGE_DRAG_THRESHOLD_PX) return;
        dragging = true;
        dragPageIdRef.current = pageId;
        setDragPageId(pageId);
        setDragPreview(pagesRef.current.find((page) => page.id === pageId) ?? null);
      }
      applyDragPreviewPosition(moveEvent.clientX, moveEvent.clientY);
      const drop = findDrop(moveEvent.clientX, moveEvent.clientY);
      dropIndicatorRef.current = drop;
      setDropIndicator(drop);
    };

    const onUp = (): void => {
      const draggedId = dragPageIdRef.current;
      const drop = dropIndicatorRef.current;
      const didDrag = dragging;
      cleanup();
      if (!didDrag) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (draggedId === null || drop === null) return;
      const current = pagesRef.current;
      const rest = current.filter((page) => page.id !== draggedId);
      if (rest.length === current.length) return; // 드래그 id가 목록에 없음
      const restTargetIndex = rest.findIndex((page) => page.id === drop.pageId);
      if (restTargetIndex === -1) return;
      const insertAt = restTargetIndex + (drop.position === 'after' ? 1 : 0);
      const orderedPageIds = rest.map((page) => page.id);
      orderedPageIds.splice(insertAt, 0, draggedId);
      onReorderPages(orderedPageIds, draggedId);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [onReorderPages, applyDragPreviewPosition]);

  // 편집영역 스크롤/클릭으로 포커스가 바뀔 때, 해당 셀이 스트립의 보이는
  // 영역 밖이면 사이드바를 자동 스크롤해 노출한다 (이미 보이면 이동하지 않는다).
  React.useEffect(() => {
    if (!activePageId) return;
    const root = rootRef.current;
    if (!root) return;
    const cell = root.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(activePageId)}"]`);
    if (!cell) return;
    const rootRect = root.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    if (cellRect.top >= rootRect.top && cellRect.bottom <= rootRect.bottom) return;
    const delta = cellRect.top < rootRect.top
      ? cellRect.top - rootRect.top
      : cellRect.bottom - rootRect.bottom;
    root.scrollBy({ top: delta, behavior: 'smooth' });
  }, [activePageId]);

  const removeDisabled = selectedPageIds.length === 0 || selectedPageIds.length >= pages.length;
  const dragPreviewHeight =
    dragPreview === null ? 0 : Math.max(1, CELL_WIDTH_PX * (dragPreview.height / dragPreview.width));

  // ── 셀 우클릭 컨텍스트 메뉴 (페이지 추가·삭제·번호 수정) ──────────────
  const [contextMenu, setContextMenu] = React.useState<{ pageId: string; x: number; y: number } | null>(null);

  const handleCellContextMenu = React.useCallback((pageId: string, event: React.MouseEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    setContextMenu({ pageId, x: event.clientX, y: event.clientY });
  }, []);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (contextMenu === null) return [];
    const pageId = contextMenu.pageId;
    const items: ContextMenuItemDescriptor[] = [];
    if (typeof onAddPage === 'function') {
      items.push({ type: 'item', label: '페이지 추가', onSelect: (): void => { setContextMenu(null); onAddPage(); } });
    }
    if (typeof onRemovePages === 'function' && pages.length > 1) {
      items.push({ type: 'item', label: '페이지 삭제', destructive: true, onSelect: (): void => { setContextMenu(null); onRemovePages([pageId]); } });
    }
    if (typeof onEditPageNumber === 'function' || typeof onEditPageSpec === 'function') {
      items.push({ type: 'separator' });
    }
    if (typeof onEditPageNumber === 'function') {
      items.push({
        type: 'item',
        label: masterPagesEnabled ? '페이지 번호 / 섹션 수정...' : '페이지 번호 수정',
        onSelect: (): void => { setContextMenu(null); onEditPageNumber(pageId); },
      });
    }
    if (typeof onEditPageSpec === 'function') {
      const targetPageIds = selectedPageIds.includes(pageId) ? [...selectedPageIds] : [pageId];
      items.push({
        type: 'item',
        label: '페이지 규격 설정...',
        onSelect: (): void => { setContextMenu(null); onEditPageSpec(targetPageIds); },
      });
    }
    if (masterPagesEnabled && typeof onApplyMasterToPages === 'function') {
      const targetPageIds = selectedPageIds.includes(pageId) ? [...selectedPageIds] : [pageId];
      const hasOverridable = targetPageIds.some((pid) => pageOverridableMap?.get(pid));
      const hasOverridden = targetPageIds.some((pid) => pageOverriddenMap?.get(pid));
      items.push({ type: 'separator' });
      items.push({
        type: 'item',
        label: '마스터 해제 ([없음])',
        onSelect: (): void => { setContextMenu(null); onApplyMasterToPages(targetPageIds, null); },
      });
      for (const m of masters) {
        items.push({
          type: 'item',
          label: `마스터 적용: ${m.prefix}-${m.name}`,
          onSelect: (): void => { setContextMenu(null); onApplyMasterToPages(targetPageIds, m.id); },
        });
      }
      if (typeof onOverrideAllMasterFrames === 'function' && hasOverridable) {
        items.push({
          type: 'item',
          label: '페이지의 모든 마스터 항목 잠금 해제',
          shortcut: ['Ctrl', 'Alt', 'Shift', 'L'],
          onSelect: (): void => { setContextMenu(null); onOverrideAllMasterFrames(targetPageIds); },
        });
      }
      if (typeof onReapplyMasterLayout === 'function' && hasOverridden) {
        items.push({
          type: 'item',
          label: '내용 유지한 채 마스터 레이아웃 재적용',
          onSelect: (): void => { setContextMenu(null); onReapplyMasterLayout(targetPageIds); },
        });
      }
      if (typeof onConnectPrimaryTextFlow === 'function' && targetPageIds.length >= 2) {
        items.push({
          type: 'item',
          label: '선택 페이지 기본 텍스트 프레임 연결',
          onSelect: (): void => { setContextMenu(null); onConnectPrimaryTextFlow(targetPageIds); },
        });
      }
      if (typeof onDetachAllMasterFrames === 'function' && hasOverridden) {
        items.push({
          type: 'item',
          label: '부모 마스터에서 모두 분리 (Detach All)',
          onSelect: (): void => { setContextMenu(null); onDetachAllMasterFrames(targetPageIds); },
        });
      }
      if (typeof onResetMasterOverrides === 'function' && hasOverridden) {
        items.push({
          type: 'item',
          label: '마스터 로컬 수정 초기화',
          onSelect: (): void => { setContextMenu(null); onResetMasterOverrides(targetPageIds); },
        });
      }
    }
    return items;
  }, [contextMenu, selectedPageIds, onAddPage, onRemovePages, onEditPageNumber, onEditPageSpec, pages, masterPagesEnabled, masters, onApplyMasterToPages, onResetMasterOverrides, onOverrideAllMasterFrames, onReapplyMasterLayout, onDetachAllMasterFrames, onConnectPrimaryTextFlow, pageOverridableMap, pageOverriddenMap]);

  const masterContextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (masterContextMenu === null) return [];
    const mId = masterContextMenu.masterId;
    const items: ContextMenuItemDescriptor[] = [];
    if (typeof onEnterMasterEdit === 'function') {
      items.push({ type: 'item', label: '마스터 편집', onSelect: (): void => { setMasterContextMenu(null); onEnterMasterEdit(mId); } });
    }
    if (typeof onCreateMaster === 'function') {
      items.push({ type: 'item', label: '새 마스터...', onSelect: (): void => { setMasterContextMenu(null); onCreateMaster(); } });
    }
    if (typeof onDuplicateMaster === 'function') {
      items.push({ type: 'item', label: '마스터 복제', onSelect: (): void => { setMasterContextMenu(null); onDuplicateMaster(mId); } });
    }
    if (typeof onEditMasterOptions === 'function') {
      items.push({ type: 'item', label: '마스터 옵션...', onSelect: (): void => { setMasterContextMenu(null); onEditMasterOptions(mId); } });
    }
    if (typeof onEditMasterSpec === 'function') {
      items.push({ type: 'item', label: '페이지 규격 설정...', onSelect: (): void => { setMasterContextMenu(null); onEditMasterSpec(mId); } });
    }
    if (typeof onApplyMasterToPages === 'function' && selectedPageIds.length > 0) {
      items.push({ type: 'separator' });
      items.push({
        type: 'item',
        label: '선택한 페이지에 마스터 적용',
        onSelect: (): void => { setMasterContextMenu(null); onApplyMasterToPages([...selectedPageIds], mId); },
      });
    }
    if (typeof onDeleteMaster === 'function') {
      items.push({ type: 'separator' });
      items.push({ type: 'item', label: '마스터 삭제', destructive: true, onSelect: (): void => { setMasterContextMenu(null); onDeleteMaster(mId); } });
    }
    return items;
  }, [masterContextMenu, onEnterMasterEdit, onCreateMaster, onDuplicateMaster, onEditMasterOptions, onEditMasterSpec, onApplyMasterToPages, onDeleteMaster, selectedPageIds]);

  return (
    <div className="flex h-full flex-col gap-2.5 p-3">
      {masterPagesEnabled && (
        <div className="flex flex-col gap-1.5 border-b pb-2.5" data-testid="master-pages-section">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-medium text-muted-foreground">마스터</Label>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6"
              title="새 마스터 추가"
              aria-label="새 마스터 추가"
              onClick={onCreateMaster}
              disabled={typeof onCreateMaster !== 'function'}
            >
              <Plus className="size-3.5" />
            </Button>
          </div>
          <div className="flex flex-col gap-0.5 max-h-32 overflow-y-auto">
            <div
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-publix-master-id', '');
                e.dataTransfer.effectAllowed = 'copy';
              }}
              className="flex items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted cursor-grab select-none"
              title="페이지로 드래그하여 마스터 적용 해제"
            >
              <span className="inline-flex h-5 w-4 items-center justify-center border border-dashed border-muted-foreground/50 text-[9px] text-muted-foreground">
                ∅
              </span>
              <span className="truncate text-muted-foreground">[없음]</span>
            </div>
            {masters.map((master) => {
              const isEditing = editingMasterId === master.id;
              return (
                <button
                  key={master.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-publix-master-id', master.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onDoubleClick={() => onEnterMasterEdit?.(master.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMasterContextMenu({ masterId: master.id, x: e.clientX, y: e.clientY });
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors select-none',
                    isEditing ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium' : 'hover:bg-muted',
                  )}
                  title="더블클릭: 마스터 편집, 드래그: 페이지에 적용"
                >
                  <span className="flex items-center gap-0.5 shrink-0">
                    {master.pages.map((_, idx) => (
                      <span
                        key={idx}
                        className={cn(
                          'inline-flex h-5 w-4 items-center justify-center border text-[9px] font-semibold',
                          isEditing ? 'border-indigo-500 bg-indigo-500 text-white' : 'border-border bg-background',
                        )}
                      >
                        {master.prefix}
                      </span>
                    ))}
                  </span>
                  <span className="truncate">{master.prefix}-{master.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium text-muted-foreground">
            페이지 {pages.length > 0 ? `(${pages.length}면)` : ''}
          </Label>
          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6"
              title="페이지 추가"
              aria-label="페이지 추가"
              onClick={onAddPage}
              disabled={typeof onAddPage !== 'function'}
            >
              <Plus className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6 text-destructive hover:text-destructive"
              title="선택한 페이지 삭제"
              aria-label="선택한 페이지 삭제"
              onClick={(): void => onRemovePages?.([...selectedPageIds])}
              disabled={removeDisabled || typeof onRemovePages !== 'function'}
            >
              <Minus className="size-3.5" />
            </Button>
          </div>
        </div>

        <div
          ref={rootRef}
          className={cn('min-h-0 flex-1 overflow-y-auto', dragPageId !== null && 'cursor-grabbing')}
        >
          {pages.length === 0 ? (
            <p className="text-xs text-muted-foreground">페이지가 없습니다.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {rows.map((row, rowIndex) => (
                <div
                  key={rowIndex}
                  className="flex items-start justify-center rounded border bg-muted/40 p-1"
                >
                  {row.map((cell, cellIndex) => (
                    <PageCell
                      key={cell?.id ?? `ghost-${rowIndex}-${cellIndex}`}
                      cell={cell}
                      active={cell !== null && cell.id === activePageId}
                      selected={cell !== null && selectedPageIds.includes(cell.id)}
                      dragging={cell !== null && cell.id === dragPageId}
                      aspect={ghostAspect}
                      ghostKey={`ghost-${rowIndex}-${cellIndex}`}
                      dropIndicator={
                        cell !== null && dropIndicator !== null && dropIndicator.pageId === cell.id
                          ? dropIndicator.position
                          : null
                      }
                      registerRef={registerRef}
                      registerGhostRef={registerGhostRef}
                      onPointerDown={(event): void => {
                        if (cell !== null) handlePagePointerDown(cell.id, event);
                      }}
                      onClick={(modifiers): void => {
                        if (cell === null) return;
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        onPageClick(cell.id, modifiers);
                      }}
                      onDoubleClick={(): void => {
                        if (cell !== null) onPageDoubleClick(cell.id);
                      }}
                      onContextMenu={(event): void => {
                        if (cell !== null) handleCellContextMenu(cell.id, event);
                      }}
                      onMasterDrop={
                        cell !== null && onApplyMasterToPages
                          ? (masterId): void => onApplyMasterToPages([cell.id], masterId)
                          : undefined
                      }
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t pt-2.5">
        <div className="flex items-center justify-between gap-2">
          {typeof onEditDocumentSpec === 'function' ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="gap-1"
              onClick={onEditDocumentSpec}
              title="문서의 기본 용지 크기·여백·도련·단·텍스트 스타일 설정"
            >
              <Settings2 className="size-3" />
              문서 규격
            </Button>
          ) : (
            <span className="text-xs font-medium text-muted-foreground">문서 설정</span>
          )}
          <div className="flex items-center gap-1.5">
            <Label htmlFor="page-pane-spread" className="text-xs text-muted-foreground">펼침</Label>
            <Select
              value={String(Math.max(1, Math.floor(spreadPages)))}
              items={spreadItems}
              onValueChange={(value): void => onSpreadPagesChange(Number(value))}
            >
              <SelectTrigger id="page-pane-spread" size="sm" className="h-6 w-[4rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {spreadItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label htmlFor="page-pane-output-mode" className="text-xs text-muted-foreground">출력</Label>
            <Select
              value={outputMode}
              items={outputModeItems}
              onValueChange={(value): void => onOutputModeChange(value as 'pages' | 'spreads')}
            >
              <SelectTrigger id="page-pane-output-mode" size="sm" className="h-6 w-[4.75rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {outputModeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2" title={modeDescription}>
          <Label htmlFor="page-pane-focus-mode" className="shrink-0 text-xs text-muted-foreground">
            포커스 추적
          </Label>
          <Select
            value={mode}
            items={modeItems}
            onValueChange={(value): void => onModeChange(value as PageFocusMode)}
          >
            <SelectTrigger id="page-pane-focus-mode" size="sm" className="h-6 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {modeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {dragPreview !== null &&
        createPortal(
          <div
            ref={dragPreviewRef}
            data-page-drag-preview
            aria-hidden
            className="pointer-events-none fixed top-0 left-0 z-100000 flex items-center justify-center border border-primary bg-primary text-[10px] leading-none font-medium tabular-nums text-primary-foreground opacity-90 shadow-lg select-none"
            style={{ width: `${CELL_WIDTH_PX}px`, height: `${dragPreviewHeight}px` }}
          >
            {dragPreview.pageNumber}
          </div>,
          document.body,
        )}
      <EditorContextMenu
        open={contextMenu !== null}
        anchorRect={contextMenu !== null ? new DOMRect(contextMenu.x, contextMenu.y, 0, 0) : null}
        items={contextMenuItems}
        onClose={(): void => setContextMenu(null)}
      />
      <EditorContextMenu
        open={masterContextMenu !== null}
        anchorRect={masterContextMenu !== null ? new DOMRect(masterContextMenu.x, masterContextMenu.y, 0, 0) : null}
        items={masterContextMenuItems}
        onClose={(): void => setMasterContextMenu(null)}
      />
    </div>
  );
};
