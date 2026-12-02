import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  RibbonGroup,
  RibbonStack,
  RibbonRow,
  RibbonLargeButton,
  RibbonUnitInput,
  RibbonComboBox,
} from '@publix/ui';
import { ArrowLeftRight, Minus, PenLine } from 'lucide-react';
import type { LineArrowhead, LineCap, LineStrokeStyle } from 'layout-element/react';
import { LineArrowheadIcon, LineArrowScaleIcon, LineCapIcon, LineEndpointIcon } from '../../icons';
import type { PartialFrameStyle } from '../dialog/frame-style-dialog';
import {
  LINE_ARROWHEAD_OPTIONS,
  LINE_CAP_OPTIONS,
  LINE_STROKE_STYLE_OPTIONS,
  LINE_STYLE_ICON_MAP,
} from '../dialog/line-style-section';
import { RibbonColorMenuItems } from './ribbon-color-menu-items';
import { type RibbonColorOption, getColorHex } from './shared';

type LineRibbonControlsProps = {
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  colorOptions: RibbonColorOption[];
  disabled?: boolean;
};

/** 선(`shape === 'line'`) 전용 리본 컨트롤 (`선` + `화살표` 그룹). */
export const LineRibbonControls = ({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  disabled = false,
}: LineRibbonControlsProps): React.ReactElement => {
  const strokeColor = frameStyle?.lineStrokeColor ?? 'black';
  const strokeWidth = frameStyle?.lineStrokeWidth ?? 0.3;
  const strokeStyle = frameStyle?.lineStrokeStyle ?? 'solid';
  const lineCap = frameStyle?.lineCap ?? 'butt';
  const startArrow = frameStyle?.lineStartArrow ?? 'none';
  const endArrow = frameStyle?.lineEndArrow ?? 'none';
  const arrowScalePct = Math.round((frameStyle?.lineArrowScale ?? 1) * 100);

  return (
    <>
      <RibbonGroup label="선">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  <span
                    className="inline-block size-6 border border-border"
                    style={{ backgroundColor: getColorHex(colorOptions, strokeColor) }}
                  />
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => onFrameStyleChange({ lineStrokeColor: 'black' })}
              onSelectColor={(name) => onFrameStyleChange({ lineStrokeColor: name })}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <PenLine className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<LineStrokeStyle>
                      value={strokeStyle}
                      onValueChange={(v) => {
                        if (v !== null) onFrameStyleChange({ lineStrokeStyle: v });
                      }}
                      options={LINE_STROKE_STYLE_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-20 justify-start px-1.5"
                      renderTrigger={(opt) => {
                        const Icon = LINE_STYLE_ICON_MAP[opt.value];
                        return (
                          <span className="flex items-center gap-1">
                            <Icon width={14} height={14} />
                            <span className="text-xs">{opt.label}</span>
                          </span>
                        );
                      }}
                      renderOption={(opt) => {
                        const Icon = LINE_STYLE_ICON_MAP[opt.value];
                        return (
                          <span className="flex items-center gap-1.5">
                            <Icon width={14} height={14} />
                            <span className="text-xs">{opt.label}</span>
                          </span>
                        );
                      }}
                      columns={1}
                    />
                  </div>
                )}
              />
              <TooltipContent>선 모양</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Minus className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      value={strokeWidth}
                      onValueChange={(v) => {
                        if (v !== null) onFrameStyleChange({ lineStrokeWidth: Math.max(0.05, Math.min(50, v)) });
                      }}
                      unit="mm"
                      min={0.05}
                      max={50}
                      step={0.1}
                      maxDecimalDigits={2}
                      disabled={disabled}
                      className="w-20"
                      aria-label="선 굵기"
                    />
                  </div>
                )}
              />
              <TooltipContent>선 굵기 (mm)</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <LineCapIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<LineCap>
                      value={lineCap}
                      onValueChange={(v) => {
                        if (v !== null) onFrameStyleChange({ lineCap: v });
                      }}
                      options={LINE_CAP_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-20 justify-start px-1.5"
                      renderTrigger={(opt) => (
                        <span className="flex items-center gap-1">
                          <LineCapIcon className="size-3.5" />
                          <span className="text-xs">{opt.label}</span>
                        </span>
                      )}
                      renderOption={(opt) => (
                        <span className="flex items-center gap-1.5">
                          <LineCapIcon className="size-3.5" />
                          <span className="text-xs">{opt.label}</span>
                        </span>
                      )}
                      columns={1}
                    />
                  </div>
                )}
              />
              <TooltipContent>선 끝 처리</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="화살표">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<ArrowLeftRight className="size-6" />}
                label="시작/끝 반전"
                disabled={disabled}
                onClick={() =>
                  onFrameStyleChange({
                    lineStartArrow: endArrow,
                    lineEndArrow: startArrow,
                  })
                }
              />
            )}
          />
          <TooltipContent>시작/끝 반전</TooltipContent>
        </Tooltip>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-1">
                    <LineEndpointIcon direction="start" className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<LineArrowhead>
                      value={startArrow}
                      onValueChange={(v) => {
                        if (v !== null) onFrameStyleChange({ lineStartArrow: v });
                      }}
                      options={LINE_ARROWHEAD_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-24 justify-start px-1.5"
                      renderTrigger={(opt) => (
                        <span className="flex items-center gap-1">
                          <LineArrowheadIcon kind={opt.value} direction="start" />
                          <span className="text-xs truncate">{opt.label}</span>
                        </span>
                      )}
                      renderOption={(opt) => (
                        <span className="flex items-center gap-1.5">
                          <LineArrowheadIcon kind={opt.value} direction="start" />
                          <span className="text-xs">{opt.label}</span>
                        </span>
                      )}
                      columns={1}
                    />
                  </div>
                )}
              />
              <TooltipContent>시작점 화살표</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-1">
                    <LineEndpointIcon direction="end" className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<LineArrowhead>
                      value={endArrow}
                      onValueChange={(v) => {
                        if (v !== null) onFrameStyleChange({ lineEndArrow: v });
                      }}
                      options={LINE_ARROWHEAD_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-24 justify-start px-1.5"
                      renderTrigger={(opt) => (
                        <span className="flex items-center gap-1">
                          <LineArrowheadIcon kind={opt.value} direction="end" />
                          <span className="text-xs truncate">{opt.label}</span>
                        </span>
                      )}
                      renderOption={(opt) => (
                        <span className="flex items-center gap-1.5">
                          <LineArrowheadIcon kind={opt.value} direction="end" />
                          <span className="text-xs">{opt.label}</span>
                        </span>
                      )}
                      columns={1}
                    />
                  </div>
                )}
              />
              <TooltipContent>끝점 화살표</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <LineArrowScaleIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      value={arrowScalePct}
                      onValueChange={(v) => {
                        if (v !== null) {
                          const scale = Math.max(0.5, Math.min(3, Math.round(v) / 100));
                          onFrameStyleChange({ lineArrowScale: scale });
                        }
                      }}
                      unit="%"
                      min={50}
                      max={300}
                      step={10}
                      maxDecimalDigits={0}
                      disabled={disabled}
                      className="w-24"
                      aria-label="화살표 크기 배율"
                    />
                  </div>
                )}
              />
              <TooltipContent>화살표 크기 배율 (50~300%)</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
};
