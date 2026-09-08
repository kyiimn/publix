/**
 * 단 설정 편집 공통 패널.
 * ColumnSettingDialog, DocumentSettingDialog, PageStructDialog가
 * 동일한 단 설정 UI(단 수/단 간격/단별 너비/요약)를 공유하도록 추출한 controlled component.
 *
 * - 단 수/간격 변경은 값이 실제로 바뀐 경우에만 콜백을 발화한다.
 *   (값 수정 없이 포커스만 이동하면 단별 너비가 보존된다)
 * - 값이 실제로 변경되면 부모가 단 수와 간격을 바탕으로 단 너비를
 *   균등 분배(computeEqualColumnWidths + padColumnWidths)하여 재계산한다.
 * - 단별 너비 입력은 즉시 반영이며, 초과/여백 상태를 요약으로 표시할 수 있다.
 */
import * as React from 'react';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import {
  MAX_COLUMNS,
  MIN_COLUMNS,
} from '@/components/editor/column-setting';

const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

export interface ColumnSettingPanelProps {
  /** 현재 단 수 (1–10) */
  columnCount: number;
  /** 현재 단 간격 (mm) */
  gap: number;
  /** 단별 너비 배열 (mm). 길이 MAX_COLUMNS, columnCount 이하 인덱스만 활성 */
  columnWidths: number[];
  /** 편집 가능 너비(mm). 초과/여백 계산에 사용 */
  editableWidth: number;
  /** 전체 비활성화 여부 */
  disabled?: boolean;
  /**
   * 단 수 변경 시 호출. 값이 실제로 변경된 경우에만 발화한다.
   * 단 너비는 단 수와 간격을 바탕으로 균등 분배하여 부모가 재계산한다.
   */
  onColumnCountChange: (columnCount: number) => void;
  /** 단 간격 변경 시 호출. 값이 실제로 변경된 경우에만 발화한다. */
  onGapChange: (gap: number) => void;
  /** 단별 너비 변경 시 호출 (인덱스, 새 값) */
  onColumnWidthChange: (index: number, width: number) => void;
  /** 편집 가능 너비 대비 사용 너비 요약 표시 여부 */
  showSummary?: boolean;
  /** 단별 너비 UnitInput의 step. 미지정 시 0.1 */
  widthStep?: number;
}

/**
 * 단 설정 편집 공통 패널.
 * 단 수, 단 간격, 단별 너비 입력과 (옵션) 너비 요약을 렌더링한다.
 */
export function ColumnSettingPanel({
  columnCount,
  gap,
  columnWidths,
  editableWidth,
  disabled = false,
  onColumnCountChange,
  onGapChange,
  onColumnWidthChange,
  showSummary = true,
  widthStep = 0.1,
}: ColumnSettingPanelProps): React.ReactElement {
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
  const isWidthMatch = editableWidth > 0 && Math.abs(totalUsedWidth - editableWidth) < 0.05;

  const handleColumnCountInput = React.useCallback(
    (value: number) => {
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, value));
      if (clamped === columnCount) return;
      onColumnCountChange(clamped);
    },
    [columnCount, onColumnCountChange],
  );

  const handleGapInput = React.useCallback(
    (value: number) => {
      const clamped = Math.max(0, value);
      if (clamped === gap) return;
      onGapChange(clamped);
    },
    [gap, onGapChange],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2">
        <div className="grid grid-cols-[2fr_3fr] gap-4">
          <div className="grid gap-2">
            <Label htmlFor="panel-column-count">단 수</Label>
            <UnitInput
              id="panel-column-count"
              disabled={disabled}
              value={columnCount}
              onChange={(e) => handleColumnCountInput(Number(e.target.value))}
              unit=""
              step={1}
              min={MIN_COLUMNS}
              max={MAX_COLUMNS}
              showStepButtons
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="panel-column-gap">단 간격</Label>
            <UnitInput
              id="panel-column-gap"
              disabled={disabled}
              value={Math.round(gap * 10) / 10}
              onChange={(e) => handleGapInput(Number(e.target.value))}
              unit="mm"
              step={0.1}
              min={0}
              showStepButtons
              className="w-full"
            />
          </div>
        </div>
      </div>

      <div className="grid gap-2">
        <Label>단별 너비</Label>
        <div className="flex flex-col gap-1.5">
          {ALL_COLUMN_INDICES.map((i) => {
            const active = i < columnCount;
            return (
              <div key={i} className={cn('flex items-center gap-2', !active && 'opacity-40')}>
                <span className="text-xs text-muted-foreground w-8 shrink-0">
                  {i + 1}단
                </span>
                <UnitInput
                  value={Math.round((columnWidths[i] ?? 0) * 1000) / 1000}
                  onChange={(e) => onColumnWidthChange(i, Number(e.target.value))}
                  unit="mm"
                  step={widthStep}
                  min={0}
                  disabled={disabled || !active}
                  className="flex-1"
                />
              </div>
            );
          })}
        </div>
      </div>

      {showSummary && (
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
            <span className={cn('font-mono', isOverflow && 'text-destructive')}>
              {totalUsedWidth.toFixed(1)} mm
            </span>
          </div>
          {isOverflow && (
            <>
              <Separator />
              <div className="text-destructive flex justify-between font-medium">
                <span>초과 너비</span>
                <span className="font-mono">{(remainingWidth * -1).toFixed(1)} mm</span>
              </div>
            </>
          )}
          {!isOverflow && !isWidthMatch && editableWidth > 0 && (
            <>
              <Separator />
              <div className="text-muted-foreground flex justify-between font-medium">
                <span>남은 여백</span>
                <span className="font-mono">{remainingWidth.toFixed(1)} mm</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}