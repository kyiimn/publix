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
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';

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
  gap: 0,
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

export function ColumnSettingDialog({
  open,
  onOpenChange,
  setting,
  onConfirm,
  pageWidth,
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
}: ColumnSettingDialogProps): React.ReactElement {
  const editableWidth = computeEditableWidth(pageWidth, paddingLeft, paddingRight);

  // Local draft state — only committed on confirm
  const [columnCount, setColumnCount] = React.useState(setting.columnCount);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(setting.columnWidths);
  const [gap, setGap] = React.useState(setting.gap);

  // Sync from parent when dialog opens
  React.useEffect(() => {
    if (open) {
      setColumnCount(setting.columnCount);
      setColumnWidths(setting.columnWidths);
      setGap(setting.gap);
    }
  }, [open, setting.columnCount, setting.columnWidths, setting.gap]);

  /** Total width used by all columns + gaps */
  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    return columnWidths.reduce((sum, w) => sum + w, 0) + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = totalUsedWidth > editableWidth;
  const remainingWidth = editableWidth - totalUsedWidth;

  /** Build DocumentData for the preview */
  const previewDocumentData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    return {
      width: pageWidth,
      height: pageWidth * 1.2, // approximate height for preview
      paddingTop,
      paddingRight,
      paddingBottom: 20,
      paddingLeft,
      columns: columnWidths.length === columnCount ? columnWidths : columnCount,
      gap,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    };
  }, [pageWidth, paddingTop, paddingBottom, paddingLeft, paddingRight, columnWidths, columnCount, gap]);

  const handleColumnCountChange = React.useCallback(
    (newCount: number) => {
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      setColumnCount(clamped);
      // Redistribute widths equally
      setColumnWidths(computeEqualColumnWidths(editableWidth, clamped, gap));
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
    },
    [],
  );

  const handleConfirm = React.useCallback(() => {
    onConfirm({ columnCount, columnWidths, gap });
    onOpenChange(false);
  }, [columnCount, columnWidths, gap, onConfirm, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>단 설정</DialogTitle>
          <DialogDescription>
            지면에서 단을 몇 개로 나눌지, 각 단의 너비와 단 간격을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[1fr_1fr] gap-6 py-2">
          {/* Left: controls */}
          <div className="flex flex-col gap-4">
            {/* Column count */}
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
                  onChange={(e) => handleColumnCountChange(Number(e.target.value))}
                  className="w-14 text-center"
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

            {/* Gap width */}
            <div className="grid gap-2">
              <Label htmlFor="column-gap">단 간격 (mm)</Label>
              <Input
                id="column-gap"
                type="number"
                min={0}
                step={0.1}
                value={gap}
                onChange={(e) => handleGapChange(Number(e.target.value))}
              />
            </div>

            {/* Per-column widths */}
            <div className="grid gap-2">
              <Label>단별 너비 (mm)</Label>
              <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                {columnWidths.map((w, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-8 shrink-0">
                      {i + 1}단
                    </span>
                    <Input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Math.round(w * 1000) / 1000}
                      onChange={(e) => handleColumnWidthChange(i, Number(e.target.value))}
                      className="flex-1"
                    />
                  </div>
                ))}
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
                  {columnWidths.reduce((sum, w) => sum + w, 0).toFixed(1)} mm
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
            <div className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center min-h-[200px]">
              {previewDocumentData ? (
                <div
                  className="relative bg-white shadow-md border border-border overflow-hidden"
                  style={{
                    width: '100%',
                    aspectRatio: `${pageWidth} / ${pageWidth * 1.2}`,
                    maxHeight: '280px',
                  }}
                >
                  <LayoutDocument data={previewDocumentData} />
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