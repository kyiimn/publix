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
import { computeEqualColumnWidths, padColumnWidths } from '@/components/editor/column-setting';
import { ColumnSettingPanel } from '@/components/editor/column-setting-panel';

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
          <ColumnSettingPanel
            columnCount={columnCount}
            gap={gap}
            columnWidths={columnWidths}
            editableWidth={editableWidth}
            disabled={disabled}
            onColumnCountChange={(newCount) => {
              setTypingState(extractColumnTypingState(
                { columnCount: newCount, columnWidths: computeEqualColumnWidths(editableWidth, newCount, typingState.gap), gap: typingState.gap },
                editableWidth,
              ));
            }}
            onGapChange={(newGap) => {
              setTypingState(extractColumnTypingState(
                { columnCount, columnWidths: computeEqualColumnWidths(editableWidth, columnCount, newGap), gap: newGap },
                editableWidth,
              ));
            }}
            onColumnWidthChange={(index, value) => {
              const nextWidths = columnWidths.slice(0, columnCount);
              nextWidths[index] = value;
              setTypingState((prev) => ({
                ...prev,
                columnWidths: padColumnWidths(nextWidths, columnCount, editableWidth, gap),
              }));
            }}
            showSummary
          />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>취소</Button>
          <Button onClick={handleConfirm} disabled={!isWidthMatch}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}