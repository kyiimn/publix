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
  BorderStyleDashDotIcon,
  BorderStyleDashedIcon,
  BorderStyleDottedIcon,
  BorderStyleDoubleIcon,
  BorderStyleSolidIcon,
  LineArrowheadIcon,
  LineArrowScaleIcon,
  LineCapIcon,
  LineEndpointIcon,
} from '../../icons';
import type { PartialFrameStyle } from './frame-style-dialog';

type LineColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

export const LINE_STROKE_STYLE_OPTIONS: ReadonlyArray<{ value: LineStrokeStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
  { value: 'dash-dot', label: '일점쇄선' },
  { value: 'double', label: '이중선' },
];

export const LINE_STYLE_ICON_MAP: Record<LineStrokeStyle, React.ComponentType<{ width?: number; height?: number }>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
  'dash-dot': BorderStyleDashDotIcon,
  double: BorderStyleDoubleIcon,
};

export const LINE_CAP_OPTIONS: ReadonlyArray<{ value: LineCap; label: string }> = [
  { value: 'butt', label: '평평' },
  { value: 'round', label: '둥글게' },
  { value: 'square', label: '사각' },
];

export const LINE_ARROWHEAD_OPTIONS: ReadonlyArray<{ value: LineArrowhead; label: string }> = [
  { value: 'none', label: '없음' },
  { value: 'triangle', label: '삼각형' },
  { value: 'triangle-open', label: '열린 화살표' },
  { value: 'stealth', label: '스텔스' },
  { value: 'circle', label: '채운 원' },
  { value: 'circle-open', label: '빈 원' },
  { value: 'diamond', label: '마름모' },
  { value: 'bar', label: '수직 막대' },
];

type LineStyleSectionProps = {
  localFrameStyle: PartialFrameStyle;
  onUpdate: (patch: PartialFrameStyle) => void;
  colorOptions: LineColorOption[];
  disabled?: boolean;
};

const PREVIEW_WIDTH_MM = 60;
const PREVIEW_HEIGHT_MM = 12;

/** 직선(`shape === 'line'`) 전용 스타일 + 화살표 + 실시간 SVG 미리보기 섹션. */
export const LineStyleSection = ({
  localFrameStyle,
  onUpdate,
  colorOptions,
  disabled = false,
}: LineStyleSectionProps): React.ReactElement => {
  const strokeWidth = localFrameStyle.lineStrokeWidth ?? 0.3;
  const strokeColor = localFrameStyle.lineStrokeColor ?? 'black';
  const strokeStyle = localFrameStyle.lineStrokeStyle ?? 'solid';
  const lineCap = localFrameStyle.lineCap ?? 'butt';
  const startArrow = localFrameStyle.lineStartArrow ?? 'none';
  const endArrow = localFrameStyle.lineEndArrow ?? 'none';
  const arrowScale = localFrameStyle.lineArrowScale ?? 1;

  const selectedColorOpt = colorOptions.find((o) => o.name === strokeColor);
  const previewHex = selectedColorOpt
    ? cmykToHex(selectedColorOpt.cyan, selectedColorOpt.magenta, selectedColorOpt.yellow, selectedColorOpt.black)
    : '#111111';

  // 미리보기에서 굵은 선도 잘리지 않도록 시각 두께를 적정 범위로 클램프
  const previewStroke = Math.min(strokeWidth, 3.5);
  const cy = PREVIEW_HEIGHT_MM / 2;
  const padX = 4;
  const startPrim = computeArrowheadGeometry(startArrow, previewStroke, arrowScale, padX, cy, -1);
  const endPrim = computeArrowheadGeometry(endArrow, previewStroke, arrowScale, PREVIEW_WIDTH_MM - padX, cy, 1);
  const trimmed = computeTrimmedLineSegmentMm(
    PREVIEW_WIDTH_MM - padX * 2,
    startPrim?.trimMm ?? 0,
    endPrim?.trimMm ?? 0,
  );
  const seg = trimmed ? { x1: padX + trimmed.x1, x2: padX + trimmed.x2 } : null;
  const dash = computeLineDashArray(strokeStyle, previewStroke, lineCap);
  const doubleMetrics = computeDoubleLineMetrics(previewStroke);

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-xs font-semibold text-foreground">선 스타일 및 화살표</h4>

      {/* 실시간 SVG 미리보기 바 */}
      <div className="flex items-center justify-center rounded-none border bg-muted/30 px-4 py-2">
        <svg
          data-testid="line-style-preview"
          viewBox={`0 0 ${PREVIEW_WIDTH_MM} ${PREVIEW_HEIGHT_MM}`}
          className="h-9 w-full max-w-md overflow-visible"
        >
          {seg !== null && strokeStyle === 'double' ? (
            <>
              <line
                x1={seg.x1}
                y1={cy - doubleMetrics.offset}
                x2={seg.x2}
                y2={cy - doubleMetrics.offset}
                stroke={previewHex}
                strokeWidth={doubleMetrics.bandWidth}
                strokeLinecap={lineCap}
              />
              <line
                x1={seg.x1}
                y1={cy + doubleMetrics.offset}
                x2={seg.x2}
                y2={cy + doubleMetrics.offset}
                stroke={previewHex}
                strokeWidth={doubleMetrics.bandWidth}
                strokeLinecap={lineCap}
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
              strokeLinecap={lineCap}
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

      {/* 선 속성 1행: 굵기 | 색상 | 모양 | 끝 처리 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2">
        <div className="flex items-center gap-2 min-w-0">
          <Minus className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">굵기</span>
          <UnitInput
            disabled={disabled}
            value={strokeWidth}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (e.target.value.trim() !== '' && Number.isFinite(v)) {
                onUpdate({ lineStrokeWidth: Math.max(0.05, Math.min(50, v)) });
              }
            }}
            unit="mm"
            min={0.05}
            max={50}
            step={0.1}
            showStepButtons2
            className="flex-1 min-w-0"
          />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <Palette className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">색상</span>
          <Select
            disabled={disabled}
            value={strokeColor}
            onValueChange={(value) => {
              if (value) onUpdate({ lineStrokeColor: String(value) });
            }}
          >
            <SelectTrigger className="flex-1 min-w-0">
              <SelectValue>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="inline-block size-3 shrink-0 rounded-xs border border-border"
                    style={{ backgroundColor: previewHex }}
                  />
                  <span className="truncate">{strokeColor}</span>
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {colorOptions.map((opt) => (
                <SelectItem key={opt.name} value={opt.name}>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-3 shrink-0 rounded-xs border border-border"
                      style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                    />
                    <span>{opt.name}</span>
                  </span>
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
            value={strokeStyle}
            onValueChange={(value) => onUpdate({ lineStrokeStyle: value as LineStrokeStyle })}
          >
            <SelectTrigger className="flex-1 min-w-0">
              <SelectValue>
                {(() => {
                  const Icon = LINE_STYLE_ICON_MAP[strokeStyle] ?? BorderStyleSolidIcon;
                  const label = LINE_STROKE_STYLE_OPTIONS.find((o) => o.value === strokeStyle)?.label ?? '실선';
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
            value={lineCap}
            onValueChange={(value) => onUpdate({ lineCap: value as LineCap })}
          >
            <SelectTrigger className="flex-1 min-w-0">
              <SelectValue>
                {LINE_CAP_OPTIONS.find((o) => o.value === lineCap)?.label ?? '평평'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {LINE_CAP_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 화살표 2행: 시작 화살표 | 반전 | 끝 화살표 | 화살표 크기 */}
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 items-center">
        <div className="flex items-center gap-2 min-w-0">
          <LineEndpointIcon direction="start" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">시작</span>
          <Select
            disabled={disabled}
            value={startArrow}
            onValueChange={(value) => onUpdate({ lineStartArrow: value as LineArrowhead })}
          >
            <SelectTrigger className="flex-1 min-w-0">
              <SelectValue>
                <span className="flex items-center gap-1.5 min-w-0">
                  <LineArrowheadIcon kind={startArrow} direction="start" />
                  <span className="truncate">
                    {LINE_ARROWHEAD_OPTIONS.find((o) => o.value === startArrow)?.label ?? '없음'}
                  </span>
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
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
          disabled={disabled}
          title="시작/끝 화살표 반전"
          onClick={() => onUpdate({ lineStartArrow: endArrow, lineEndArrow: startArrow })}
        >
          <ArrowLeftRight className="size-3.5" />
        </Button>

        <div className="flex items-center gap-2 min-w-0">
          <LineEndpointIcon direction="end" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">끝</span>
          <Select
            disabled={disabled}
            value={endArrow}
            onValueChange={(value) => onUpdate({ lineEndArrow: value as LineArrowhead })}
          >
            <SelectTrigger className="flex-1 min-w-0">
              <SelectValue>
                <span className="flex items-center gap-1.5 min-w-0">
                  <LineArrowheadIcon kind={endArrow} direction="end" />
                  <span className="truncate">
                    {LINE_ARROWHEAD_OPTIONS.find((o) => o.value === endArrow)?.label ?? '없음'}
                  </span>
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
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
          <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">배율</span>
          <UnitInput
            disabled={disabled}
            value={Math.round(arrowScale * 100)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (e.target.value.trim() !== '' && Number.isFinite(v)) {
                const clamped = Math.max(50, Math.min(300, v));
                onUpdate({ lineArrowScale: Math.round((clamped / 100) * 100) / 100 });
              }
            }}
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
