import * as React from 'react';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { Circle, Link2, Square, Unlink2 } from 'lucide-react';
import { unpackBorderRadius, type FrameBorderStyle, type FrameShape } from 'layout-element/react';
import { BorderStyleSolidIcon } from '../../../icons';
import { ColorSwatchLabel, FieldLabel, NULL_VALUE, type ColorOption } from '../../text-style';
import {
  BORDER_SIDES,
  BOX_BORDER_STYLE_OPTIONS,
  CORNER_RADIUS_FIELDS,
  STYLE_ICON_MAP,
  getUniformSideValue,
  setCornerRadius,
  toBulkRadius,
  type PartialFrameStyle,
} from '../frame-style';
import {
  nullableUnitChange,
  useUniformLink,
  type FrameSectionCommonProps,
} from './frame-section-shared';

export type FrameBorderSectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  colorOptions: ColorOption[];
};

/**
 * 테두리·모양 섹션 — 모양(사각형/타원), 테두리 4면 두께(링크 토글), 선 종류/색상, 모서리 둥글기.
 */
export const FrameBorderSection = ({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: FrameBorderSectionProps): React.ReactElement => {
  const autoId = React.useId();
  const prefix = idPrefix ?? autoId;
  const uniformWidth = getUniformSideValue(
    frameStyle.borderTopWidth,
    frameStyle.borderRightWidth,
    frameStyle.borderBottomWidth,
    frameStyle.borderLeftWidth,
  );
  const [widthLinked, setWidthLinked] = useUniformLink(uniformWidth !== null);

  const initialBulkRadius = toBulkRadius(frameStyle.borderRadius);
  const isUniformRadius =
    frameStyle.borderRadius === undefined ||
    typeof frameStyle.borderRadius === 'number' ||
    initialBulkRadius !== null;
  const [radiusBulk, setRadiusBulk] = useUniformLink(isUniformRadius);

  const currentShape = frameStyle.shape ?? (allowUnset ? undefined : 'rect');
  const radiusDisabled = disabled || currentShape === 'ellipse';
  const widthGridClass = layout === 'compact' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';
  const metaGridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className="flex flex-col gap-2.5">
      {/* 모양 / 스타일 / 색상 */}
      <div className={metaGridClass}>
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="모양" className="w-20" />
          <Select
            value={currentShape ?? NULL_VALUE}
            onValueChange={(v) => {
              if (v !== NULL_VALUE) {
                onFrameStyleChange({ shape: v as FrameShape });
              }
            }}
            items={[
              ...(allowUnset ? [{ value: NULL_VALUE, label: '선택안함' }] : []),
              { value: 'rect', label: '사각형' },
              { value: 'ellipse', label: '타원' },
            ]}
          >
            <SelectTrigger disabled={disabled} aria-label="모양" className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {(() => {
                  if (!currentShape) {
                    return <span className="truncate text-muted-foreground">선택안함</span>;
                  }
                  const Icon = currentShape === 'ellipse' ? Circle : Square;
                  const label = currentShape === 'ellipse' ? '타원' : '사각형';
                  return (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                  );
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              <SelectItem value="rect">
                <span className="flex items-center gap-1.5">
                  <Square className="size-3.5 shrink-0" />
                  <span>사각형</span>
                </span>
              </SelectItem>
              <SelectItem value="ellipse">
                <span className="flex items-center gap-1.5">
                  <Circle className="size-3.5 shrink-0" />
                  <span>타원</span>
                </span>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="스타일" className="w-20" />
          <Select
            disabled={disabled}
            value={frameStyle.borderStyle ?? (allowUnset ? NULL_VALUE : 'solid')}
            onValueChange={(value) => {
              if (value !== NULL_VALUE) {
                onFrameStyleChange({ borderStyle: value as FrameBorderStyle });
              }
            }}
          >
            <SelectTrigger aria-label="테두리 스타일" className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {(() => {
                  const current = frameStyle.borderStyle;
                  if (!current && allowUnset) {
                    return <span className="truncate text-muted-foreground">선택안함</span>;
                  }
                  const effective = current ?? 'solid';
                  const Icon = STYLE_ICON_MAP[effective] ?? BorderStyleSolidIcon;
                  const label = BOX_BORDER_STYLE_OPTIONS.find((o) => o.value === effective)?.label ?? '실선';
                  return (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Icon width={14} height={14} className="shrink-0" />
                      <span className="truncate">{label}</span>
                    </span>
                  );
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {BOX_BORDER_STYLE_OPTIONS.map((option) => {
                const Icon = STYLE_ICON_MAP[option.value] ?? BorderStyleSolidIcon;
                return (
                  <SelectItem key={option.value} value={option.value}>
                    <span className="flex items-center gap-1.5">
                      <Icon width={14} height={14} className="shrink-0" />
                      <span>{option.label}</span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="색상" className="w-20" />
          <Select
            disabled={disabled}
            value={frameStyle.borderColor ?? NULL_VALUE}
            onValueChange={(value) => {
              onFrameStyleChange({
                borderColor: value === NULL_VALUE ? undefined : String(value),
              });
            }}
          >
            <SelectTrigger aria-label="테두리 색상" className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {frameStyle.borderColor ? (
                  <ColorSwatchLabel name={frameStyle.borderColor} colorOptions={colorOptions} />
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
      </div>

      {/* 테두리 두께 (링크 토글) */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">
            {widthLinked ? '테두리 일괄 두께' : '면별 테두리 두께'}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={disabled}
            title={widthLinked ? '테두리 개별 편집' : '테두리 일괄 편집'}
            aria-label={widthLinked ? '테두리 개별 편집' : '테두리 일괄 편집'}
            onClick={() => setWidthLinked((prev) => !prev)}
          >
            {widthLinked ? <Link2 className="size-3.5" /> : <Unlink2 className="size-3.5" />}
          </Button>
        </div>

        {widthLinked ? (
          <div className={layout === 'compact' ? 'flex flex-col gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2'}>
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel
                label="두께"
                htmlFor={`${prefix}-border-all`}
                className="w-20"
              />
              <UnitInput
                id={`${prefix}-border-all`}
                disabled={disabled}
                value={uniformWidth}
                onChange={nullableUnitChange((v) => {
                  if (v === null) return;
                  const next = Math.max(0, v);
                  onFrameStyleChange({
                    borderTopWidth: next,
                    borderRightWidth: next,
                    borderBottomWidth: next,
                    borderLeftWidth: next,
                  });
                })}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons2={layout === 'form'}
                className="flex-1 min-w-0"
              />
            </div>
          </div>
        ) : (
          <div className={widthGridClass}>
            {BORDER_SIDES.map(({ key, label }) => (
              <div key={key} className="flex items-center gap-2 min-w-0">
                <FieldLabel
                  label={label}
                  htmlFor={`${prefix}-${key}`}
                  className="w-12"
                />
                <UnitInput
                  id={`${prefix}-${key}`}
                  disabled={disabled}
                  value={frameStyle[key] ?? null}
                  onChange={nullableUnitChange((v) => {
                    if (v !== null) {
                      onFrameStyleChange({ [key]: Math.max(0, v) });
                    }
                  })}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2={layout === 'form'}
                  className="flex-1 min-w-0"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 모서리 둥글기 */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">모서리 둥글기</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={radiusDisabled}
            onClick={() => setRadiusBulk((prev) => !prev)}
            title={radiusBulk ? '모서리별 편집' : '일괄 편집'}
          >
            {radiusBulk ? <Link2 className="size-3.5" /> : <Unlink2 className="size-3.5" />}
          </Button>
        </div>

        {currentShape === 'ellipse' ? (
          <span className="text-xs text-muted-foreground/70">타원에서는 모서리 둥글기가 무시됩니다</span>
        ) : radiusBulk ? (
          <div className={layout === 'compact' ? 'flex flex-col gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2'}>
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel
                label="반경"
                htmlFor={`${prefix}-radius-all`}
                className="w-20"
              />
              <UnitInput
                id={`${prefix}-radius-all`}
                disabled={radiusDisabled}
                value={initialBulkRadius ?? (frameStyle.borderRadius === undefined && allowUnset ? null : 0)}
                onChange={nullableUnitChange((v) => {
                  const next = v === null ? 0 : Math.max(0, v);
                  onFrameStyleChange({ borderRadius: next === 0 ? 0 : next });
                })}
                unit="mm"
                step={0.5}
                min={0}
                showStepButtons2={layout === 'form'}
                className="flex-1 min-w-0"
              />
            </div>
          </div>
        ) : (
          <div className={widthGridClass}>
            {CORNER_RADIUS_FIELDS.map(({ corner, label }) => {
              const cornerId = layout === 'compact' ? `${prefix}-corner-radius-${corner}` : `corner-radius-${corner}`;
              return (
                <div key={corner} className="flex items-center gap-2 min-w-0">
                  <FieldLabel
                    label={label}
                    htmlFor={cornerId}
                    className="w-12"
                  />
                  <UnitInput
                    disabled={radiusDisabled}
                    id={cornerId}
                    value={unpackBorderRadius(frameStyle.borderRadius)[corner]}
                    onChange={nullableUnitChange((v) => {
                      const next = v === null ? 0 : Math.max(0, v);
                      onFrameStyleChange({
                        borderRadius: setCornerRadius(frameStyle.borderRadius, corner, next),
                      });
                    })}
                    unit="mm"
                    step={0.5}
                    min={0}
                    showStepButtons2={layout === 'form'}
                    className="flex-1 min-w-0"
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
