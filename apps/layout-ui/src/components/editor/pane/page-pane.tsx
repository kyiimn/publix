import * as React from 'react';
import { cn, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@publix/ui';
import {
  PAGE_FOCUS_MODE_OPTIONS,
  buildPageStripRows,
  type PageFocusMode,
  type PageListItem,
  type PageStripCell,
} from '@/components/editor/page-focus';

/** 스트립 셀(미니 페이지)의 고정 폭(px). 높이는 페이지 종횡비로 계산한다. */
const CELL_WIDTH_PX = 33;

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
};

/** 셀 클릭 수정자 — InDesign Pages panel 관례(클릭 단일 선택, Ctrl 토글, Shift 범위). */
type CellModifiers = { ctrl: boolean; shift: boolean };

/**
 * 셀 하나(미니 페이지 또는 ghost 슬롯)를 그린다.
 *
 * 페이지 셀은 실제 종횡비(width/height)를 반영하고, ghost는 문서 기준
 * 종횡비를 사용한다. 포커스(활성)는 채움, 다중 선택은 테두리 강조로
 * 구분한다.
 *
 * @param props.cell - 페이지 항목. null이면 ghost 슬롯
 * @param props.active - 포커스 페이지 여부
 * @param props.selected - 다중 선택 여부
 * @param props.aspect - ghost 셀 종횡비(h/w)
 * @param props.onClick - 셀 클릭
 * @param props.onDoubleClick - 셀 더블클릭
 * @returns 셀 요소
 */
const PageCell = ({
  cell,
  active,
  selected,
  aspect,
  onClick,
  onDoubleClick,
}: {
  cell: PageStripCell;
  active: boolean;
  selected: boolean;
  aspect: number;
  onClick: (modifiers: CellModifiers) => void;
  onDoubleClick: () => void;
}): React.ReactElement | null => {
  if (cell === null) {
    const height = Math.max(1, CELL_WIDTH_PX * aspect);
    return (
      <div
        aria-hidden
        className="rounded-none border border-dashed border-muted-foreground/30 bg-transparent"
        style={{ width: `${CELL_WIDTH_PX}px`, height: `${height}px` }}
      />
    );
  }
  const height = Math.max(1, CELL_WIDTH_PX * (cell.height / cell.width));
  return (
    <button
      type="button"
      data-page-id={cell.id}
      title={`${cell.pageNumber}면 — 클릭: 선택, 더블클릭: 화면 이동`}
      onClick={(event): void => onClick({ ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey })}
      onDoubleClick={(): void => onDoubleClick()}
      className="rounded-none p-0 focus-visible:outline-1 focus-visible:outline-ring"
    >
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
        <Label className="text-xs font-medium text-muted-foreground">
          페이지 {pages.length > 0 ? `(${pages.length}면)` : ''}
        </Label>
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

      <div ref={rootRef} className="min-h-0 flex-1 overflow-y-auto">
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
                    onClick={(modifiers): void => {
                      if (cell !== null) onPageClick(cell.id, modifiers);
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