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
 * SVG path `d` 속성을 pdf-lib `PDFOperator[]`로 변환한다.
 *
 * `svg-path-parser`로 파싱 후 `makeAbsolute`로 절대 좌표로 변환하고,
 * 각 커맨드(M/L/C/Q/Z)를 대응되는 PDF operator로 변환한다.
 * `transX`/`transY` 변환 함수를 즉시 적용하여 Y축 뒤집기와 오프셋을
 * 처리하므로 결과 operator는 페이지에 바로 사용할 수 있다.
 *
 * Quadratic Bezier(Q)는 Cubic Bezier(C)로 변환된다:
 * - cp1 = cur + 2/3 * (cp - cur)
 * - cp2 = end + 2/3 * (cp - end)
 *
 * @param d - SVG path `d` 속성 문자열
 * @param transX - X 좌표 변환 함수 (좌표계 변환용)
 * @param transY - Y 좌표 변환 함수 (Y축 뒤집기 + 오프셋)
 * @returns pdf-lib `PDFOperator[]`. 파싱 실패 또는 빈 입력이면 빈 배열.
 *
 * @example
 * ```ts
 * const ops = transformSvgPathToPdfOps(
 *   'M 0 0 L 100 100',
 *   (x) => x + 50,
 *   (y) => 200 - y,
 * );
 * ```
 */
export function transformSvgPathToPdfOps(
  d: string,
  transX: (x: number) => number,
  transY: (y: number) => number,
): PDFOperator[] {
  const cleanD = d.replace(/[\n\r]+/g, ' ').trim();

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
        case 'M':
          operators.push(moveTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          curY = cmd.y;
          break;

        case 'L':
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

        case 'Z':
          operators.push(closePath());
          break;
      }
    }

    return operators;
  } catch {
    return [];
  }
}