import * as React from 'react';
import {
  RibbonGroup,
  RibbonStack,
  RibbonRow,
  RibbonButton,
  RibbonComboBox,
  RibbonUnitInput,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  Checkbox,
  Popover,
  PopoverTrigger,
  PopoverContent,
} from '@publix/ui';
import type { AlignCapability, AlignKind, AlignReference, DistributeKind } from 'layout-element';
import {
  AlignLeftIcon,
  AlignCenterXIcon,
  AlignRightIcon,
  AlignTopIcon,
  AlignCenterYIcon,
  AlignBottomIcon,
  DistributeCenterXIcon,
  DistributeCenterYIcon,
  DistributeSpaceXIcon,
  DistributeSpaceYIcon,
} from '../../icons';
import { ALIGN_REFERENCE_OPTIONS, isAlignReferenceDisabled, isDistributeActionDisabled } from './shared';

type AlignRibbonGroupProps = {
  capability: AlignCapability;
  reference: AlignReference;
  onReferenceChange: (ref: AlignReference) => void;
  spacingEnabled: boolean;
  onSpacingEnabledChange: (enabled: boolean) => void;
  spacingMm: number;
  onSpacingMmChange: (mm: number) => void;
  onAlign: (kind: AlignKind) => void;
  onDistribute: (kind: DistributeKind) => void;
};

const AlignRibbonGroupImpl = ({
  capability,
  reference,
  onReferenceChange,
  spacingEnabled,
  onSpacingEnabledChange,
  spacingMm,
  onSpacingMmChange,
  onAlign,
  onDistribute,
}: AlignRibbonGroupProps): React.ReactElement => {
  const alignDisabled = !capability.canAlign || (reference === 'selection' && capability.unitCount < 2);
  const referenceOptions = ALIGN_REFERENCE_OPTIONS.map(option => ({
    ...option,
    disabled: isAlignReferenceDisabled(option.value, capability),
  }));

  const renderIconButton = (
    Icon: React.FC<React.SVGProps<SVGSVGElement>>,
    label: string,
    onClick: () => void,
    disabled: boolean,
  ): React.ReactElement => (
    <Tooltip>
      <TooltipTrigger
        render={(props) => (
          <RibbonButton {...props} onClick={onClick} disabled={disabled} aria-label={label}>
            <Icon className="size-4" />
          </RibbonButton>
        )}
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <RibbonGroup label="객체 정렬">
      <RibbonStack>
        <RibbonRow>
          {renderIconButton(AlignLeftIcon, '왼쪽 맞춤', () => onAlign('left'), alignDisabled)}
          {renderIconButton(AlignCenterXIcon, '수평 가운데 맞춤', () => onAlign('center-x'), alignDisabled)}
          {renderIconButton(AlignRightIcon, '오른쪽 맞춤', () => onAlign('right'), alignDisabled)}
          {renderIconButton(AlignTopIcon, '위쪽 맞춤', () => onAlign('top'), alignDisabled)}
          {renderIconButton(AlignCenterYIcon, '수직 가운데 맞춤', () => onAlign('center-y'), alignDisabled)}
          {renderIconButton(AlignBottomIcon, '아래쪽 맞춤', () => onAlign('bottom'), alignDisabled)}
        </RibbonRow>
        <RibbonRow>
          {renderIconButton(
            DistributeCenterXIcon,
            '수평 가운데 분배',
            () => onDistribute('center-x'),
            isDistributeActionDisabled(false, reference, spacingEnabled, capability),
          )}
          {renderIconButton(
            DistributeCenterYIcon,
            '수직 가운데 분배',
            () => onDistribute('center-y'),
            isDistributeActionDisabled(false, reference, spacingEnabled, capability),
          )}
          {renderIconButton(
            DistributeSpaceXIcon,
            '수평 간격 분배',
            () => onDistribute('space-x'),
            isDistributeActionDisabled(true, reference, spacingEnabled, capability),
          )}
          {renderIconButton(
            DistributeSpaceYIcon,
            '수직 간격 분배',
            () => onDistribute('space-y'),
            isDistributeActionDisabled(true, reference, spacingEnabled, capability),
          )}
          <Popover>
            <PopoverTrigger
              render={(props) => (
                <button
                  {...props}
                  type="button"
                  aria-label="지정 간격"
                  onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => e.preventDefault()}
                  className={
                    'inline-flex h-[22px] min-w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-none px-1 text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    + (spacingEnabled ? ' bg-accent text-accent-foreground' : '')
                  }
                >
                  <span className="text-[10px] leading-none">{spacingEnabled ? `${spacingMm}mm` : '간격'}</span>
                </button>
              )}
            />
            <PopoverContent className="w-44">
              <label className="flex items-center gap-2">
                <Checkbox checked={spacingEnabled} onCheckedChange={(v): void => onSpacingEnabledChange(v === true)} />
                <span>지정 간격 사용</span>
              </label>
              <RibbonUnitInput
                value={spacingMm}
                onValueChange={(v): void => { if (v !== null) onSpacingMmChange(v); }}
                unit="mm"
                min={0}
                step={0.5}
                maxDecimalDigits={2}
                disabled={!spacingEnabled}
                aria-label="지정 간격 값"
              />
            </PopoverContent>
          </Popover>
        </RibbonRow>
        <RibbonRow>
          <span className="mr-0.5 text-xs text-muted-foreground">기준</span>
          <RibbonComboBox<AlignReference>
            value={reference}
            onValueChange={(v): void => { if (v !== null) onReferenceChange(v); }}
            options={referenceOptions}
            className="h-[22px] w-[136px] justify-start px-1.5"
            aria-label="정렬 기준"
          />
        </RibbonRow>
      </RibbonStack>
    </RibbonGroup>
  );
};

export const AlignRibbonGroup = React.memo(AlignRibbonGroupImpl);
