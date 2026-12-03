import * as React from 'react';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  cmykToHex,
} from '@publix/ui';
import {
  computeArrowheadGeometry,
  computeDoubleLineMetrics,
  computeLineDashArray,
  computeTrimmedLineSegmentMm,
  type LineArrowhead,
  type LineCap,
  type LineStrokeStyle,
} from 'layout-element/react';
import { ArrowLeftRight, Minus, Palette, PenLine } from 'lucide-react';
import {
  BorderStyleSolidIcon,
  LineArrowScaleIcon,
  LineArrowheadIcon,
  LineCapIcon,
  LineEndpointIcon,
} from '../../../icons';
import { ColorSwatchLabel, NULL_VALUE, type ColorOption } from '../../text-style';
import {
  LINE_ARROWHEAD_OPTIONS,
  LINE_CAP_OPTIONS,
  LINE_STROKE_STYLE_OPTIONS,
  LINE_STYLE_ICON_MAP,
  type PartialFrameStyle,
} from '../frame-style';
import {
  nullableUnitChange,
  type FrameSectionCommonProps,
} from './frame-section-shared';

export type FrameLineSectionProps = FrameSectionCommonProps & {
  frameStyle: PartialFrameStyle;
  onFrameStyleChange: (patch: PartialFrameStyle) => void;
  colorOptions: ColorOption[];
};

const PREVIEW_WIDTH_MM = 60;
const PREVIEW_HEIGHT_MM = 12;

/** 직선(`shape === 'line'`) 전용 스타일 + 화살표 + 실시간 SVG 미리보기 섹션. */
export const FrameLineSection = ({
  frameStyle,
  onFrameStyleChange,
  colorOptions,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: FrameLineSectionProps): React.ReactElement => {
  const autoId = React.useId();
  const prefix = idPrefix ?? autoId;
  const strokeWidthValue = frameStyle.lineStrokeWidth ?? (allowUnset ? undefined : 0.3);
  const strokeColorValue = frameStyle.lineStrokeColor ?? (allowUnset ? undefined : 'black');
  const strokeStyleValue = frameStyle.lineStrokeStyle ?? (allowUnset ? undefined : 'solid');
  const lineCapValue = frameStyle.lineCap ?? (allowUnset ? undefined : 'butt');
  const startArrowValue = frameStyle.lineStartArrow ?? (allowUnset ? undefined : 'none');
  const endArrowValue = frameStyle.lineEndArrow ?? (allowUnset ? undefined : 'none');
  const arrowScaleValue = frameStyle.lineArrowScale ?? (allowUnset ? undefined : 1);

  const previewStrokeWidth = strokeWidthValue ?? 0.3;
  const previewStrokeColor = strokeColorValue ?? 'black';
  const previewStrokeStyle = strokeStyleValue ?? 'solid';
  const previewLineCap = lineCapValue ?? 'butt';
  const previewStartArrow = startArrowValue ?? 'none';
  const previewEndArrow = endArrowValue ?? 'none';
  const previewArrowScale = arrowScaleValue ?? 1;

  const selectedColorOpt = colorOptions.find((o) => o.name === previewStrokeColor);
  const previewHex = selectedColorOpt
    ? cmykToHex(selectedColorOpt.cyan, selectedColorOpt.magenta, selectedColorOpt.yellow, selectedColorOpt.black)
    : '#111111';

  const previewStroke = Math.min(previewStrokeWidth, 3.5);
  const cy = PREVIEW_HEIGHT_MM / 2;
  const padX = 4;
  const startPrim = computeArrowheadGeometry(previewStartArrow, previewStroke, previewArrowScale, padX, cy, -1);
  const endPrim = computeArrowheadGeometry(previewEndArrow, previewStroke, previewArrowScale, PREVIEW_WIDTH_MM - padX, cy, 1);
  const trimmed = computeTrimmedLineSegmentMm(
    PREVIEW_WIDTH_MM - padX * 2,
    startPrim?.trimMm ?? 0,
    endPrim?.trimMm ?? 0,
  );
  const seg = trimmed ? { x1: padX + trimmed.x1, x2: padX + trimmed.x2 } : null;
  const dash = computeLineDashArray(previewStrokeStyle, previewStroke, previewLineCap);
  const doubleMetrics = computeDoubleLineMetrics(previewStroke);

  const row1Class = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2';
  const row2Class = layout === 'compact'
    ? 'grid grid-cols-1 gap-2'
    : 'grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 items-center';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-center rounded-none border bg-muted/30 px-4 py-2">
        <svg
          data-testid="line-style-preview"
          viewBox={`0 0 ${PREVIEW_WIDTH_MM} ${PREVIEW_HEIGHT_MM}`}
          className="h-9 w-full max-w-md overflow-visible"
        >
          {seg !== null && previewStrokeStyle === 'double' ? (
            <>
              <line
                x1={seg.x1}
                y1={cy - doubleMetrics.offset}
                x2={seg.x2}
                y2={cy - doubleMetrics.offset}
                stroke={previewHex}
                strokeWidth={doubleMetrics.bandWidth}
                strokeLinecap={previewLineCap}
              />
              <line
                x1={seg.x1}
                y1={cy + doubleMetrics.offset}
                x2={seg.x2}
                y2={cy + doubleMetrics.offset}
                stroke={previewHex}
                strokeWidth={doubleMetrics.bandWidth}
                strokeLinecap={previewLineCap}
              />
            </>
          ) : seg !== null ? (
            <line
              x1={seg.x1}
              y1={cy}
              x2={seg.x2}
              y2={cy}
              stroke={previewHex}
              strokeWidth={previewStroke}
              strokeLinecap={previewLineCap}
              strokeDasharray={dash.length > 0 ? dash.join(' ') : undefined}
            />
          ) : null}
          {[startPrim, endPrim].map((prim, idx) => {
            if (!prim) return null;
            if (prim.kind === 'polygon') {
              return (
                <polygon
                  key={idx}
                  points={prim.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill={previewHex}
                  stroke="none"
                />
              );
            }
            if (prim.kind === 'polyline') {
              return (
                <polyline
                  key={idx}
                  points={prim.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={previewHex}
                  strokeWidth={prim.strokeWidthMm}
                  strokeLinecap={prim.lineCap}
                  strokeLinejoin="round"
                />
              );
            }
            return (
              <circle
                key={idx}
                cx={prim.cx}
                cy={prim.cy}
                r={prim.r}
                fill={prim.filled ? previewHex : 'none'}
                stroke={prim.filled ? 'none' : previewHex}
                strokeWidth={prim.filled ? 0 : prim.strokeWidthMm}
              />
            );
          })}
        </svg>
      </div>

      <div className={row1Class}>
        <div className="flex items-center gap-2 min-w-0">
          <Minus className="size-3.5 shrink-0 text-muted-foreground" />
          <label htmlFor={`${prefix}-line-width`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">굵기</label>
          <UnitInput
            id={`${prefix}-line-width`}
            disabled={disabled}
            value={strokeWidthValue ?? null}
            onChange={nullableUnitChange((v) => {
              if (v !== null) {
                onFrameStyleChange({ lineStrokeWidth: Math.max(0.05, Math.min(50, v)) });
              }
            })}
            unit="mm"
            min={0.05}
            max={50}
            step={0.1}
            showStepButtons2={layout === 'form'}
            className="flex-1 min-w-0"
          />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <Palette className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">색상</span>
          <Select
            disabled={disabled}
            value={strokeColorValue ?? NULL_VALUE}
            onValueChange={(value) => {
              if (value && value !== NULL_VALUE) {
                onFrameStyleChange({ lineStrokeColor: String(value) });
              }
            }}
          >
            <SelectTrigger aria-label="선 색상" className="flex-1 min-w-0">
              <SelectValue>
                {strokeColorValue ? (
                  <ColorSwatchLabel name={strokeColorValue} colorOptions={colorOptions} />
                ) : (
                  <span className="truncate text-muted-foreground">선택안함</span>
                )}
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

        <div className="flex items-center gap-2 min-w-0">
          <PenLine className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">모양</span>
          <Select
            disabled={disabled}
            value={strokeStyleValue ?? NULL_VALUE}
            onValueChange={(value) => {
              if (value !== NULL_VALUE) {
                onFrameStyleChange({ lineStrokeStyle: value as LineStrokeStyle });
              }
            }}
          >
            <SelectTrigger aria-label="선 모양" className="flex-1 min-w-0">
              <SelectValue>
                {(() => {
                  if (!strokeStyleValue) {
                    return <span className="truncate text-muted-foreground">선택안함</span>;
                  }
                  const Icon = LINE_STYLE_ICON_MAP[strokeStyleValue] ?? BorderStyleSolidIcon;
                  const label = LINE_STROKE_STYLE_OPTIONS.find((o) => o.value === strokeStyleValue)?.label ?? '실선';
                  return (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Icon width={14} height={14} />
                      <span className="truncate">{label}</span>
                    </span>
                  );
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_STROKE_STYLE_OPTIONS.map((opt) => {
                const Icon = LINE_STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
                return (
                  <SelectItem key={opt.value} value={opt.value}>
                    <span className="flex items-center gap-1.5">
                      <Icon width={14} height={14} />
                      <span>{opt.label}</span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <LineCapIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">선 끝</span>
          <Select
            disabled={disabled}
            value={lineCapValue ?? NULL_VALUE}
            onValueChange={(value) => {
              if (value !== NULL_VALUE) {
                onFrameStyleChange({ lineCap: value as LineCap });
              }
            }}
          >
            <SelectTrigger aria-label="선 끝 처리" className="flex-1 min-w-0">
              <SelectValue>
                {lineCapValue
                  ? (LINE_CAP_OPTIONS.find((o) => o.value === lineCapValue)?.label ?? '평평')
                  : '선택안함'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_CAP_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className={row2Class}>
        <div className="flex items-center gap-2 min-w-0">
          <LineEndpointIcon direction="start" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">시작</span>
          <Select
            disabled={disabled}
            value={startArrowValue ?? NULL_VALUE}
            onValueChange={(value) => {
              if (value !== NULL_VALUE) {
                onFrameStyleChange({ lineStartArrow: value as LineArrowhead });
              }
            }}
          >
            <SelectTrigger aria-label="시작 화살표" className="flex-1 min-w-0">
              <SelectValue>
                {startArrowValue ? (
                  <span className="flex items-center gap-1.5 min-w-0">
                    <LineArrowheadIcon kind={startArrowValue} direction="start" />
                    <span className="truncate">
                      {LINE_ARROWHEAD_OPTIONS.find((o) => o.value === startArrowValue)?.label ?? '없음'}
                    </span>
                  </span>
                ) : (
                  <span className="truncate text-muted-foreground">선택안함</span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_ARROWHEAD_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  <span className="flex items-center gap-1.5">
                    <LineArrowheadIcon kind={opt.value} direction="start" />
                    <span>{opt.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8 shrink-0 justify-self-center sm:justify-self-auto"
          disabled={disabled || startArrowValue === undefined || endArrowValue === undefined}
          title="시작/끝 화살표 반전"
          onClick={() => {
            if (startArrowValue === undefined || endArrowValue === undefined) return;
            onFrameStyleChange({ lineStartArrow: endArrowValue, lineEndArrow: startArrowValue });
          }}
        >
          <ArrowLeftRight className="size-3.5" />
        </Button>

        <div className="flex items-center gap-2 min-w-0">
          <LineEndpointIcon direction="end" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">끝</span>
          <Select
            disabled={disabled}
            value={endArrowValue ?? NULL_VALUE}
            onValueChange={(value) => {
              if (value !== NULL_VALUE) {
                onFrameStyleChange({ lineEndArrow: value as LineArrowhead });
              }
            }}
          >
            <SelectTrigger aria-label="끝 화살표" className="flex-1 min-w-0">
              <SelectValue>
                {endArrowValue ? (
                  <span className="flex items-center gap-1.5 min-w-0">
                    <LineArrowheadIcon kind={endArrowValue} direction="end" />
                    <span className="truncate">
                      {LINE_ARROWHEAD_OPTIONS.find((o) => o.value === endArrowValue)?.label ?? '없음'}
                    </span>
                  </span>
                ) : (
                  <span className="truncate text-muted-foreground">선택안함</span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowUnset && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_ARROWHEAD_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  <span className="flex items-center gap-1.5">
                    <LineArrowheadIcon kind={opt.value} direction="end" />
                    <span>{opt.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <LineArrowScaleIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <label htmlFor={`${prefix}-arrow-scale`} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배율</label>
          <UnitInput
            id={`${prefix}-arrow-scale`}
            disabled={disabled}
            value={arrowScaleValue !== undefined ? Math.round(arrowScaleValue * 100) : null}
            onChange={nullableUnitChange((v) => {
              if (v !== null) {
                const clamped = Math.max(50, Math.min(300, v));
                onFrameStyleChange({ lineArrowScale: Math.round((clamped / 100) * 100) / 100 });
              }
            })}
            unit="%"
            min={50}
            max={300}
            step={10}
            className="flex-1 min-w-0"
          />
        </div>
      </div>
    </div>
  );
};
