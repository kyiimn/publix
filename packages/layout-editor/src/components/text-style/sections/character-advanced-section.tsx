import * as React from 'react';
import { UnitInput } from '@publix/ui';
import { useUnits } from '../../../contexts/unit-context';
import { getShortcutMetricSteps } from '../../../lib/units';
import type { PartialTextStyle } from '../text-style';
import { FieldLabel, type CommonSectionProps } from './section-shared';

export type CharacterAdvancedSectionProps = CommonSectionProps & {
  textStyle: PartialTextStyle;
  onTextStyleChange: (patch: PartialTextStyle) => void;
};

/**
 * 고급 문자 서식 섹션 — 자간·장평·공백비율.
 */
export const CharacterAdvancedSection = ({
  textStyle: ts,
  onTextStyleChange,
  disabled = false,
  layout = 'form',
  idPrefix,
}: CharacterAdvancedSectionProps): React.ReactElement => {
  const { labels, units, letterSpacingToUi, letterSpacingToStyle } = useUnits();
  const letterSpacingUiStep = letterSpacingToUi(getShortcutMetricSteps(units).letterSpacing);
  const gridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className={gridClass}>
      {/* 자간 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="자간" htmlFor={`${idPrefix}-letter-spacing`} className="w-20" />
        <UnitInput
          id={`${idPrefix}-letter-spacing`}
          disabled={disabled}
          value={ts.letterSpacing != null ? letterSpacingToUi(ts.letterSpacing) : null}
          onChange={(e): void => {
            const raw = e.target.value;
            if (raw === '') {
              onTextStyleChange({ letterSpacing: undefined });
              return;
            }
            const uiValue = Number(raw);
            if (Number.isNaN(uiValue)) return;
            onTextStyleChange({ letterSpacing: letterSpacingToStyle(uiValue) });
          }}
          unit={labels.letterSpacing}
          step={letterSpacingUiStep}
          maxDecimalDigits={2}
          showStepButtons2
          className="flex-1 min-w-0"
        />
      </div>

      {/* 장평 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="장평" htmlFor={`${idPrefix}-width-ratio`} className="w-20" />
        <UnitInput
          id={`${idPrefix}-width-ratio`}
          disabled={disabled}
          value={ts.widthRatio != null ? ts.widthRatio * 100 : null}
          onChange={(e): void => {
            const raw = e.target.value;
            if (raw === '') {
              onTextStyleChange({ widthRatio: undefined });
              return;
            }
            const v = Number(raw);
            if (!Number.isNaN(v)) {
              onTextStyleChange({ widthRatio: Math.max(10, Math.min(200, v)) / 100 });
            }
          }}
          unit="%"
          step={1}
          min={10}
          max={200}
          showStepButtons2
          className="flex-1 min-w-0"
        />
      </div>

      {/* 공백비율 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="공백비율" htmlFor={`${idPrefix}-space-ratio`} className="w-20" />
        <UnitInput
          id={`${idPrefix}-space-ratio`}
          disabled={disabled}
          value={ts.spaceRatio != null ? ts.spaceRatio * 100 : null}
          onChange={(e): void => {
            const raw = e.target.value;
            if (raw === '') {
              onTextStyleChange({ spaceRatio: undefined });
              return;
            }
            const v = Number(raw);
            if (!Number.isNaN(v)) {
              onTextStyleChange({ spaceRatio: Math.max(5, Math.min(100, v)) / 100 });
            }
          }}
          unit="%"
          step={1}
          min={5}
          max={100}
          showStepButtons2
          className="flex-1 min-w-0"
        />
      </div>
    </div>
  );
};
