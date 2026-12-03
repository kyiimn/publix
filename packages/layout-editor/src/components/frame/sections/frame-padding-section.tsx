import * as React from 'react';
import { Button, UnitInput } from '@publix/ui';
import { Link2, Unlink2 } from 'lucide-react';
import {
  PADDING_SIDES,
  getUniformSideValue,
  type PartialFrameStyle,
} from '../frame-style';
import {
  nullableUnitChange,
  useUniformLink,
  type FrameSectionCommonProps,
} from './frame-section-shared';

export type FramePaddingSectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
};

/**
 * 안쪽 여백 섹션 — 4면 링크 토글(일괄 편집) 및 상/하/좌/우 개별 입력.
 */
export const FramePaddingSection = ({
  frameStyle,
  onFrameStyleChange,
  disabled = false,
  layout = 'form',
  idPrefix,
}: FramePaddingSectionProps): React.ReactElement => {
  const autoId = React.useId();
  const prefix = idPrefix ?? autoId;
  const uniformValue = getUniformSideValue(
    frameStyle.paddingTop,
    frameStyle.paddingRight,
    frameStyle.paddingBottom,
    frameStyle.paddingLeft,
  );
  const [linked, setLinked] = useUniformLink(uniformValue !== null);

  const gridClass = layout === 'compact' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {linked ? '네 면 일괄 여백' : '면별 개별 여백'}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled}
          title={linked ? '여백 개별 편집' : '여백 일괄 편집'}
          aria-label={linked ? '여백 개별 편집' : '여백 일괄 편집'}
          onClick={() => setLinked((prev) => !prev)}
        >
          {linked ? <Link2 className="size-3.5" /> : <Unlink2 className="size-3.5" />}
        </Button>
      </div>

      {linked ? (
        <div className="flex items-center gap-2 min-w-0 max-w-48">
          <label htmlFor={`${prefix}-padding-all`} className="text-xs text-muted-foreground shrink-0">전체 여백</label>
          <UnitInput
            id={`${prefix}-padding-all`}
            disabled={disabled}
            value={uniformValue}
            onChange={nullableUnitChange((v) => {
              if (v === null) return;
              const next = Math.max(0, v);
              onFrameStyleChange({
                paddingTop: next,
                paddingRight: next,
                paddingBottom: next,
                paddingLeft: next,
              });
            })}
            unit="mm"
            step={0.1}
            min={0}
            showStepButtons2={layout === 'form'}
            className="flex-1 min-w-0"
          />
        </div>
      ) : (
        <div className={gridClass}>
          {PADDING_SIDES.map(({ key, label, Icon }) => (
            <div key={key} className="flex items-center gap-1.5 min-w-0">
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <label htmlFor={`${prefix}-${key}`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">{label}</label>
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
  );
};
