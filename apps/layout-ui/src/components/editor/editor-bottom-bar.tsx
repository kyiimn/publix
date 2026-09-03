import * as React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { UnitInput } from '@/components/ui/unit-input';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BorderTopIcon, BorderRightIcon, BorderBottomIcon, BorderLeftIcon } from '@/icons';
import type { BoxDimensions } from '@/components/editor/layout-editor-utils';

export type { BoxDimensions };

type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';

type EditorBottomBarProps = {
  aiFitMode?: 'auto' | 'manual';
  onAiFitModeChange?: (mode: 'auto' | 'manual') => void;
  boxDimensions?: BoxDimensions;
  onBoxDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: PaddingField, value: number) => void;
};

const EditorBottomBarImpl = ({
  aiFitMode,
  onAiFitModeChange,
  boxDimensions,
  onBoxDimensionChange,
  onPaddingChange,
}: EditorBottomBarProps): React.ReactElement => {
  const isStatic = boxDimensions && !boxDimensions.mixedPosition && boxDimensions.position === 'static';
  const xUnit = isStatic ? '단' : 'mm';
  const yUnit = isStatic ? '라인' : 'mm';
  const wUnit = xUnit;
  const hUnit = yUnit;

  const disabled = !boxDimensions || boxDimensions.mixedPosition;

  const handleChange = (field: 'x' | 'y' | 'w' | 'h') => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onBoxDimensionChange?.(field, v);
  };

  const handlePaddingChange = (field: PaddingField) => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const v = Number(e.target.value);
    if (isNaN(v)) return;
    onPaddingChange?.(field, v);
  };

  const paddingDisabled = disabled;
  const paddingValue = (field: PaddingField): number | null => {
    if (!boxDimensions || boxDimensions.mixedPosition) return null;
    return boxDimensions[field] ?? null;
  };

  const PADDING_FIELDS: ReadonlyArray<{ field: PaddingField; icon: React.FC<React.SVGProps<SVGSVGElement>>; label: string; side: string }> = [
    { field: 'pt', icon: BorderTopIcon, label: '여백 위', side: '위' },
    { field: 'pr', icon: BorderRightIcon, label: '여백 오른쪽', side: '오른쪽' },
    { field: 'pb', icon: BorderBottomIcon, label: '여백 아래', side: '아래' },
    { field: 'pl', icon: BorderLeftIcon, label: '여백 왼쪽', side: '왼쪽' },
  ];

  return (
    <div className="flex items-center gap-2 border-t bg-card px-3 py-1">
      {aiFitMode && onAiFitModeChange && (
        <>
          <Tooltip>
            <Tabs
              value={aiFitMode}
              onValueChange={(value): void => {
                if (value === 'auto' || value === 'manual') onAiFitModeChange(value);
              }}
              className="flex-row gap-0"
            >
              <TooltipTrigger
                render={
                  <TabsList className="h-7" aria-label="AI 자동 맞춤">
                    <TabsTrigger value="manual" className="px-2 text-xs">수동 맞춤</TabsTrigger>
                    <TabsTrigger value="auto" className="px-2 text-xs">자동 맞춤</TabsTrigger>
                  </TabsList>
                }
              />
            </Tabs>
            <TooltipContent>AI 글자수 맞춤 (수동: 직접 실행 / 자동: 오버플로우 시 자동 압축)</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" />
        </>
      )}
      <label className="text-sm pl-1">위치</label>
      <Tooltip>
        <TooltipTrigger render={(props) => (
          <span {...props} className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground cursor-default">X</span>
            <UnitInput
              value={boxDimensions && !boxDimensions.mixedPosition ? (boxDimensions.x ?? null) : null}
              onChange={handleChange('x')}
              unit={xUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={disabled}
              variant="compact"
              showStepButtons2
              className="w-24"
            />
          </span>
        )} />
        <TooltipContent>{isStatic ? '가로 위치 (단)' : '가로 위치 (mm)'}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={(props) => (
          <span {...props} className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground cursor-default">Y</span>
            <UnitInput
              value={boxDimensions && !boxDimensions.mixedPosition ? (boxDimensions.y ?? null) : null}
              onChange={handleChange('y')}
              unit={yUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={disabled}
              variant="compact"
              showStepButtons2
              className="w-24"
            />
          </span>
        )} />
        <TooltipContent>{isStatic ? '세로 위치 (라인)' : '세로 위치 (mm)'}</TooltipContent>
      </Tooltip>

      <Separator orientation="vertical" />
      <label className="text-sm pl-1">크기</label>
      <Tooltip>
        <TooltipTrigger render={(props) => (
          <span {...props} className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground cursor-default">W</span>
            <UnitInput
              value={boxDimensions && !boxDimensions.mixedPosition ? (boxDimensions.w ?? null) : null}
              onChange={handleChange('w')}
              unit={wUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={disabled}
              variant="compact"
              showStepButtons2
              className="w-24"
            />
          </span>
        )} />
        <TooltipContent>{isStatic ? '너비 (단)' : '너비 (mm)'}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={(props) => (
          <span {...props} className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground cursor-default">H</span>
            <UnitInput
              value={boxDimensions && !boxDimensions.mixedPosition ? (boxDimensions.h ?? null) : null}
              onChange={handleChange('h')}
              unit={hUnit}
              step={isStatic ? 1 : 0.1}
              maxDecimalDigits={isStatic ? 0 : 2}
              disabled={disabled}
              variant="compact"
              showStepButtons2
              className="w-24"
            />
          </span>
        )} />
        <TooltipContent>{isStatic ? '높이 (라인)' : '높이 (mm)'}</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      <label className="text-sm pl-1">여백</label>
      {PADDING_FIELDS.map(({ field, icon: Icon, label, side }) => (
        <Tooltip key={field}>
          <TooltipTrigger
            render={(props) => (
              <span {...props} className="flex items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={paddingDisabled}
                  className={cn('size-7', paddingDisabled && 'opacity-50')}
                  aria-label={`${side} 여백 적용`}
                  onClick={() => onPaddingChange?.(field, paddingValue(field) === 0 ? 2 : 0)}
                >
                  <Icon className="size-4" />
                </Button>
                <UnitInput
                  value={paddingValue(field)}
                  onChange={handlePaddingChange(field)}
                  unit="mm"
                  step={0.5}
                  maxDecimalDigits={1}
                  min={0}
                  disabled={paddingDisabled}
                  variant="compact"
                  showStepButtons2
                  className="w-24"
                />
              </span>
            )}
          />
          <TooltipContent>{label} (mm)</TooltipContent>
        </Tooltip>
      ))}
      <div className="flex-1" />
    </div>
  );
};

export const EditorBottomBar = React.memo(EditorBottomBarImpl);