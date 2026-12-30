import {
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  setLineWidth,
  setLineCap,
  setDashPattern,
  moveTo,
  lineTo,
  stroke,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { BorderStyle, CMYKColor } from './draw-border.js';
import {
  MM_TO_PT,
  toPdfTargetColor,
  emitStrokeColorOps,
  isResolvedOverprint,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

export type ColumnRulePdfSegment = {
  x: number;
  x2?: number;
  y1: number;
  y2: number;
  width: number;
  color: CMYKColor;
  style: BorderStyle;
  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
};

export type DrawColumnRulesConfig = {
  rules: ColumnRulePdfSegment[];
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  rotation?: number;
  opacity?: number;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

/**
 * 다단 텍스트 프레임의 단 사이 세로 구분선(Column Rule)을 PDF 페이지에 그린다.
 *
 * 별색·오버프린트·반투명 구분선은 원시 오퍼레이터(`q → gs → CS/SCN → w/d/J/m/l/S → Q`)
 * 로 개별 래핑한다.
 *
 * @param page - 대상 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawColumnRulesConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawColumnRules(page, {
 *   rules: [
 *     { x: 10, y1: 20, y2: 60, width: 1, color: { c: 0, m: 0, y: 0, k: 255 }, style: 'solid' },
 *   ],
 * });
 * ```
 */
export const drawColumnRules = (
  page: PDFPage,
  config: DrawColumnRulesConfig,
): void => {
  if (config.rules.length === 0) return;
  const { height: pdfHeightPt } = page.getSize();
  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  for (const rule of config.rules) {
    const isHorizontal = rule.x2 !== undefined && rule.x2 > rule.x;
    if (rule.width <= 0 || (!isHorizontal && rule.y2 <= rule.y1)) continue;

    const resolved: ResolvedPdfColor =
      rule.resolvedColor ?? { kind: 'cmyk', cmyk: rule.color };
    if (resolved.kind === 'none') continue;

    const thicknessPt = rule.width * MM_TO_PT;
    const dash =
      rule.style === 'dashed'
        ? [thicknessPt * 3, thicknessPt * 1.5]
        : rule.style === 'dotted'
          ? [thicknessPt, thicknessPt]
          : [];

    const x2Mm = rule.x2;
    const xPt = rule.x * MM_TO_PT;
    const y1TopPt = rule.y1 * MM_TO_PT;
    const lenXPt = isHorizontal && x2Mm !== undefined ? (x2Mm - rule.x) * MM_TO_PT : 0;
    const lenYPt = isHorizontal ? 0 : (rule.y2 - rule.y1) * MM_TO_PT;

    // 기존 경로(byte-identical): 순수 CMYK + 오버프린트 없음 + 불투명.
    const isLegacy =
      (rule.resolvedColor === undefined
        || (rule.resolvedColor.kind === 'cmyk'
          && rule.resolvedColor.overprint === undefined
          && rule.resolvedColor.overprintMode === undefined))
      && (config.opacity === undefined || (Number.isFinite(config.opacity) && config.opacity >= 1));

    if (isLegacy) {
      const legacyColor =
        rule.resolvedColor?.kind === 'cmyk' ? rule.resolvedColor.cmyk : rule.color;
      const color = toPdfTargetColor(legacyColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });
      if (rotated) {
        page.pushOperators(
          pushGraphicsState(),
          translate(xPt, pdfHeightPt - y1TopPt),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        );
        page.drawLine({
          start: { x: 0, y: 0 },
          end: { x: lenXPt, y: lenYPt },
          thickness: thicknessPt,
          color,
          lineCap: LineCapStyle.Butt,
          ...(dash.length > 0 && { dashArray: dash }),
        });
        page.pushOperators(popGraphicsState());
        continue;
      }

      page.drawLine({
        start: { x: xPt, y: pdfHeightPt - y1TopPt },
        end: {
          x: isHorizontal && x2Mm !== undefined ? x2Mm * MM_TO_PT : xPt,
          y: isHorizontal ? pdfHeightPt - y1TopPt : pdfHeightPt - rule.y2 * MM_TO_PT,
        },
        thickness: thicknessPt,
        color,
        lineCap: LineCapStyle.Butt,
        ...(dash.length > 0 && { dashArray: dash }),
      });
      continue;
    }

    const strokeColorOps = emitStrokeColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    if (strokeColorOps === null) continue;

    const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
    const gsOp = buildOverprintGraphicsStateOperator(page, {
      fillOpacity: config.opacity,
      strokeOpacity: config.opacity,
      fillOverprint: false,
      strokeOverprint: isResolvedOverprint(resolved),
      overprintMode: getResolvedOverprintMode(resolved),
      explicitKnockout: resolved.kind !== 'paper' && resolved.overprint === false,
      ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
    });

    const start = rotated
      ? { x: 0, y: 0 }
      : { x: xPt, y: pdfHeightPt - y1TopPt };
    const end = rotated
      ? { x: lenXPt, y: lenYPt }
      : {
          x: isHorizontal && x2Mm !== undefined ? x2Mm * MM_TO_PT : xPt,
          y: isHorizontal ? pdfHeightPt - y1TopPt : pdfHeightPt - rule.y2 * MM_TO_PT,
        };

    page.pushOperators(
      pushGraphicsState(),
      ...(gsOp !== null ? [gsOp] : []),
      ...strokeColorOps,
      ...(rotated
        ? [
            translate(xPt, pdfHeightPt - y1TopPt),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      setLineWidth(thicknessPt),
      setLineCap(LineCapStyle.Butt),
      ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
      moveTo(start.x, start.y),
      lineTo(end.x, end.y),
      stroke(),
      popGraphicsState(),
    );
  }
};
