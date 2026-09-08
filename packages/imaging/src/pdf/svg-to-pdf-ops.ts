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
 * 각 커맨드를 대응되는 PDF operator로 변환한다.
 * M/L/H/V/Z 외에 S/T (smooth curveto/quadratic) 도 SVG 명세의
 * 제어점 반사 규칙에 따라 cubic bezier로 확장한다.
 * Elliptical arc(A) 는 변환하지 않고 건너뛴다.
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
    // 직전 곡선의 두 번째 제어점 — S/T 의 반사 제어점 계산에 필요 (SVG spec)
    let prevCubicCtrlX = 0;
    let prevCubicCtrlY = 0;
    let prevQuadCtrlX = 0;
    let prevQuadCtrlY = 0;

    for (const cmd of commands) {
      switch (cmd.code) {
        case 'M':
          operators.push(moveTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          curY = cmd.y;
          prevCubicCtrlX = curX;
          prevCubicCtrlY = curY;
          prevQuadCtrlX = curX;
          prevQuadCtrlY = curY;
          break;

        case 'L':
          operators.push(lineTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          curY = cmd.y;
          prevCubicCtrlX = curX;
          prevCubicCtrlY = curY;
          prevQuadCtrlX = curX;
          prevQuadCtrlY = curY;
          break;

        case 'H':
          operators.push(lineTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x;
          prevCubicCtrlX = curX;
          prevCubicCtrlY = curY;
          prevQuadCtrlX = curX;
          prevQuadCtrlY = curY;
          break;

        case 'V':
          operators.push(lineTo(transX(cmd.x), transY(cmd.y)));
          curY = cmd.y;
          prevCubicCtrlX = curX;
          prevCubicCtrlY = curY;
          prevQuadCtrlX = curX;
          prevQuadCtrlY = curY;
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
          prevCubicCtrlX = cmd.x2;
          prevCubicCtrlY = cmd.y2;
          break;
        }

        case 'S': {
          // SVG spec: 첫 제어점은 직전 C/S 의 제어점을 현재 점에 대해 반사
          const cp1x = 2 * curX - prevCubicCtrlX;
          const cp1y = 2 * curY - prevCubicCtrlY;

          operators.push(
            PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
              PDFNumber.of(transX(cp1x)), PDFNumber.of(transY(cp1y)),
              PDFNumber.of(transX(cmd.x2)), PDFNumber.of(transY(cmd.y2)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ]),
          );
          curX = cmd.x;
          curY = cmd.y;
          prevCubicCtrlX = cmd.x2;
          prevCubicCtrlY = cmd.y2;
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
          prevQuadCtrlX = cmd.x1;
          prevQuadCtrlY = cmd.y1;
          break;
        }

        case 'T': {
          // SVG spec: 제어점은 직전 Q/T 의 제어점을 현재 점에 대해 반사
          const qx = 2 * curX - prevQuadCtrlX;
          const qy = 2 * curY - prevQuadCtrlY;
          const cp1x = curX + (2 / 3) * (qx - curX);
          const cp1y = curY + (2 / 3) * (qy - curY);
          const cp2x = cmd.x + (2 / 3) * (qx - cmd.x);
          const cp2y = cmd.y + (2 / 3) * (qy - cmd.y);

          operators.push(
            PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
              PDFNumber.of(transX(cp1x)), PDFNumber.of(transY(cp1y)),
              PDFNumber.of(transX(cp2x)), PDFNumber.of(transY(cp2y)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ]),
          );
          curX = cmd.x;
          curY = cmd.y;
          prevQuadCtrlX = qx;
          prevQuadCtrlY = qy;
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