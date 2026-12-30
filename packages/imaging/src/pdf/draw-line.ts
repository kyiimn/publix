import {
  LineCapStyle,
  LineJoinStyle,
  closePath,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rotateDegrees,
  scale,
  setDashPattern,
  setLineCap,
  setLineJoin,
  setLineWidth,
  stroke,
  translate,
} from 'pdf-lib';
import type { PDFPage, PDFOperator } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import { buildEllipsePdfPathOps } from './ellipse-path.js';
import {
  MM_TO_PT,
  emitFillColorOps,
  emitStrokeColorOps,
  isResolvedOverprint,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

export type PdfLineStrokeStyle = 'solid' | 'dotted' | 'dashed' | 'dash-dot' | 'double';
export type PdfLineCap = 'butt' | 'round' | 'square';
export type PdfLineArrowhead =
  | 'none'
  | 'triangle'
  | 'triangle-open'
  | 'stealth'
  | 'circle'
  | 'circle-open'
  | 'diamond'
  | 'bar';

export type DrawLineConfig = {
  /** 선 프레임 절대 mm rect (`PrintPostData.rect`) */
  rect: { x: number; y: number; width: number; height: number };
  /** 선 색상 CMYK (0~255) */
  color: CMYKColor;
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  /** 선 굵기 (mm) */
  strokeWidth: number;
  /** 선 모양 */
  strokeStyle: PdfLineStrokeStyle;
  /** 선 끝 처리 */
  lineCap: PdfLineCap;
  /** 시작점(P1) 화살표 */
  startArrow: PdfLineArrowhead;
  /** 끝점(P2) 화살표 */
  endArrow: PdfLineArrowhead;
  /** 화살표 크기 배율 */
  arrowScale: number;
  /** 프레임 회전각 (deg, y-down CW+) */
  rotation?: number;
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

type ArrowPrimitivePt =
  | { kind: 'polygon'; points: { x: number; y: number }[]; trimPt: number }
  | {
      kind: 'polyline';
      points: { x: number; y: number }[];
      strokeWidthPt: number;
      lineCap: PdfLineCap;
      trimPt: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      r: number;
      filled: boolean;
      strokeWidthPt: number;
      trimPt: number;
    };

const DEFAULT_LINE_BASE_MM = 0.3;
const MIN_LINE_STROKE_MM = 0.05;

const toPdfLineCap = (cap: PdfLineCap): LineCapStyle => {
  switch (cap) {
    case 'round':
      return LineCapStyle.Round;
    case 'square':
      return LineCapStyle.Projecting;
    case 'butt':
    default:
      return LineCapStyle.Butt;
  }
};

const computeDashPt = (
  strokeStyle: PdfLineStrokeStyle,
  tPt: number,
  lineCap: PdfLineCap,
): number[] => {
  const t = Math.max(tPt, 0.01);
  switch (strokeStyle) {
    case 'dashed':
      return [t * 3, t * 1.5];
    case 'dotted':
      return lineCap === 'round' ? [t * 0.01, t * 2] : [t, t];
    case 'dash-dot':
      return [t * 4, t * 1.5, t, t * 1.5];
    case 'solid':
    case 'double':
    default:
      return [];
  }
};

const computeArrowheadPt = (
  arrowhead: PdfLineArrowhead,
  strokeWidthMm: number,
  arrowScale: number,
  tipXPt: number,
  cyPt: number,
  dir: -1 | 1,
): ArrowPrimitivePt | null => {
  if (arrowhead === 'none') return null;
  const safeStrokeMm = Math.max(strokeWidthMm, MIN_LINE_STROKE_MM);
  const tPt = safeStrokeMm * MM_TO_PT;
  const uPt = Math.max(safeStrokeMm, DEFAULT_LINE_BASE_MM) * arrowScale * MM_TO_PT;
  const s = dir;

  switch (arrowhead) {
    case 'triangle':
      return {
        kind: 'polygon',
        points: [
          { x: tipXPt, y: cyPt },
          { x: tipXPt - s * 3.2 * uPt, y: cyPt - 1.4 * uPt },
          { x: tipXPt - s * 3.2 * uPt, y: cyPt + 1.4 * uPt },
        ],
        trimPt: 2.6 * uPt,
      };
    case 'triangle-open':
      return {
        kind: 'polyline',
        points: [
          { x: tipXPt - s * 2.8 * uPt, y: cyPt - 1.5 * uPt },
          { x: tipXPt - s * 0.4 * tPt, y: cyPt },
          { x: tipXPt - s * 2.8 * uPt, y: cyPt + 1.5 * uPt },
        ],
        strokeWidthPt: tPt,
        lineCap: 'round',
        trimPt: 0.8 * tPt,
      };
    case 'stealth':
      return {
        kind: 'polygon',
        points: [
          { x: tipXPt, y: cyPt },
          { x: tipXPt - s * 3.6 * uPt, y: cyPt - 1.5 * uPt },
          { x: tipXPt - s * 2.4 * uPt, y: cyPt },
          { x: tipXPt - s * 3.6 * uPt, y: cyPt + 1.5 * uPt },
        ],
        trimPt: 2.2 * uPt,
      };
    case 'circle':
      return {
        kind: 'circle',
        cx: tipXPt - s * 1.3 * uPt,
        cy: cyPt,
        r: 1.3 * uPt,
        filled: true,
        strokeWidthPt: 0,
        trimPt: 1.3 * uPt,
      };
    case 'circle-open':
      return {
        kind: 'circle',
        cx: tipXPt - s * 1.3 * uPt,
        cy: cyPt,
        r: Math.max(0.2 * MM_TO_PT, 1.3 * uPt - tPt / 2),
        filled: false,
        strokeWidthPt: tPt,
        trimPt: Math.max(0, 2.6 * uPt - tPt / 2),
      };
    case 'diamond':
      return {
        kind: 'polygon',
        points: [
          { x: tipXPt, y: cyPt },
          { x: tipXPt - s * 1.8 * uPt, y: cyPt - 1.3 * uPt },
          { x: tipXPt - s * 3.6 * uPt, y: cyPt },
          { x: tipXPt - s * 1.8 * uPt, y: cyPt + 1.3 * uPt },
        ],
        trimPt: 3.2 * uPt,
      };
    case 'bar':
      return {
        kind: 'polyline',
        points: [
          { x: tipXPt - s * (tPt / 2), y: cyPt - 1.8 * uPt },
          { x: tipXPt - s * (tPt / 2), y: cyPt + 1.8 * uPt },
        ],
        strokeWidthPt: tPt,
        lineCap: 'butt',
        trimPt: tPt / 2,
      };
    default:
      return null;
  }
};

/**
 * 독립 직선(`shape === 'line'`)을 벡터 연산자로 PDF 페이지에 그린다.
 *
 * 순수 CMYK + 오버프린트 없음 + 불투명이면 기존 `setStrokingColor`/`setFillingColor`
 * 오퍼레이터를 그대로 사용(byte-identical)하며, 별색·오버프린트·반투명이면 원시
 * 색상 오퍼레이터(`cs`/`scn`/`CS`/`SCN`)와 통합 ExtGState(`gs`)를 사용한다.
 *
 * @param page - 대상 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawLineConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawLine(page, {
 *   rect: { x: 10, y: 20, width: 50, height: 1 },
 *   color: { c: 0, m: 255, y: 255, k: 0 },
 *   strokeWidth: 1,
 *   strokeStyle: 'solid',
 *   lineCap: 'round',
 *   startArrow: 'none',
 *   endArrow: 'none',
 *   arrowScale: 1,
 * });
 * ```
 */
export const drawLine = (page: PDFPage, config: DrawLineConfig): void => {
  const {
    rect,
    color,
    strokeWidth,
    strokeStyle,
    lineCap,
    startArrow,
    endArrow,
    arrowScale,
    rotation = 0,
  } = config;

  if (rect.width <= 0 || strokeWidth <= 0) return;

  const pageHeight = page.getHeight();
  const xPt = rect.x * MM_TO_PT;
  const yPt = rect.y * MM_TO_PT;
  const wPt = rect.width * MM_TO_PT;
  const hPt = rect.height * MM_TO_PT;
  const cxPt = wPt / 2;
  const cyPt = hPt / 2;
  const tPt = Math.max(strokeWidth, MIN_LINE_STROKE_MM) * MM_TO_PT;

  const resolved: ResolvedPdfColor =
    config.resolvedColor ?? { kind: 'cmyk', cmyk: color };
  if (resolved.kind === 'none') return;

  const fillColorOps = emitFillColorOps(page, resolved, config.colorRegistry, {
    targetColorSpace: config.targetColorSpace,
    allowUnprofiledFallback: config.allowUnprofiledFallback,
  });
  const strokeColorOps = emitStrokeColorOps(page, resolved, config.colorRegistry, {
    targetColorSpace: config.targetColorSpace,
    allowUnprofiledFallback: config.allowUnprofiledFallback,
  });
  if (fillColorOps === null || strokeColorOps === null) return;

  const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
  const gsOp = buildOverprintGraphicsStateOperator(page, {
    fillOpacity: config.opacity,
    strokeOpacity: config.opacity,
    fillOverprint: isResolvedOverprint(resolved),
    strokeOverprint: isResolvedOverprint(resolved),
    overprintMode: getResolvedOverprintMode(resolved),
    explicitKnockout: resolved.kind !== 'paper' && resolved.overprint === false,
    ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
  });

  const startPrim = computeArrowheadPt(startArrow, strokeWidth, arrowScale, 0, cyPt, -1);
  const endPrim = computeArrowheadPt(endArrow, strokeWidth, arrowScale, wPt, cyPt, 1);
  const x1Pt = startPrim?.trimPt ?? 0;
  const x2Pt = wPt - (endPrim?.trimPt ?? 0);

  const ops: PDFOperator[] = [
    pushGraphicsState(),
    ...(gsOp !== null ? [gsOp] : []),
    translate(xPt + cxPt, pageHeight - (yPt + cyPt)),
    ...(Number.isFinite(rotation) && Math.abs(rotation) >= 1e-9 ? [rotateDegrees(-rotation)] : []),
    scale(1, -1),
    translate(-cxPt, -cyPt),
  ];

  // 1. 선 본체 스트로크 (트리밍 후 유효 길이가 남아 있을 때만)
  if (x2Pt > x1Pt + 1e-3) {
    ops.push(...strokeColorOps);
    ops.push(setLineCap(toPdfLineCap(lineCap)));

    if (strokeStyle === 'double') {
      const bandWidthPt = tPt / 3;
      const offsetPt = tPt / 3;
      ops.push(setLineWidth(bandWidthPt));
      ops.push(setDashPattern([], 0));
      ops.push(moveTo(x1Pt, cyPt - offsetPt));
      ops.push(lineTo(x2Pt, cyPt - offsetPt));
      ops.push(stroke());
      ops.push(moveTo(x1Pt, cyPt + offsetPt));
      ops.push(lineTo(x2Pt, cyPt + offsetPt));
      ops.push(stroke());
    } else {
      ops.push(setLineWidth(tPt));
      const dashPt = computeDashPt(strokeStyle, tPt, lineCap);
      if (dashPt.length > 0) {
        ops.push(setDashPattern(dashPt, 0));
      }
      ops.push(moveTo(x1Pt, cyPt));
      ops.push(lineTo(x2Pt, cyPt));
      ops.push(stroke());
      if (dashPt.length > 0) {
        // 화살표 테두리가 점선으로 깨지지 않도록 반드시 대시 리셋
        ops.push(setDashPattern([], 0));
      }
    }
  }

  // 2. 양 끝 화살표
  for (const prim of [startPrim, endPrim]) {
    if (!prim) continue;
    if (prim.kind === 'polygon') {
      const [first, ...rest] = prim.points;
      if (!first) continue;
      ops.push(...fillColorOps);
      ops.push(moveTo(first.x, first.y));
      for (const p of rest) {
        ops.push(lineTo(p.x, p.y));
      }
      ops.push(closePath());
      ops.push(fill());
    } else if (prim.kind === 'polyline') {
      const [first, ...rest] = prim.points;
      if (!first) continue;
      ops.push(...strokeColorOps);
      ops.push(setLineWidth(prim.strokeWidthPt));
      ops.push(setLineCap(toPdfLineCap(prim.lineCap)));
      ops.push(setLineJoin(LineJoinStyle.Round));
      ops.push(moveTo(first.x, first.y));
      for (const p of rest) {
        ops.push(lineTo(p.x, p.y));
      }
      ops.push(stroke());
    } else if (prim.kind === 'circle') {
      const ellipseOps = buildEllipsePdfPathOps(
        prim.cx - prim.r,
        prim.cy - prim.r,
        prim.r * 2,
        prim.r * 2,
      );
      if (prim.filled) {
        ops.push(...fillColorOps);
        ops.push(...ellipseOps);
        ops.push(fill());
      } else {
        ops.push(...strokeColorOps);
        ops.push(setLineWidth(prim.strokeWidthPt));
        ops.push(...ellipseOps);
        ops.push(stroke());
      }
    }
  }

  ops.push(popGraphicsState());
  page.pushOperators(...ops);
};
