import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { useUnits } from '../../../contexts/unit-context';
import { getShortcutMetricSteps } from '../../../lib/units';
import {
  FONT_WEIGHT_OPTIONS,
  clampFontWeight,
  type ColorOption,
  type FontOption,
  type PartialTextStyle,
} from '../text-style';
import {
  ColorSwatchLabel,
  FieldLabel,
  FONT_STYLE_OPTIONS,
  NULL_VALUE,
  type CommonSectionProps,
} from './section-shared';

export type CharacterBasicSectionProps = CommonSectionProps & {
  textStyle: PartialTextStyle;
  onTextStyleChange: (patch: PartialTextStyle) => void;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
};

/**
 * 기본 문자 서식 섹션 — 글꼴·합성 굵기·합성 기울임·글자크기·색상.
 * (폰트 변형 파일 관리는 제외되어 있으며, 굵기/기울임은 합성 속성으로 유지된다.)
 */
export const CharacterBasicSection = ({
  textStyle: ts,
  onTextStyleChange,
  fontOptions,
  colorOptions,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
  fieldErrors,
}: CharacterBasicSectionProps): React.ReactElement => {
  const { labels, units, fontSizeToUi, fontSizeToStyle } = useUnits();
  const fontSizeUiStep = fontSizeToUi(getShortcutMetricSteps(units).fontSize);
  const gridClass = layout === 'compact' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className={gridClass}>
      {/* 글꼴 */}
      <div className={layout === 'compact' ? 'col-span-2 flex flex-col gap-1 min-w-0' : 'col-span-2 flex flex-col gap-1 min-w-0'}>
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="글꼴" className="w-12" />
          <Select
            disabled={disabled}
            value={ts.fontFamily ?? NULL_VALUE}
            onValueChange={(value): void => {
              const v = value ?? NULL_VALUE;
              onTextStyleChange({ fontFamily: v === NULL_VALUE ? undefined : v });
            }}
          >
            <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                <span className="truncate">{ts.fontFamily ?? '선택안함'}</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {fontOptions.map((opt) => (
                <SelectItem key={opt.name} value={opt.name}>
                  {opt.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {fieldErrors?.fontFamily && (
          <p className="text-xs text-destructive pl-14">{fieldErrors.fontFamily.join(', ')}</p>
        )}
      </div>

      {/* 굵기 (합성) */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="굵기" className="w-12" />
        <Select
          disabled={disabled}
          value={
            ts.fontWeight !== undefined
              ? String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight)
              : NULL_VALUE
          }
          onValueChange={(value): void => {
            const v = value ?? NULL_VALUE;
            onTextStyleChange({ fontWeight: v === NULL_VALUE ? undefined : Number(v) });
          }}
        >
          <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
            <SelectValue>
              <span className="truncate">
                {ts.fontWeight !== undefined
                  ? (FONT_WEIGHT_OPTIONS.find(
                      (o) => o.value === String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight),
                    )?.label ?? '400 (Regular)')
                  : '선택안함'}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {FONT_WEIGHT_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 기울임 (합성) */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="기울임" className="w-12" />
        <Select
          disabled={disabled}
          value={ts.fontStyle ?? NULL_VALUE}
          onValueChange={(value): void => {
            const v = value ?? NULL_VALUE;
            onTextStyleChange({
              fontStyle: v === NULL_VALUE ? undefined : (v as 'normal' | 'italic'),
            });
          }}
        >
          <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
            <SelectValue>
              {ts.fontStyle === undefined
                ? '선택안함'
                : (FONT_STYLE_OPTIONS.find((o) => o.value === ts.fontStyle)?.label ?? '선택안함')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
            {FONT_STYLE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 글자크기 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="크기" htmlFor={`${idPrefix}-font-size`} className="w-12" />
        <UnitInput
          id={`${idPrefix}-font-size`}
          disabled={disabled}
          value={ts.fontSize != null ? fontSizeToUi(ts.fontSize) : null}
          onChange={(e): void => {
            const raw = e.target.value;
            if (raw === '') {
              onTextStyleChange({ fontSize: undefined });
              return;
            }
            const uiValue = Number(raw);
            if (Number.isNaN(uiValue)) return;
            onTextStyleChange({ fontSize: Math.max(1, fontSizeToStyle(uiValue)) });
          }}
          unit={labels.fontSize}
          step={fontSizeUiStep}
          min={1}
          max={72}
          maxDecimalDigits={2}
          showStepButtons2
          className="flex-1 min-w-0"
        />
      </div>

      {/* 색상 */}
      <div className="flex flex-col gap-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="색상" className="w-12" />
          <Select
            disabled={disabled}
            value={ts.color ?? NULL_VALUE}
            onValueChange={(value): void => {
              const v = value ?? NULL_VALUE;
              onTextStyleChange({ color: v === NULL_VALUE ? undefined : v });
            }}
          >
            <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {ts.color ? <ColorSwatchLabel name={ts.color} colorOptions={colorOptions} /> : '선택안함'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {colorOptions.map((opt) => (
                <SelectItem key={opt.name} value={opt.name}>
                  <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {fieldErrors?.color && (
          <p className="text-xs text-destructive pl-14">{fieldErrors.color.join(', ')}</p>
        )}
      </div>
    </div>
  );
};
