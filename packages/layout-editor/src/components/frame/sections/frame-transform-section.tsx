import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
  UnitInput,
} from '@publix/ui';
import { AlignVerticalJustifyCenter, RotateCw } from 'lucide-react';
import type { FramePosition } from 'layout-element/react';
import { NULL_VALUE } from '../../text-style';
import { BOX_POSITION_OPTIONS } from '../frame-position';
import type { PartialFrameStyle } from '../frame-style';
import type { FrameDimensions } from '../../util/layout-editor-utils';
import { nullableUnitChange, type FrameSectionCommonProps } from './frame-section-shared';

export type FrameTransformSectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  showNullOption?: boolean;
  /** 상단 헤더 등에서 위치 기준 컨트롤을 이미 노출하는 경우 중복 렌더링을 생략한다. */
  hidePositionControl?: boolean;
};

/**
 * 변형·배치 섹션 — X/Y/W/H 좌표·크기, 회전 각도, 위치 기준(정적/절대).
 */
export const FrameTransformSection = ({
  frameStyle,
  onFrameStyleChange,
  frameDimensions,
  onFrameDimensionChange,
  disabled = false,
  layout = 'form',
  showNullOption = false,
  hidePositionControl = false,
  idPrefix,
}: FrameTransformSectionProps): React.ReactElement => {
  const autoId = React.useId();
  const prefix = idPrefix ?? autoId;
  const isLine = (frameStyle.shape ?? 'rect') === 'line';
  const effectivePosition = frameStyle.position ?? frameDimensions?.position;
  const isStatic = Boolean(frameDimensions && !frameDimensions.mixedPosition && effectivePosition === 'static');
  const xUnit = isStatic ? '단' : 'mm';
  const yUnit = isStatic ? '라인' : 'mm';
  const dimDisabled = disabled || !frameDimensions || frameDimensions.mixedPosition || !onFrameDimensionChange;

  const dimValue = (field: 'x' | 'y' | 'w' | 'h'): number | null =>
    frameDimensions && !frameDimensions.mixedPosition ? (frameDimensions[field] ?? null) : null;

  const gridClass = layout === 'compact' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2.5';

  return (
    <div className="flex flex-col gap-2.5">
      {frameDimensions !== undefined && (
        <>
          {frameDimensions.mixedPosition && (
            <p className="text-[11px] text-muted-foreground">
              선택된 프레임의 위치 기준(정적/절대)이 혼합되어 좌표·크기를 편집할 수 없습니다.
            </p>
          )}
          <div className={gridClass}>
            {(['x', 'y', 'w', ...(isLine ? [] : ['h' as const])] as const).map((field) => {
              const isHorizontal = field === 'x' || field === 'w';
              const unit = isHorizontal ? xUnit : yUnit;
              const label = field.toUpperCase();
              return (
                <div key={field} className="flex items-center gap-1.5 min-w-0">
                  <label htmlFor={`${prefix}-dim-${field}`} className="w-4 shrink-0 text-right text-xs text-muted-foreground">
                    {label}
                  </label>
                  <UnitInput
                    id={`${prefix}-dim-${field}`}
                    disabled={dimDisabled}
                    value={dimValue(field)}
                    onChange={nullableUnitChange((v) => {
                      if (v !== null) onFrameDimensionChange?.(field, v);
                    })}
                    unit={unit}
                    step={isStatic ? 1 : 0.1}
                    min={field === 'w' || field === 'h' ? 0 : undefined}
                    maxDecimalDigits={isStatic ? 0 : 2}
                    showStepButtons2={layout === 'form'}
                    className="flex-1 min-w-0"
                  />
                </div>
              );
            })}
          </div>
        </>
      )}

      <div className={layout === 'compact' || hidePositionControl ? 'flex flex-col gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5'}>
        <div className="flex items-center gap-2 min-w-0">
          <RotateCw className="size-3.5 shrink-0 text-muted-foreground" />
          <label htmlFor={`${prefix}-rotation`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">회전</label>
          <UnitInput
            id={`${prefix}-rotation`}
            disabled={disabled}
            value={frameStyle.rotation ?? null}
            onChange={nullableUnitChange((v) => {
              if (v !== null) {
                const clamped = Math.max(-360, Math.min(360, v));
                onFrameStyleChange({ rotation: clamped });
              }
            })}
            unit="°"
            min={-360}
            max={360}
            step={1}
            showStepButtons2={layout === 'form'}
            className="flex-1 min-w-0"
          />
        </div>

        {!hidePositionControl && (
          <div className="flex items-center gap-2 min-w-0">
          <AlignVerticalJustifyCenter className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">위치 기준</span>
          {layout === 'compact' ? (
            <ToggleGroup
              multiple={false}
              value={frameStyle.position ? [frameStyle.position] : []}
              onValueChange={(vals) => {
                const next = vals[0] as FramePosition | undefined;
                if (next) onFrameStyleChange({ position: next });
              }}
              disabled={disabled}
              className="flex-1 justify-end"
            >
              <ToggleGroupItem value="static" aria-label="정적 (컬럼 기반)" className="h-7 px-2 text-xs">
                정적
              </ToggleGroupItem>
              <ToggleGroupItem value="absolute" aria-label="절대 (mm 좌표)" className="h-7 px-2 text-xs">
                절대
              </ToggleGroupItem>
            </ToggleGroup>
          ) : (
            <Select
              disabled={disabled}
              value={frameStyle.position ?? NULL_VALUE}
              onValueChange={(value) => {
                if (value !== NULL_VALUE) {
                  onFrameStyleChange({ position: value as FramePosition });
                }
              }}
            >
              <SelectTrigger aria-label="위치 기준" className="flex-1 min-w-0">
                <SelectValue>
                  <span className="truncate">
                    {frameStyle.position != null
                      ? (BOX_POSITION_OPTIONS.find((o) => o.value === frameStyle.position)?.label ?? '정적 (컬럼 기반)')
                      : '선택안함'}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {BOX_POSITION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          </div>
        )}
      </div>
    </div>
  );
};
