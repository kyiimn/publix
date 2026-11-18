import * as React from 'react';
import { Button, cn, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@publix/ui';
import { Hash, Plus, Trash2 } from 'lucide-react';
import {
  PAGE_FOCUS_MODE_OPTIONS,
  buildPageStripRows,
  type PageFocusMode,
  type PageListItem,
  type PageStripCell,
} from '@/components/editor/page-focus';

/** 스트립 셀(미니 페이지)의 고정 폭(px). 높이는 페이지 종횡비로 계산한다. */
const CELL_WIDTH_PX = 33;

/** 포인터 드래그 시작 임계값(px) — 편집기 클릭/드래그 판정 관례. */
const PAGE_DRAG_THRESHOLD_PX = 3;

export type PagePaneProps = {
  /** 페이지 목록 (문서 순서, 종횡비 포함). */
  pages: PageListItem[];
  /** 스프레드 구성 페이지 수 (문서 spreadPages). */
  spreadPages: number;
  /** 첫 페이지 시작 방향 (문서 pageStart). */
  pageStart: 'left' | 'right';
  /** 펼침면 구성 페이지 수 변경 핸들러 — 문서 spreadPages를 갱신한다. */
  onSpreadPagesChange: (spreadPages: number) => void;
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
  /** 면 번호 일괄 편집 다이얼로그 열기 핸들러. */
  onEditPageNumbers?: () => void;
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
 * 2px primary 선으로 표시한다.
 *
 * @param props.cell - 페이지 항목. null이면 ghost 슬롯
 * @param props.active - 포커스 페이지 여부
 * @param props.selected - 다중 선택 여부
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
  aspect,
  ghostKey,
  onClick,
  onDoubleClick,
  onPointerDown,
  dropIndicator,
  registerRef,
  registerGhostRef,
}: {
  cell: PageStripCell;
  active: boolean;
  selected: boolean;
  aspect: number;
  ghostKey: string;
  onClick: (modifiers: CellModifiers) => void;
  onDoubleClick: () => void;
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void;
  dropIndicator: 'before' | 'after' | null;
  registerRef: (pageId: string, element: HTMLButtonElement | null) => void;
  registerGhostRef: (key: string, element: HTMLDivElement | null) => void;
}): React.ReactElement | null => {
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
  return (
    <button
      type="button"
      ref={(element): void => registerRef(cell.id, element)}
      data-page-id={cell.id}
      title={`${cell.pageNumber}면 — 클릭: 선택, 더블클릭: 화면 이동`}
      onPointerDown={onPointerDown}
      onClick={(event): void => onClick({ ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey })}
      onDoubleClick={(): void => onDoubleClick()}
      className="relative rounded-none p-0 focus-visible:outline-1 focus-visible:outline-ring"
    >
      {dropIndicator !== null && (
        <span
          aria-hidden
          className={cn(
            'absolute inset-y-0 z-10 w-0.5 bg-primary',
            dropIndicator === 'before' ? 'left-0' : 'right-0',
          )}
        />
      )}
      <span
        className={cn(
          'flex items-center justify-center text-[10px] leading-none font-medium tabular-nums transition-colors',
          active
            ? 'border border-primary bg-primary text-primary-foreground'
            : selected
              ? 'border border-primary bg-primary/15 text-foreground'
              : 'border border-border bg-background text-foreground hover:bg-muted',
        )}
        style={{ width: `${CELL_WIDTH_PX}px`, height: `${height}px` }}
      >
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
 * - 헤더 액션: 페이지 추가(Plus)·제거(Trash2)·면번호 편집(Hash).
 * - 단일 페이지 드래그 순서변경(v1): 포인터 이동 ≥3px에서 드래그
 *   모드로 진입하며, 드래그 중에는 로컬 프리뷰(삽입선)만 표시하고 데이터·
 *   핸들러는 호출하지 않는다. 드롭 확정 시 전체 id 순서를
 *   {@link PagePaneProps.onReorderPages}로 전달한다. 다중 선택 드래그는
 *   지원하지 않는다.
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
 *   onEditPageNumbers={() => setPageNumberOpen(true)}
 * />
 */
export const PagePane = ({
  pages,
  spreadPages,
  pageStart,
  onSpreadPagesChange,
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
  onEditPageNumbers,
}: PagePaneProps): React.ReactElement => {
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

  const rootRef = React.useRef<HTMLDivElement>(null);

  // ── 드래그 상태 (로컬 프리뷰만 — 데이터/핸들러 호출 없음) ─────────────
  const [dragPageId, setDragPageId] = React.useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = React.useState<PageDropHit | null>(null);
  const dragPageIdRef = React.useRef<string | null>(null);
  const dropIndicatorRef = React.useRef<PageDropHit | null>(null);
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

  React.useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  /**
   * 단일 페이지 드래그 시작 — 이동 임계값(≥3px) 이후 드래그 모드로 진입한다.
   *
   * 드래그 중에는 {@link dragPageId}/{@link dropIndicator}만 갱신해 삽입선을
   * 표시하고, 데이터·핸들러는 건드리지 않는다. pointerup에서 전체 id 순서를
   * 계산해 {@link PagePaneProps.onReorderPages}에 전달하고, 뒤따르는 click을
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
      dragCleanupRef.current = null;
      setDragPageId(null);
      setDropIndicator(null);
    };

    const onMove = (moveEvent: PointerEvent): void => {
      if (!dragging) {
        const dx = Math.abs(moveEvent.clientX - startX);
        const dy = Math.abs(moveEvent.clientY - startY);
        if (dx < PAGE_DRAG_THRESHOLD_PX && dy < PAGE_DRAG_THRESHOLD_PX) return;
        dragging = true;
        dragPageIdRef.current = pageId;
        setDragPageId(pageId);
      }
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
  }, [onReorderPages]);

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

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">페이지 포커스 추적 방식</Label>
        <Select
          value={mode}
          items={modeItems}
          onValueChange={(value): void => onModeChange(value as PageFocusMode)}
        >
          <SelectTrigger size="sm">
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
        {modeDescription !== undefined && (
          <p className="text-xs text-muted-foreground">{modeDescription}</p>
        )}
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          <Label className="text-xs font-medium text-muted-foreground">
            페이지 {pages.length > 0 ? `(${pages.length}면)` : ''}
          </Label>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            title="페이지 추가"
            aria-label="페이지 추가"
            onClick={onAddPage}
            disabled={typeof onAddPage !== 'function'}
          >
            <Plus className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 text-destructive hover:text-destructive"
            title="선택한 페이지 삭제"
            aria-label="선택한 페이지 삭제"
            onClick={(): void => onRemovePages?.([...selectedPageIds])}
            disabled={removeDisabled || typeof onRemovePages !== 'function'}
          >
            <Trash2 className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            title="면 번호 수정"
            aria-label="면 번호 수정"
            onClick={onEditPageNumbers}
            disabled={typeof onEditPageNumbers !== 'function'}
          >
            <Hash className="size-4" />
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Label htmlFor="page-pane-spread" className="text-xs text-muted-foreground">펼침면</Label>
          <Select
            value={String(Math.max(1, Math.floor(spreadPages)))}
            items={spreadItems}
            onValueChange={(value): void => onSpreadPagesChange(Number(value))}
          >
            <SelectTrigger id="page-pane-spread" size="sm" className="h-6 w-[4.25rem]">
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
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
