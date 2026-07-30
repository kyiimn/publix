import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { cn } from '@/lib/utils';
import { Columns3, RulerDimensionLine } from 'lucide-react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import {
  computeEqualColumnWidths,
  computeEditableWidth,
} from '@/components/editor/column-setting';

const MAX_COLUMNS = 10;
const MIN_COLUMNS = 1;

/** Always maintain 10 column width slots; disabled slots hold 0 */
const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

/**
 * Pad or trim column widths array to always have MAX_COLUMNS entries.
 * Missing entries are filled with equal-width defaults.
 * @param widths - Original widths array (may be shorter or longer)
 * @param columnCount - Active column count
 * @param editableWidth - Available width after subtracting padding (mm)
 * @param gap - Gap between columns (mm)
 * @returns Padded widths array of length MAX_COLUMNS
 * @example
 * padColumnWidths([100], 1, 371, 0) // [100, 0, 0, ...]
 */
function padColumnWidths(
  widths: number[],
  columnCount: number,
  editableWidth: number,
  gap: number,
): number[] {
  const defaults = computeEqualColumnWidths(editableWidth, columnCount, gap);
  const result: number[] = [];
  for (let i = 0; i < MAX_COLUMNS; i++) {
    if (i < columnCount) {
      result.push(i < widths.length && widths[i] !== undefined ? widths[i]! : (defaults[i] ?? defaults[0]!));
    } else {
      result.push(0);
    }
  }
  return result;
}

/**
 * Props for {@link ColumnSettingPopover}.
 */
export type ColumnSettingPopoverProps = {
  /**
   * Selection-derived column setting. `undefined` disables the popover
   * (no paragraph selected). When multiple paragraphs with differing
   * settings are selected, conflicting fields arrive as `undefined`.
   */
  columnSetting: ColumnSetting | undefined;
  /**
   * Realtime change callback. Fires on every control edit (like TextStylePopover),
   * not on a confirm button press.
   */
  onColumnSettingChange: (setting: ColumnSetting) => void;
  /**
   * Editable inner width (mm) of the box that contains the selected paragraph.
   * Used to compute equal column widths and detect overflow.
   * When `undefined`, falls back to a sensible default (e.g. parent box width).
   */
  editableWidth: number | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 팝오버가 열릴 때
   * 단 설정 입력 필드의 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
  /** 트리거 버튼에 표시할 툴팁. */
  tooltip?: string;
};

/**
 * 단(컬럼) 설정 편집 Popover.
 *
 * 모든 입력 값은 `columnSetting` prop을 기준으로 초기화되며, 사용자가 값을 변경하면
 * 변경된 설정을 `onColumnSettingChange`로 emit한다. 선택 대상이 바뀌거나 팝오버가
 * 열릴 때만 로컬 state를 prop과 동기화하여, 부모의 재렌더링 중에 타이핑 값이 덮어써지는
 * 현상을 방지한다.
 *
 * 단수/간격 변경 시 동일 너비로 재분배하며, 개별 단 너비는 사용자가 직접 조정할 수 있다.
 *
 * @param props - {@link ColumnSettingPopoverProps}
 * @returns React element rendering the popover trigger + content
 * @example
 * <ColumnSettingPopover
 *   columnSetting={selectionColumnSetting}
 *   onColumnSettingChange={handlePopoverColumnSettingChange}
 *   editableWidth={selectionEditableWidth}
 *   open={activePopover === 'column-setting'}
 *   onOpenChange={(nextOpen) => setActivePopover(nextOpen ? 'column-setting' : null)}
 * />
 */
type ColumnTypingState = {
  columnCount: number;
  gap: number;
  columnWidths: number[];
};

const extractColumnTypingState = (
  prop: ColumnSetting | undefined,
  editableWidth: number,
): ColumnTypingState => {
  const columnCount = prop?.columnCount ?? 1;
  const gap = prop?.gap ?? 0;
  return {
    columnCount,
    gap,
    columnWidths: padColumnWidths(prop?.columnWidths ?? [], columnCount, editableWidth, gap),
  };
};

export function ColumnSettingPopover({
  columnSetting: columnSettingProp,
  onColumnSettingChange,
  editableWidth: editableWidthProp,
  open,
  onOpenChange,
  selectionKey,
  tooltip,
}: ColumnSettingPopoverProps): React.ReactElement {
  const disabled = columnSettingProp === undefined;
  // Fallback to a reasonable default width when no box context is available
  const editableWidth = editableWidthProp ?? 0;

  const [typingState, setTypingState] = React.useState<ColumnTypingState>(() =>
    extractColumnTypingState(columnSettingProp, editableWidth),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    if (!openChanged && !keyChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    setTypingState(extractColumnTypingState(columnSettingProp, editableWidth));
  }, [open, selectionKey, columnSettingProp, editableWidth]);

  const columnCount = typingState.columnCount;
  const gap = typingState.gap;
  const columnWidths = typingState.columnWidths;

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = editableWidth > 0 && totalUsedWidth > editableWidth;
  const remainingWidth = editableWidth - totalUsedWidth;

  /**
   * Popover 트리거 클릭 시 포커스를 이동시키지 않는다.
   * 툴바 버튼 클릭 후 LayoutDocument의 편집 상태를 해치지 않기 위해 사용한다.
   * @param e - React 마우스 이벤트
   * @returns {void}
   */
  const preventFocus = React.useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  /**
   * 사용자가 단 수를 변경했을 때 새로운 단 수와 동일 분배된 단 너비를 emit한다.
   * @param newCount - 새 단 수
   * @returns {void}
   */
  const handleColumnCountChange = React.useCallback(
    (newCount: number): void => {
      if (disabled) return;
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      const newWidths = computeEqualColumnWidths(editableWidth, clamped, gap);
      const next: ColumnSetting = { columnCount: clamped, columnWidths: newWidths, gap };
      setTypingState(extractColumnTypingState(next, editableWidth));
      onColumnSettingChange(next);
    },
    [disabled, editableWidth, gap, onColumnSettingChange],
  );

  /**
   * 사용자가 특정 단의 너비를 변경했을 때 갱신된 단 너비 배열을 emit한다.
   * @param index - 변경할 단 인덱스 (0-based)
   * @param value - 새 너비 값(mm)
   * @returns {void}
   */
  const handleColumnWidthChange = React.useCallback(
    (index: number, value: number): void => {
      if (disabled) return;
      const nextWidths = columnWidths.slice(0, columnCount);
      nextWidths[index] = value;
      const next: ColumnSetting = { columnCount, columnWidths: nextWidths, gap };
      setTypingState(extractColumnTypingState(next, editableWidth));
      onColumnSettingChange(next);
    },
    [disabled, columnCount, columnWidths, gap, editableWidth, onColumnSettingChange],
  );

  /**
   * 사용자가 단 간격을 변경했을 때 새로운 간격과 동일 분배된 단 너비를 emit한다.
   * @param newGap - 새 단 간격(mm)
   * @returns {void}
   */
  const handleGapChange = React.useCallback(
    (newGap: number): void => {
      if (disabled) return;
      const clamped = Math.max(0, newGap);
      const newWidths = computeEqualColumnWidths(editableWidth, columnCount, clamped);
      const next: ColumnSetting = { columnCount, columnWidths: newWidths, gap: clamped };
      setTypingState(extractColumnTypingState(next, editableWidth));
      onColumnSettingChange(next);
    },
    [disabled, editableWidth, columnCount, onColumnSettingChange],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground"
                  aria-label="단 설정"
                />
              }
            >
              <Columns3 className="size-4" />
            </PopoverTrigger>
          }
        />
        <TooltipContent>{tooltip ?? '단 설정'}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" side="bottom" className="w-72 max-h-[80vh] overflow-y-auto">
        <PopoverHeader>
          <PopoverTitle className="flex flex-row gap-2 items-center"><Columns3 fontSize="small" />단 설정</PopoverTitle>
        </PopoverHeader>
        <div className="flex flex-col gap-4">
          {/* Column count and gap */}
          <div className="grid grid-cols-2 gap-6">
            <div className="flex flex-row gap-2 items-center">
              <Label className="w-12 text-xs text-muted-foreground" htmlFor="popover-column-count">단 수</Label>
              <UnitInput
                id="popover-column-count"
                disabled={disabled}
                value={columnCount}
                onChange={(e) => handleColumnCountChange(Number(e.target.value))}
                unit=""
                step={1}
                min={MIN_COLUMNS}
                max={MAX_COLUMNS}
              />
            </div>
            <div className="flex flex-row gap-2 items-center">
              <Label className="w-20 text-xs text-muted-foreground" htmlFor="popover-column-gap">단 간격</Label>
              <UnitInput
                id="popover-column-gap"
                disabled={disabled}
                value={Math.round(gap * 10) / 10}
                onChange={(e) => handleGapChange(Number(e.target.value))}
                unit="mm"
                step={0.1}
                min={0}
                className="w-full"
              />
            </div>
          </div>

          {/* Per-column widths */}
          <div className="flex flex-col gap-2">
            <Label className="flex flex-row gap-2 items-center">
              <RulerDimensionLine fontSize="small" />
              단별 너비
            </Label>
            <div className="flex flex-col gap-1.5">
              {ALL_COLUMN_INDICES.map((i) => {
                const active = i < columnCount;
                return (
                  <div key={i} className={cn('flex items-center gap-2', !active && 'opacity-40')}>
                    <span className="text-xs text-muted-foreground w-8 shrink-0">
                      {i + 1}단
                    </span>
                    <UnitInput
                      disabled={disabled || !active}
                      value={Math.round((columnWidths[i] ?? 0) * 1000) / 1000}
                      onChange={(e) => handleColumnWidthChange(i, Number(e.target.value))}
                      unit="mm"
                      step={0.1}
                      min={0}
                      className="flex-1"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Summary */}
          <div className="text-xs space-y-1 pt-2 border-t">
            <div className="flex justify-between">
              <span className="text-muted-foreground">편집 가능 너비</span>
              <span className="font-mono">{editableWidth.toFixed(1)} mm</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">단 너비 합계</span>
              <span className="font-mono">
                {columnWidths.slice(0, columnCount).reduce((sum, w) => sum + w, 0).toFixed(1)} mm
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">간격 합계</span>
              <span className="font-mono">
                {columnCount > 1 ? (gap * (columnCount - 1)).toFixed(1) : '0'} mm
              </span>
            </div>
            <div className="flex justify-between font-medium">
              <span>총 사용 너비</span>
              <span className={isOverflow ? 'text-destructive font-mono' : 'font-mono'}>
                {totalUsedWidth.toFixed(1)} mm
              </span>
            </div>
            {isOverflow && (
              <p className="text-destructive">
                편집 가능 너비({editableWidth.toFixed(1)}mm)를 초과합니다.
                {(remainingWidth * -1).toFixed(1)}mm 초과.
              </p>
            )}
            {!isOverflow && remainingWidth > 0 && editableWidth > 0 && (
              <p className="text-muted-foreground">
                남은 여백: {remainingWidth.toFixed(1)}mm
              </p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// Re-export for ergonomic imports alongside the popover
export { computeEditableWidth };
