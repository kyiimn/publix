import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { cn } from '@/lib/utils';
import { Columns3, RulerDimensionLine } from 'lucide-react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import {
  computeEqualColumnWidths,
} from '@/components/editor/column-setting';
import { Separator } from '@/components/ui/separator';

const MAX_COLUMNS = 10;
const MIN_COLUMNS = 1;

const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

/**
 * Pad or trim column widths array to always have MAX_COLUMNS entries.
 * Missing entries are filled with equal-width defaults.
 *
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

export type ColumnSettingDialogProps = {
  /** 선택된 단락 박스의 단 설정. undefined면 비활성화. */
  columnSetting: ColumnSetting | undefined;
  /** 확인 시 단 설정 변경을 일괄 적용할 콜백. */
  onColumnSettingChange: (setting: ColumnSetting) => void;
  /** 편집 가능 내부 너비(mm). 단 너비 계산 및 오버플로 감지에 사용. */
  editableWidth: number | undefined;
  /** Dialog 열림 상태. */
  open: boolean;
  /** Dialog 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 다이얼로그가 열릴 때
   * 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
};

/**
 * 단(컬럼) 설정 편집 Dialog.
 *
 * 기존 ColumnSettingPopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 단일 paragraph-box 선택 시에만 context-menu에서 열린다.
 *
 * @param props - {@link ColumnSettingDialogProps}
 * @returns Dialog React 요소
 */
export function ColumnSettingDialog({
  columnSetting: columnSettingProp,
  onColumnSettingChange,
  editableWidth: editableWidthProp,
  open,
  onOpenChange,
  selectionKey,
}: ColumnSettingDialogProps): React.ReactElement {
  const disabled = columnSettingProp === undefined;
  const editableWidth = editableWidthProp ?? 0;

  const [typingState, setTypingState] = React.useState<ColumnTypingState>(() =>
    extractColumnTypingState(columnSettingProp, editableWidth),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevColumnSettingRef = React.useRef(columnSettingProp);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const columnSettingChanged = prevColumnSettingRef.current !== columnSettingProp;
    if (!openChanged && !keyChanged && !columnSettingChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevColumnSettingRef.current = columnSettingProp;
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
  /** 총 사용 너비가 편집 가능 너비와 정확히 일치하는지 여부 (부동소수점 오차 허용) */
  const isWidthMatch = editableWidth > 0 && Math.abs(totalUsedWidth - editableWidth) < 0.05;

  const handleConfirm = React.useCallback((): void => {
    if (!isWidthMatch) return;
    const nextWidths = columnWidths.slice(0, columnCount);
    const next: ColumnSetting = { columnCount, columnWidths: nextWidths, gap };
    onColumnSettingChange(next);
    onOpenChange(false);
  }, [columnWidths, columnCount, gap, onColumnSettingChange, onOpenChange, isWidthMatch]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="max-w-72 max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            단 설정
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          {/* Column count and gap */}
          <div className="flex flex-row gap-2 items-center">
            <Label className="w-16 text-xs text-muted-foreground" htmlFor="dialog-column-count">단 수</Label>
            <UnitInput
              id="dialog-column-count"
              disabled={disabled}
              value={columnCount}
              onChange={(e) => {
                const newCount = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Number(e.target.value)));
                if (newCount === columnCount) {
                  // 값 변경 없이 포커스만 이동한 경우 — 기존 단너비 보존
                  return;
                }
                // 단 수가 실제로 변경됨 — 기존 단너비 비율을 유지하며 새 단 수에 재분배
                const oldWidths = columnWidths.slice(0, columnCount);
                const oldTotal = oldWidths.reduce((s, w) => s + w, 0);
                const totalGaps = newCount > 1 ? typingState.gap * (newCount - 1) : 0;
                const availableWidth = Math.max(0, editableWidth - totalGaps);
                let newWidths: number[];
                if (oldTotal > 0 && availableWidth > 0) {
                  // 기존 비율을 유지하며 재분배
                  const ratio = availableWidth / oldTotal;
                  newWidths = Array.from({ length: newCount }, (_, i) =>
                    i < oldWidths.length
                      ? Math.round(oldWidths[i]! * ratio * 1000) / 1000
                      : Math.round((availableWidth / newCount) * 1000) / 1000,
                  );
                } else {
                  newWidths = computeEqualColumnWidths(editableWidth, newCount, typingState.gap);
                }
                setTypingState(extractColumnTypingState(
                  { columnCount: newCount, columnWidths: newWidths, gap: typingState.gap },
                  editableWidth,
                ));
              }}
              step={1}
              showStepButtons2
              min={MIN_COLUMNS}
              max={MAX_COLUMNS}
            />
          </div>
          <div className="flex flex-row gap-2 items-center">
            <Label className="w-16 text-xs text-muted-foreground" htmlFor="dialog-column-gap">단 간격</Label>
            <UnitInput
              id="dialog-column-gap"
              disabled={disabled}
              value={Math.round(gap * 10) / 10}
              onChange={(e) => {
                const newGap = Math.max(0, Number(e.target.value));
                if (newGap === gap) {
                  return;
                }
                // 갭 변경 시 기존 단너비 비율을 유지하며 여백 재분배
                const oldWidths = columnWidths.slice(0, columnCount);
                const oldTotal = oldWidths.reduce((s, w) => s + w, 0);
                const totalGaps = columnCount > 1 ? newGap * (columnCount - 1) : 0;
                const availableWidth = Math.max(0, editableWidth - totalGaps);
                let newWidths: number[];
                if (oldTotal > 0 && availableWidth > 0) {
                  const ratio = availableWidth / oldTotal;
                  newWidths = oldWidths.map((w) =>
                    Math.round(w * ratio * 1000) / 1000,
                  );
                } else {
                  newWidths = computeEqualColumnWidths(editableWidth, columnCount, newGap);
                }
                setTypingState(extractColumnTypingState(
                  { columnCount: columnCount, columnWidths: newWidths, gap: newGap },
                  editableWidth,
                ));
              }}
              unit="mm"
              step={0.1}
              min={0}
              showStepButtons2
            />
          </div>

          <Separator />
          {/* Per-column widths */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-1.5">
              {ALL_COLUMN_INDICES.map((i) => {
                const active = i < columnCount;
                return (
                  <div key={i} className={cn('flex items-center gap-2', !active && 'opacity-40')}>
                    <span className="text-xs text-muted-foreground w-12 shrink-0">
                      {i + 1}단
                    </span>
                    <UnitInput
                      disabled={disabled || !active}
                      value={Math.round((columnWidths[i] ?? 0) * 1000) / 1000}
                      onChange={(e) => {
                        const nextWidths = columnWidths.slice(0, columnCount);
                        nextWidths[i] = Number(e.target.value);
                        setTypingState((prev) => ({
                          ...prev,
                          columnWidths: padColumnWidths(nextWidths, columnCount, editableWidth, gap),
                        }));
                      }}
                      unit="mm"
                      step={0.1}
                      min={0}
                      showStepButtons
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
            {isOverflow && (<>
              <Separator />
              <div className="text-destructive flex justify-between font-medium">
                <span>초과 너비</span>
                <span className='font-mono'>{(remainingWidth * -1).toFixed(1)} mm</span>
              </div>
            </>
            )}
            {!isOverflow && !isWidthMatch && editableWidth > 0 && (<>
              <Separator />
              <div className="text-destructive flex justify-between font-medium">
                <span>남은 여백</span>
                <span className='font-mono'>{remainingWidth.toFixed(1)} mm</span>
              </div>
            </>
            )}

          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm} disabled={!isWidthMatch}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}