import { parseSVG, makeAbsolute } from 'svg-path-parser';
import type { Command } from 'svg-path-parser';
import {
  moveTo,
  lineTo,
  closePath,
  PDFOperator,
  PDFOperatorNames,
  PDFNumber,
} from 'pdf-lib';

/**
 * Parse an SVG path `d` attribute and convert it to pdf-lib PDFOperator[].
 * Transformation functions (transX, transY) apply coordinate-system conversion
 * (Y-flip and offset) immediately so the resulting operators are page-ready.
 */
export function transformSvgPathToPdfOps(
  d: string,
  transX: (x: number) => number,
  transY: (y: number) => number,
): PDFOperator[] {
  const cleanD = d.replace(/[\n\r]+/g, ' ').trim();

  // SVG path data must start with M or m.
  if (!cleanD || !/^[Mm]/.test(cleanD)) {
    return [];
  }

  try {
    const commands = makeAbsolute(parseSVG(cleanD));
    const operators: PDFOperator[] = [];

    let curX = 0;
    let curY = 0;

    for (const cmd of commands) {
      switch (cmd.code) {
        case 'M': // moveTo
          operators.push(moveTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          curY = cmd.y;
          break;

        case 'L': // lineTo
          operators.push(lineTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          curY = cmd.y;
          break;

        case 'C': {
          operators.push(
            PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
              PDFNumber.of(transX(cmd.x1)), PDFNumber.of(transY(cmd.y1)),
              PDFNumber.of(transX(cmd.x2)), PDFNumber.of(transY(cmd.y2)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ]),
          );
          curX = cmd.x;
          curY = cmd.y;
          break;
        }

        case 'Q': {
          const cp1x = curX + (2 / 3) * (cmd.x1 - curX);
          const cp1y = curY + (2 / 3) * (cmd.y1 - curY);
          const cp2x = cmd.x + (2 / 3) * (cmd.x1 - cmd.x);
          const cp2y = cmd.y + (2 / 3) * (cmd.y1 - cmd.y);

          operators.push(
            PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
              PDFNumber.of(transX(cp1x)), PDFNumber.of(transY(cp1y)),
              PDFNumber.of(transX(cp2x)), PDFNumber.of(transY(cp2y)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ]),
          );
          curX = cmd.x;
          curY = cmd.y;
          break;
        }

        case 'Z': // closePath
          operators.push(closePath());
          break;
      }
    }

    return operators;
  } catch {
    return [];
  }
}