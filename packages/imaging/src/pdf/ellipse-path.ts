import {
  closePath,
  moveTo,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';
import { BEZIER_ARC_KAPPA } from './rounded-rect-path.js';

/**
 * 3차 베지어 곡선(`c`) PDF 오퍼레이터를 생성한다.
 *
 * @param cp1x - 첫 번째 제어점 X
 * @param cp1y - 첫 번째 제어점 Y
 * @param cp2x - 두 번째 제어점 X
 * @param cp2y - 두 번째 제어점 Y
 * @param x - 종점 X
 * @param y - 종점 Y
 * @returns `AppendBezierCurve` PDF 오퍼레이터
 */
const cubicBezierTo = (
  cp1x: number,
  cp1y: number,
  cp2x: number,
  cp2y: number,
  x: number,
  y: number,
): PDFOperator =>
  PDFOperator.of(PDFOperatorNames.AppendBezierCurve, [
    PDFNumber.of(cp1x),
    PDFNumber.of(cp1y),
    PDFNumber.of(cp2x),
    PDFNumber.of(cp2y),
    PDFNumber.of(x),
    PDFNumber.of(y),
  ]);

/**
 * PDF 좌표계(pt)에서 `[x, x + width] × [y, y + height]` 사각형에 내접하는
 * 타원의 닫힌 서브패스(`moveTo`/`c`×4/`closePath`) 오퍼레이터를 생성한다.
 *
 * 90도 원호의 베지어 근사 상수(`BEZIER_ARC_KAPPA`)를 타원축에 맞게 스케일해
 * 4개의 3차 베지어 호로 나눈다. 각 사분면 제어점 오프셋이 `(kappa·rx, kappa·ry)`로
 * 분리 스케일된다. **직선 구간은 존재하지 않는다** (rounded-rect와 본질적 차이).
 *
 * 4-arc (y-up PDF 좌표계, 시계방향):
 * `(cx−rx, cy)` → `(cx, cy+ry)` → `(cx+rx, cy)` → `(cx, cy−ry)` → close
 *
 * @param x - 사각형 좌하단 X (pt)
 * @param y - 사각형 좌하단 Y (pt)
 * @param width - 사각형 폭 (pt)
 * @param height - 사각형 높이 (pt)
 * @returns 타원 닫힌 서브패스 PDF 오퍼레이터 배열 (축이 0 이하면 빈 배열)
 *
 * @example
 * ```ts
 * const ops = buildEllipsePdfPathOps(0, 0, 100, 50);
 * // moveTo(0, 25) → c(좌→상) → c(상→우) → c(우→하) → c(하→좌) → closePath
 * ```
 */
export const buildEllipsePdfPathOps = (
  x: number,
  y: number,
  width: number,
  height: number,
): PDFOperator[] => {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return [];
  }

  const k = BEZIER_ARC_KAPPA;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;

  const ops: PDFOperator[] = [];

  // 좌단 극점 (cx−rx, cy)에서 시작 (시계방향)
  ops.push(moveTo(cx - rx, cy));

  // 1. 좌단 → 상단: 접선이 각각 +y(위), +x(오른쪽)
  ops.push(cubicBezierTo(cx - rx, cy + k * ry, cx - k * rx, cy + ry, cx, cy + ry));

  // 2. 상단 → 우단
  ops.push(cubicBezierTo(cx + k * rx, cy + ry, cx + rx, cy + k * ry, cx + rx, cy));

  // 3. 우단 → 하단
  ops.push(cubicBezierTo(cx + rx, cy - k * ry, cx + k * rx, cy - ry, cx, cy - ry));

  // 4. 하단 → 좌단
  ops.push(cubicBezierTo(cx - k * rx, cy - ry, cx - rx, cy - k * ry, cx - rx, cy));

  ops.push(closePath());
  return ops;
};
