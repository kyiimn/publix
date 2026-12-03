import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import type { ColorOption, PartialTextStyle } from '../text-style';
import {
  BOOLEAN_TOGGLE_OPTIONS,
  ColorSwatchLabel,
  FieldLabel,
  INHERIT_COLOR_VALUE,
  NULL_VALUE,
  type CommonSectionProps,
} from './section-shared';

export type CharacterDecorationSectionProps = CommonSectionProps & {
  textStyle: PartialTextStyle;
  onTextStyleChange: (patch: PartialTextStyle) => void;
  colorOptions: ColorOption[];
};

const DecorationColorSelect = ({
  label,
  field,
  rawVal,
  disabled,
  allowUnset,
  colorOptions,
  onChange,
}: {
  label: string;
  field: 'underlineColor' | 'breaklineColor' | 'outlineColor';
  rawVal: string | undefined;
  disabled: boolean;
  allowUnset: boolean;
  colorOptions: ColorOption[];
  onChange: (field: 'underlineColor' | 'breaklineColor' | 'outlineColor', value: string | null) => void;
}): React.ReactElement => {
  const selectVal = rawVal === undefined ? NULL_VALUE : rawVal === '' ? INHERIT_COLOR_VALUE : rawVal;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <FieldLabel label={label} className="w-20" />
      <Select
        disabled={disabled}
        value={selectVal}
        onValueChange={(v) => onChange(field, v)}
      >
        <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
          <SelectValue>
            {rawVal === undefined ? (
              '선택안함'
            ) : rawVal === '' ? (
              '글자색 따름'
            ) : (
              <ColorSwatchLabel name={rawVal} colorOptions={colorOptions} />
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
          <SelectItem value={INHERIT_COLOR_VALUE}>글자색 따름</SelectItem>
          {colorOptions.map((opt) => (
            <SelectItem key={opt.name} value={opt.name}>
              <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

/**
 * 장식선·외곽선 섹션 — 밑줄/취소선/외곽선 두께와 조건부 색상.
 * 각 장식선이 켜져 있을 때만 해당 색상 컨트롤을 노출해 시각적 복잡도를 줄인다.
 */
export const CharacterDecorationSection = ({
  textStyle: ts,
  onTextStyleChange,
  colorOptions,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: CharacterDecorationSectionProps): React.ReactElement => {
  const handleDecorationColorChange = React.useCallback(
    (field: 'underlineColor' | 'breaklineColor' | 'outlineColor', value: string | null) => {
      const v = value ?? NULL_VALUE;
      if (v === NULL_VALUE) {
        onTextStyleChange({ [field]: undefined } as PartialTextStyle);
        return;
      }
      onTextStyleChange({ [field]: v === INHERIT_COLOR_VALUE ? '' : v } as PartialTextStyle);
    },
    [onTextStyleChange],
  );

  const rowClass = layout === 'compact' ? 'flex flex-col gap-1.5' : 'grid grid-cols-2 gap-x-4 gap-y-2 items-center';

  return (
    <div className="flex flex-col gap-2.5">
      {/* 밑줄 + 조건부 밑줄 색상 */}
      <div className={rowClass}>
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="밑줄" className="w-20" />
          <Select
            disabled={disabled}
            value={ts.underline === undefined ? NULL_VALUE : String(ts.underline)}
            onValueChange={(v): void => {
              const val = v ?? NULL_VALUE;
              onTextStyleChange({ underline: val === NULL_VALUE ? undefined : val === 'true' });
            }}
          >
            <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {ts.underline === undefined
                  ? '선택안함'
                  : (BOOLEAN_TOGGLE_OPTIONS.find((o) => o.value === String(ts.underline))?.label ?? '선택안함')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {BOOLEAN_TOGGLE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {ts.underline === true && (
          <DecorationColorSelect
            label="밑줄 색상"
            field="underlineColor"
            rawVal={ts.underlineColor}
            disabled={disabled}
            allowUnset={allowUnset}
            colorOptions={colorOptions}
            onChange={handleDecorationColorChange}
          />
        )}
      </div>

      {/* 취소선 + 조건부 취소선 색상 */}
      <div className={rowClass}>
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="취소선" className="w-20" />
          <Select
            disabled={disabled}
            value={ts.breakline === undefined ? NULL_VALUE : String(ts.breakline)}
            onValueChange={(v): void => {
              const val = v ?? NULL_VALUE;
              onTextStyleChange({ breakline: val === NULL_VALUE ? undefined : val === 'true' });
            }}
          >
            <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
              <SelectValue>
                {ts.breakline === undefined
                  ? '선택안함'
                  : (BOOLEAN_TOGGLE_OPTIONS.find((o) => o.value === String(ts.breakline))?.label ?? '선택안함')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {BOOLEAN_TOGGLE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {ts.breakline === true && (
          <DecorationColorSelect
            label="취소선 색상"
            field="breaklineColor"
            rawVal={ts.breaklineColor}
            disabled={disabled}
            allowUnset={allowUnset}
            colorOptions={colorOptions}
            onChange={handleDecorationColorChange}
          />
        )}
      </div>

      {/* 외곽선 두께 + 조건부 외곽선 색상 */}
      <div className={rowClass}>
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="외곽선" htmlFor={`${idPrefix}-outline`} className="w-20" />
          <UnitInput
            id={`${idPrefix}-outline`}
            disabled={disabled}
            value={ts.outline ?? null}
            onChange={(e): void => {
              const raw = e.target.value;
              if (raw === '') {
                onTextStyleChange({ outline: undefined });
                return;
              }
              const v = Number(raw);
              if (!Number.isNaN(v)) {
                onTextStyleChange({ outline: Math.max(0, Math.min(0.1, v)) });
              }
            }}
            unit="em"
            step={0.01}
            min={0}
            max={0.1}
            maxDecimalDigits={3}
            showStepButtons2
            className="flex-1 min-w-0"
          />
        </div>
        {(ts.outline ?? 0) > 0 && (
          <DecorationColorSelect
            label="외곽선 색상"
            field="outlineColor"
            rawVal={ts.outlineColor}
            disabled={disabled}
            allowUnset={allowUnset}
            colorOptions={colorOptions}
            onChange={handleDecorationColorChange}
          />
        )}
      </div>
    </div>
  );
};
