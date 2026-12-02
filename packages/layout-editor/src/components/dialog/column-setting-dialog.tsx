import * as React from 'react';
import { ExternalLink } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Button,
  Switch,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  Separator,
  cn,
} from '@publix/ui';
import type { FrameBorderStyle, TextFrameColumnRule } from 'layout-element/react';
import { computeEqualColumnWidths, padColumnWidths, type ColumnSetting } from '../frame/column-setting';
import { ColumnSettingPanel } from '../frame/column-setting-panel';

type ColorOption = { name: string };

type FramePaddingSummary = {
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
};

const formatPaddingMm = (value: number | undefined): string =>
  value === undefined ? '-' : `${Number(value.toFixed(2))}mm`;

type ColumnTypingState = {
  columnCount: number;
  gap: number;
  columnWidths: number[];
  ruleEnabled: boolean;
  ruleWidth: number;
  ruleColor: string;
  ruleStyle: FrameBorderStyle;
  ruleInsetTop: number;
  ruleInsetBottom: number;
};

const extractColumnTypingState = (
  prop: ColumnSetting | undefined,
  editableWidth: number,
  defaultColorName: string,
): ColumnTypingState => {
  const columnCount = prop?.columnCount ?? 1;
  const gap = prop?.gap ?? 0;
  const rule = prop?.columnRule;
  return {
    columnCount,
    gap,
    columnWidths: padColumnWidths(prop?.columnWidths ?? [], columnCount, editableWidth, gap),
    ruleEnabled: rule !== undefined && rule.width > 0,
    ruleWidth: rule?.width ?? 0.25,
    ruleColor: rule?.color ?? defaultColorName,
    ruleStyle: rule?.style ?? 'solid',
    ruleInsetTop: rule?.insetTop ?? 0,
    ruleInsetBottom: rule?.insetBottom ?? 0,
  };
};

const WIDTH_DIFF_EPSILON = 1e-4;

const hasColumnTypingChanges = (
  current: ColumnTypingState,
  initial: ColumnTypingState,
): boolean => {
  if (current.columnCount !== initial.columnCount) return true;
  if (Math.abs(current.gap - initial.gap) > WIDTH_DIFF_EPSILON) return true;
  for (let i = 0; i < current.columnCount; i++) {
    if (Math.abs((current.columnWidths[i] ?? 0) - (initial.columnWidths[i] ?? 0)) > WIDTH_DIFF_EPSILON) {
      return true;
    }
  }
  if (current.ruleEnabled !== initial.ruleEnabled) return true;
  if (current.ruleEnabled) {
    if (Math.abs(current.ruleWidth - initial.ruleWidth) > WIDTH_DIFF_EPSILON) return true;
    if (current.ruleColor !== initial.ruleColor) return true;
    if (current.ruleStyle !== initial.ruleStyle) return true;
    if (Math.abs(current.ruleInsetTop - initial.ruleInsetTop) > WIDTH_DIFF_EPSILON) return true;
    if (Math.abs(current.ruleInsetBottom - initial.ruleInsetBottom) > WIDTH_DIFF_EPSILON) return true;
  }
  return false;
};

export type ColumnSettingDialogProps = {
  /** 선택된 단락 프레임의 단 설정. undefined면 비활성화. */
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
  /** 색상 스와치 목록 (단 구분선 색상 선택용). */
  colorOptions?: readonly ColorOption[];
  /** 선택 프레임의 현재 내부 여백(인셋) 요약 표시용. */
  framePadding?: FramePaddingSummary;
  /** 프레임 스타일 다이얼로그(여백 편집)로 이동하는 콜백. */
  onOpenFrameStyle?: () => void;
};

/**
 * 단(컬럼) 설정 편집 Dialog.
 *
 * 기존 ColumnSettingPopover와 달리 즉시 반영하지 않고 확인 버튼을 통해 일괄 반영한다.
 * 단일 textFrame-frame 선택 시에만 context-menu에서 열린다.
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
  colorOptions = [],
  framePadding,
  onOpenFrameStyle,
}: ColumnSettingDialogProps): React.ReactElement {
  const disabled = columnSettingProp === undefined;
  const editableWidth = editableWidthProp ?? 0;
  const defaultColorName = colorOptions[0]?.name ?? 'black';

  const initialState = React.useMemo(
    () => extractColumnTypingState(columnSettingProp, editableWidth, defaultColorName),
    [columnSettingProp, editableWidth, defaultColorName],
  );

  const [typingState, setTypingState] = React.useState<ColumnTypingState>(initialState);
  const [confirmSwitchOpen, setConfirmSwitchOpen] = React.useState(false);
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
    setTypingState(initialState);
    setConfirmSwitchOpen(false);
  }, [open, selectionKey, columnSettingProp, initialState]);

  const columnCount = typingState.columnCount;
  const gap = typingState.gap;
  const columnWidths = typingState.columnWidths;
  const hasChanges = React.useMemo(
    () => hasColumnTypingChanges(typingState, initialState),
    [typingState, initialState],
  );

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isWidthMatch = editableWidth > 0 && Math.abs(totalUsedWidth - editableWidth) < 0.05;
  const ruleSwitchDisabled = disabled || columnCount < 2;
  const ruleFieldsDisabled = ruleSwitchDisabled || !typingState.ruleEnabled;

  const buildColumnSetting = React.useCallback((): ColumnSetting => {
    const nextWidths = columnWidths.slice(0, columnCount);
    const columnRule: TextFrameColumnRule | undefined =
      columnCount >= 2 && typingState.ruleEnabled && typingState.ruleWidth > 0 && typingState.ruleColor
        ? {
            width: typingState.ruleWidth,
            color: typingState.ruleColor,
            ...(typingState.ruleStyle !== 'solid' ? { style: typingState.ruleStyle } : {}),
            ...(typingState.ruleInsetTop > 0 ? { insetTop: typingState.ruleInsetTop } : {}),
            ...(typingState.ruleInsetBottom > 0 ? { insetBottom: typingState.ruleInsetBottom } : {}),
          }
        : undefined;
    return {
      columnCount,
      columnWidths: nextWidths,
      gap,
      ...(columnRule !== undefined ? { columnRule } : {}),
    };
  }, [columnWidths, columnCount, gap, typingState]);

  const handleConfirm = React.useCallback((): void => {
    if (!isWidthMatch) return;
    onColumnSettingChange(buildColumnSetting());
    onOpenChange(false);
  }, [buildColumnSetting, onColumnSettingChange, onOpenChange, isWidthMatch]);

  const handleOpenFrameStyleClick = React.useCallback((): void => {
    if (!onOpenFrameStyle) return;
    if (hasChanges) {
      setConfirmSwitchOpen(true);
      return;
    }
    onOpenChange(false);
    onOpenFrameStyle();
  }, [hasChanges, onOpenChange, onOpenFrameStyle]);

  const handleDiscardAndSwitch = React.useCallback((): void => {
    setConfirmSwitchOpen(false);
    onOpenChange(false);
    onOpenFrameStyle?.();
  }, [onOpenChange, onOpenFrameStyle]);

  const handleApplyAndSwitch = React.useCallback((): void => {
    if (!isWidthMatch) return;
    onColumnSettingChange(buildColumnSetting());
    setConfirmSwitchOpen(false);
    onOpenChange(false);
    onOpenFrameStyle?.();
  }, [isWidthMatch, onColumnSettingChange, buildColumnSetting, onOpenChange, onOpenFrameStyle]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange} modal>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-row gap-2 items-center">
            단 설정
          </DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_auto_1fr] gap-5 items-start">
          <ColumnSettingPanel
            columnCount={columnCount}
            gap={gap}
            columnWidths={columnWidths}
            editableWidth={editableWidth}
            disabled={disabled}
            onColumnCountChange={(newCount) => {
              setTypingState((prev) => ({
                ...prev,
                columnCount: newCount,
                columnWidths: computeEqualColumnWidths(editableWidth, newCount, prev.gap),
              }));
            }}
            onGapChange={(newGap) => {
              setTypingState((prev) => ({
                ...prev,
                gap: newGap,
                columnWidths: computeEqualColumnWidths(editableWidth, prev.columnCount, newGap),
              }));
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
          <Separator orientation="vertical" className="self-stretch" />
          <div className="flex flex-col gap-3 text-xs">
            <div className={cn('flex items-center justify-between', ruleSwitchDisabled && 'opacity-50')}>
              <span className="font-medium text-foreground">단 구분선</span>
              <Switch
                checked={typingState.ruleEnabled}
                disabled={ruleSwitchDisabled}
                onCheckedChange={(checked) =>
                  setTypingState((prev) => ({ ...prev, ruleEnabled: checked }))
                }
              />
            </div>
            <div className={cn('grid grid-cols-2 gap-2', ruleFieldsDisabled && 'opacity-50')}>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">두께 (mm)</span>
                <UnitInput
                  value={typingState.ruleWidth}
                  min={0.05}
                  max={20}
                  step={0.1}
                  unit="mm"
                  disabled={ruleFieldsDisabled}
                  onChange={(v) => {
                    const num = typeof v === 'number' ? v : Number(v);
                    if (Number.isFinite(num) && num > 0) {
                      setTypingState((prev) => ({ ...prev, ruleWidth: num }));
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">선 모양</span>
                <Select
                  value={typingState.ruleStyle}
                  disabled={ruleFieldsDisabled}
                  onValueChange={(v) =>
                    setTypingState((prev) => ({ ...prev, ruleStyle: (v ?? 'solid') as FrameBorderStyle }))
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue>
                      {typingState.ruleStyle === 'dashed' ? '파선' : typingState.ruleStyle === 'dotted' ? '점선' : '실선'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="solid">실선</SelectItem>
                    <SelectItem value="dashed">파선</SelectItem>
                    <SelectItem value="dotted">점선</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {colorOptions.length > 0 && (
                <div className="col-span-2 flex flex-col gap-1">
                  <span className="text-muted-foreground">색상</span>
                  <Select
                    value={typingState.ruleColor}
                    disabled={ruleFieldsDisabled}
                    onValueChange={(v) =>
                      setTypingState((prev) => ({ ...prev, ruleColor: v ?? defaultColorName }))
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue>{typingState.ruleColor}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {colorOptions.map((c) => (
                        <SelectItem key={c.name} value={c.name}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">상단 인셋 (mm)</span>
                <UnitInput
                  value={typingState.ruleInsetTop}
                  min={0}
                  step={0.5}
                  unit="mm"
                  disabled={ruleFieldsDisabled}
                  onChange={(v) => {
                    const num = typeof v === 'number' ? v : Number(v);
                    if (Number.isFinite(num)) {
                      setTypingState((prev) => ({ ...prev, ruleInsetTop: Math.max(0, num) }));
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground">하단 인셋 (mm)</span>
                <UnitInput
                  value={typingState.ruleInsetBottom}
                  min={0}
                  step={0.5}
                  unit="mm"
                  disabled={ruleFieldsDisabled}
                  onChange={(v) => {
                    const num = typeof v === 'number' ? v : Number(v);
                    if (Number.isFinite(num)) {
                      setTypingState((prev) => ({ ...prev, ruleInsetBottom: Math.max(0, num) }));
                    }
                  }}
                />
              </div>
            </div>
            {(framePadding !== undefined || onOpenFrameStyle !== undefined) && (
              <>
                <Separator className="my-1" />
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">프레임 여백(인셋)</span>
                    {onOpenFrameStyle && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs gap-1 shrink-0"
                        onClick={handleOpenFrameStyleClick}
                      >
                        여백 편집
                        <ExternalLink className="size-3" />
                      </Button>
                    )}
                  </div>
                  <span className="text-muted-foreground tabular-nums">
                    상 {formatPaddingMm(framePadding?.paddingTop)} · 우 {formatPaddingMm(framePadding?.paddingRight)} · 하 {formatPaddingMm(framePadding?.paddingBottom)} · 좌 {formatPaddingMm(framePadding?.paddingLeft)}
                  </span>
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

    <AlertDialog open={confirmSwitchOpen} onOpenChange={setConfirmSwitchOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>적용하지 않은 변경사항이 있습니다</AlertDialogTitle>
          <AlertDialogDescription>
            단 설정의 변경사항을 적용하지 않고 프레임 스타일 다이얼로그로 이동하시겠습니까?
            {!isWidthMatch && (
              <span className="mt-2 block text-destructive">
                총 사용 너비가 편집 가능 너비와 일치하지 않아 바로 적용할 수 없습니다.
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleDiscardAndSwitch}>
            적용하지 않고 이동
          </AlertDialogAction>
          <AlertDialogAction disabled={!isWidthMatch} onClick={handleApplyAndSwitch}>
            적용 후 이동
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}