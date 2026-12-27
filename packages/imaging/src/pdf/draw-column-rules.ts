import {
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { BorderStyle, CMYKColor } from './draw-border.js';
import { MM_TO_PT, toPdfTargetColor, type PdfColorTargetSpace } from './pdf-units.js';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';

export type ColumnRulePdfSegment = {
  x: number;
  x2?: number;
  y1: number;
  y2: number;
  width: number;
  color: CMYKColor;
  style: BorderStyle;
};

export type DrawColumnRulesConfig = {
  rules: ColumnRulePdfSegment[];
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  rotation?: number;
  opacity?: number;
};

/**
 * 다단 텍스트 프레임의 단 사이 세로 구분선(Column Rule)을 PDF 페이지에 그린다.
 */
export const drawColumnRules = (
  page: PDFPage,
  config: DrawColumnRulesConfig,
): void => {
  if (config.rules.length === 0) return;
  const gsOp = buildOpacityGraphicsStateOperator(page, config.opacity);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
    const { height: pdfHeightPt } = page.getSize();
    const rotationDeg = config.rotation;
    const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;

    for (const rule of config.rules) {
      const isHorizontal = rule.x2 !== undefined && rule.x2 > rule.x;
      if (rule.width <= 0 || (!isHorizontal && rule.y2 <= rule.y1)) continue;
      const color = toPdfTargetColor(rule.color, config.targetColorSpace);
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
    }
  } finally {
    if (gsOp) page.pushOperators(popGraphicsState());
  }
};
