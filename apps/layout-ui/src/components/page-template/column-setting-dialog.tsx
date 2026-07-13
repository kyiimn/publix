import * as React from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';

const MM_TO_PX = 3.7795275591;
const PREVIEW_WIDTH = 400;
const PREVIEW_HEIGHT = 500;
const PREVIEW_PADDING = 16;

/** Column setting state managed by the parent form */
export type ColumnSetting = {
  /** Number of columns (1–10) */
  columnCount: number;
  /** Width of each column in mm. Length = columnCount */
  columnWidths: number[];
  /** Gap between columns in mm. Single value applied to all gaps */
  gap: number;
};

/** Default column setting: 1 column, zero gap */
export const DEFAULT_COLUMN_SETTING: ColumnSetting = {
  columnCount: 1,
  columnWidths: [],
  gap: 5,
};

/**
 * Compute equal column widths that fill the editable area exactly.
 * @param editableWidth - Available width after subtracting padding (mm)
 * @param columnCount - Number of columns
 * @param gap - Gap between columns (mm)
 * @returns Array of equal column widths (mm)
 * @throws Never — clamps to zero if editableWidth is insufficient
 * @example
 * computeEqualColumnWidths(300, 3, 5) // [96.667, 96.667, 96.667]
 */
function computeEqualColumnWidths(
  editableWidth: number,
  columnCount: number,
  gap: number,
): number[] {
  const totalGapWidth = columnCount > 1 ? gap * (columnCount - 1) : 0;
  const remaining = Math.max(0, editableWidth - totalGapWidth);
  const width = remaining / columnCount;
  return Array.from({ length: columnCount }, () => width);
}

/**
 * Pad or trim column widths array to always have MAX_COLUMNS entries.
 * Missing entries are filled with equal-width defaults.
 * @param widths - Original widths array (may be shorter or longer)
 * @param columnCount - Active column count (entries beyond this keep their value but are disabled)
 * @param editableWidth - Available width after subtracting padding (mm)
 * @param gap - Gap between columns (mm)
 * @example
 * padColumnWidths([100], 1, 371, 0) // [100, 371, 371, ...] — fill remaining with equal defaults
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
 * Compute the editable width from page struct dimensions and padding.
 * @param pageWidth - Full page width (mm)
 * @param paddingLeft - Left padding (mm)
 * @param paddingRight - Right padding (mm)
 * @returns The width available for columns + gaps (mm)
 * @example
 * computeEditableWidth(391, 10, 10) // 371
 */
function computeEditableWidth(
  pageWidth: number,
  paddingLeft: number,
  paddingRight: number,
): number {
  return pageWidth - paddingLeft - paddingRight;
}

type ColumnSettingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Current column setting state */
  setting: ColumnSetting;
  /** Callback when the user confirms the setting */
  onConfirm: (setting: ColumnSetting) => void;
  /** Page struct width (mm) */
  pageWidth: number;
  /** Page struct height (mm) */
  pageHeight: number;
  /** Page struct top padding (mm) */
  paddingTop: number;
  /** Page struct bottom padding (mm) */
  paddingBottom: number;
  /** Page struct left padding (mm) */
  paddingLeft: number;
  /** Page struct right padding (mm) */
  paddingRight: number;
};

const MAX_COLUMNS = 10;
const MIN_COLUMNS = 1;

/** Always maintain 10 column width slots; disabled slots hold their last value */
const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

export function ColumnSettingDialog({
  open,
  onOpenChange,
  setting,
  onConfirm,
  pageWidth,
  pageHeight,
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
}: ColumnSettingDialogProps): React.ReactElement {
  const editableWidth = computeEditableWidth(pageWidth, paddingLeft, paddingRight);

  const [columnCount, setColumnCount] = React.useState(setting.columnCount);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(setting.columnWidths, setting.columnCount, editableWidth, setting.gap),
  );
  const [gap, setGap] = React.useState(setting.gap);

  // Sync from parent when dialog opens
  React.useEffect(() => {
    if (open) {
      setColumnCount(setting.columnCount);
      setColumnWidths(padColumnWidths(setting.columnWidths, setting.columnCount, editableWidth, setting.gap));
      setGap(setting.gap);
    }
  }, [open, setting.columnCount, setting.columnWidths, setting.gap, editableWidth]);

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = totalUsedWidth > editableWidth;
  const remainingWidth = editableWidth - totalUsedWidth;

  /** Build DocumentData for the preview */
  const previewDocumentData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    return {
      width: pageWidth,
      height: pageHeight,
      paddingTop,
      paddingRight,
      paddingBottom,
      paddingLeft,
      columns: activeWidths,
      gap,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    };
  }, [pageWidth, pageHeight, paddingTop, paddingBottom, paddingLeft, paddingRight, columnWidths, columnCount, gap]);

  const handleColumnCountChange = React.useCallback(
    (newCount: number) => {
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      setColumnCount(clamped);
      const newWidths = computeEqualColumnWidths(editableWidth, clamped, gap);
      const result: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        result.push(i < clamped ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setColumnWidths(result);
    },
    [editableWidth, gap],
  );

  const handleColumnWidthChange = React.useCallback(
    (index: number, value: number) => {
      setColumnWidths((prev) => {
        const next = [...prev];
        next[index] = value;
        return next;
      });
    },
    [],
  );

  const handleGapChange = React.useCallback(
    (newGap: number) => {
      const clamped = Math.max(0, newGap);
      setGap(clamped);
      const newWidths = computeEqualColumnWidths(editableWidth, columnCount, clamped);
      const result: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        result.push(i < columnCount ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setColumnWidths(result);
    },
    [editableWidth, columnCount],
  );

  const handleConfirm = React.useCallback(() => {
    const activeWidths = columnWidths.slice(0, columnCount);
    onConfirm({ columnCount, columnWidths: activeWidths, gap });
    onOpenChange(false);
  }, [columnCount, columnWidths, gap, onConfirm, onOpenChange]);

  const previewScale = React.useMemo(() => {
    const maxW = PREVIEW_WIDTH - PREVIEW_PADDING * 2;
    const maxH = PREVIEW_HEIGHT - PREVIEW_PADDING * 2;
    const docPxW = pageWidth * MM_TO_PX;
    const docPxH = pageHeight * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [pageWidth, pageHeight]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>단 설정</DialogTitle>
          <DialogDescription>
            지면에서 단을 몇 개로 나눌지, 각 단의 너비와 단 간격을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
          {/* Left: controls */}
          <div className="flex flex-col gap-4">
            {/* Column count and gap */}
            <div className="grid gap-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="column-count">단 수</Label>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleColumnCountChange(columnCount - 1)}
                      disabled={columnCount <= MIN_COLUMNS}
                      aria-label="단 수 감소"
                    >
                      −
                    </Button>
                    <Input
                      id="column-count"
                      type="number"
                      min={MIN_COLUMNS}
                      max={MAX_COLUMNS}
                      value={columnCount}
                      readOnly
                      className="w-14 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleColumnCountChange(columnCount + 1)}
                      disabled={columnCount >= MAX_COLUMNS}
                      aria-label="단 수 증가"
                    >
                      +
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="column-gap">단 간격 (mm)</Label>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleGapChange(gap - 0.1)}
                      disabled={gap <= 0}
                      aria-label="단 간격 감소"
                    >
                      −
                    </Button>
                    <Input
                      id="column-gap"
                      type="number"
                      min={0}
                      step={0.1}
                      value={Math.round(gap * 10) / 10}
                      readOnly
                      className="w-14 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleGapChange(gap + 0.1)}
                      aria-label="단 간격 증가"
                    >
                      +
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            {/* Per-column widths */}
            <div className="grid gap-2">
              <Label>단별 너비 (mm)</Label>
              <div className="flex flex-col gap-1.5">
                {ALL_COLUMN_INDICES.map((i) => {
                  const active = i < columnCount;
                  return (
                    <div key={i} className={cn('flex items-center gap-2', !active && 'opacity-40')}>
                      <span className="text-xs text-muted-foreground w-8 shrink-0">
                        {i + 1}단
                      </span>
                      <Input
                        type="number"
                        min={0}
                        step={0.1}
                        value={Math.round((columnWidths[i] ?? 0) * 1000) / 1000}
                        onChange={(e) => handleColumnWidthChange(i, Number(e.target.value))}
                        disabled={!active}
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
              {!isOverflow && remainingWidth > 0 && (
                <p className="text-muted-foreground">
                  남은 여백: {remainingWidth.toFixed(1)}mm
                </p>
              )}
            </div>
          </div>

          {/* Right: live preview */}
          <div className="flex flex-col gap-2">
            <Label className="text-sm font-medium">미리보기</Label>
            <div
              className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center"
              style={{ minHeight: `${PREVIEW_HEIGHT}px` }}
            >
              {previewDocumentData ? (
                <div
                  className="flex items-center justify-center"
                  style={{ width: `${PREVIEW_WIDTH}px`, height: `${PREVIEW_HEIGHT}px` }}
                >
                  <div
                    style={{
                      boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                      width: `${pageWidth * previewScale}mm`,
                      height: `${pageHeight * previewScale}mm`,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      className="overflow-hidden"
                      style={{
                        width: `${pageWidth}mm`,
                        height: `${pageHeight}mm`,
                        transform: `scale(${previewScale})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      <LayoutDocument data={previewDocumentData} />
                    </div>
                  </div>
                </div>
              ) : (
                <span className="text-sm text-muted-foreground">단 수를 설정하세요</span>
              )}
            </div>
          </div>
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={isOverflow}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}