import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
} from '@publix/ui';
import { Droplet, Palette } from 'lucide-react';
import { ColorSwatchLabel, NULL_VALUE, type ColorOption } from '../../text-style';
import type { PartialFrameStyle } from '../frame-style';
import { type FrameSectionCommonProps } from './frame-section-shared';

export type FrameFillOpacitySectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  colorOptions: ColorOption[];
};

/**
 * 배경·투명도 섹션 — 배경색, 배경 투명도(0~100%), 객체 전체 투명도(0~100%).
 * 직선(`shape === 'line'`)일 때는 배경색/배경 투명도를 숨기고 전체 투명도만 노출한다.
 */
export const FrameFillOpacitySection = ({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  disabled = false,
  allowUnset = false,
  layout = 'form',
}: FrameFillOpacitySectionProps): React.ReactElement => {
  const isLine = (frameStyle.shape ?? 'rect') === 'line';
  const bgOpacityPct = frameStyle.backgroundOpacity !== undefined
    ? Math.round(frameStyle.backgroundOpacity * 100)
    : allowUnset
      ? null
      : 100;
  const opacityPct = frameStyle.opacity !== undefined
    ? Math.round(frameStyle.opacity * 100)
    : allowUnset
      ? null
      : 100;

  return (
    <div className="flex flex-col gap-3">
      {!isLine && (
        <div className={layout === 'compact' ? 'flex items-center gap-2 min-w-0' : 'flex items-center gap-2 min-w-0 max-w-64'}>
          <Palette className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배경색</span>
          <Select
            disabled={disabled}
            value={frameStyle.backgroundColor ?? NULL_VALUE}
            onValueChange={(value) => {
              onFrameStyleChange({
                backgroundColor: value === NULL_VALUE ? undefined : String(value),
              });
            }}
          >
            <SelectTrigger aria-label="배경색" className="flex-1 min-w-0">
              <SelectValue>
                {frameStyle.backgroundColor ? (
                  <ColorSwatchLabel name={frameStyle.backgroundColor} colorOptions={colorOptions} />
                ) : (
                  '없음'
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NULL_VALUE}>없음</SelectItem>
              {colorOptions.map((opt) => (
                <SelectItem key={opt.name} value={opt.name}>
                  <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {!isLine && (
        <div className="flex items-center gap-2 min-w-0">
          <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배경 투명도</span>
          <Slider
            aria-label="배경 투명도"
            disabled={disabled}
            className="flex-1"
            min={0}
            max={100}
            step={1}
            value={[bgOpacityPct ?? 100]}
            onValueChange={(value) => {
              const pct = Array.isArray(value) ? value[0] : value;
              if (pct == null) return;
              onFrameStyleChange({ backgroundOpacity: pct / 100 });
            }}
          />
          <span className="text-xs tabular-nums w-10 text-right shrink-0">
            {bgOpacityPct !== null ? `${bgOpacityPct}%` : '혼합'}
          </span>
        </div>
      )}

      <div className="flex items-center gap-2 min-w-0">
        <Droplet className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">전체 투명도</span>
        <Slider
          aria-label="전체 투명도"
          disabled={disabled}
          className="flex-1"
          min={0}
          max={100}
          step={1}
          value={[opacityPct ?? 100]}
          onValueChange={(value) => {
            const pct = Array.isArray(value) ? value[0] : value;
            if (pct == null) return;
            onFrameStyleChange({ opacity: pct / 100 });
          }}
        />
        <span className="text-xs tabular-nums w-10 text-right shrink-0">
          {opacityPct !== null ? `${opacityPct}%` : '혼합'}
        </span>
      </div>
    </div>
  );
};
