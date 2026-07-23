import * as React from 'react';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { cn } from '@/lib/utils';
import { Columns3, RulerDimensionLine } from 'lucide-react';
import type { ColumnSetting } from '@/components/editor/column-setting-dialog';
import {
  computeEqualColumnWidths,
  computeEditableWidth,
} from '@/components/editor/column-setting-dialog';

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
};

/**
 * Popover for adjusting the column (단) layout of a paragraph inside the
 * selected box. Mirrors {@link TextStylePopover}'s realtime-apply pattern:
 * every edit emits immediately — there is no confirm button.
 *
 * The popover reads `columnSetting` (derived from the selected paragraph's
 * `column` / `gap`) and writes back through `onColumnSettingChange`. The
 * parent (LayoutEditor) is responsible for applying the emitted setting to
 * each selected paragraph's `LayoutParagraphElement.data`.
 *
 * @param props - See {@link ColumnSettingPopoverProps}
 * @returns React element rendering the popover trigger + content
 * @example
 * <ColumnSettingPopover
 *   columnSetting={selectionColumnSetting}
 *   onColumnSettingChange={handlePopoverColumnSettingChange}
 *   editableWidth={selectionEditableWidth}
 * />
 */
export function ColumnSettingPopover({
  columnSetting: columnSettingProp,
  onColumnSettingChange,
  editableWidth: editableWidthProp,
  open,
  onOpenChange,
}: ColumnSettingPopoverProps): React.ReactElement {
  const disabled = columnSettingProp === undefined;
  // Fallback to a reasonable default width when no box context is available
  const editableWidth = editableWidthProp ?? 0;

  const [columnCount, setColumnCount] = React.useState<number>(columnSettingProp?.columnCount ?? 1);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(columnSettingProp?.columnWidths ?? [], columnSettingProp?.columnCount ?? 1, editableWidth, columnSettingProp?.gap ?? 0),
  );
  const [gap, setGap] = React.useState<number>(columnSettingProp?.gap ?? 0);

  // Sync internal state from props when popover opens
  React.useEffect(() => {
    if (!open) return;
    const nextCount = columnSettingProp?.columnCount ?? 1;
    const nextGap = columnSettingProp?.gap ?? 0;
    setColumnCount(nextCount);
    setColumnWidths(padColumnWidths(columnSettingProp?.columnWidths ?? [], nextCount, editableWidth, nextGap));
    setGap(nextGap);
  }, [open, columnSettingProp, editableWidth]);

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
   * Emit the current column setting via the change callback.
   * Always uses the nextValues passed in — they are already computed by the
   * caller (handleColumnCountChange, handleColumnWidthChange, handleGapChange).
   * The current state values are only fallbacks for fields the caller didn't
   * recompute (passed as `null` to signal "use current state").
   * @param nextColumnCount - New columnCount (null = use current state)
   * @param nextColumnWidths - New columnWidths (null = use current state)
   * @param nextGap - New gap (null = use current state)
   */
  const emit = React.useCallback(
    (
      nextColumnCount: number | null,
      nextColumnWidths: number[] | null,
      nextGap: number | null,
    ): void => {
      const cc = nextColumnCount ?? columnCount;
      const cw = nextColumnWidths ?? columnWidths;
      const g = nextGap ?? gap;
      const activeWidths = cw.slice(0, cc);
      onColumnSettingChange({ columnCount: cc, columnWidths: activeWidths, gap: g });
    },
    [columnCount, columnWidths, gap, onColumnSettingChange],
  );

  const handleColumnCountChange = React.useCallback(
    (newCount: number): void => {
      if (disabled) return;
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      const newWidths = computeEqualColumnWidths(editableWidth, clamped, gap);
      const padded: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        padded.push(i < clamped ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setColumnCount(clamped);
      setColumnWidths(padded);
      emit(clamped, padded, null);
    },
    [disabled, editableWidth, gap, emit],
  );

  const handleColumnWidthChange = React.useCallback(
    (index: number, value: number): void => {
      if (disabled) return;
      const next = [...columnWidths];
      next[index] = value;
      setColumnWidths(next);
      emit(null, next, null);
    },
    [disabled, columnCount, columnWidths, gap, emit],
  );

  const handleGapChange = React.useCallback(
    (newGap: number): void => {
      if (disabled) return;
      const clamped = Math.max(0, newGap);
      const newWidths = computeEqualColumnWidths(editableWidth, columnCount, clamped);
      const padded: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        padded.push(i < columnCount ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setGap(clamped);
      setColumnWidths(padded);
      emit(null, padded, clamped);
    },
    [disabled, editableWidth, columnCount, emit],
  );

  const preventFocus = React.useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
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