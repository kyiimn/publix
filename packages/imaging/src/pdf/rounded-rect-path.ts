import {
  closePath,
  lineTo,
  moveTo,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';
import { MM_TO_PT } from './pdf-units.js';

/**
 * 원호(90도)를 3차 베지어 곡선으로 근사할 때의 제어점 비율 상수.
 *
 * 원의 90도 호를 단일 3차 베지어로 근사할 때, 호의 양 끝점으로부터
 * 반경의 `kappa ≈ 0.5522847498` 배만큼 접선 방향으로 제어점을 내보내면
 * 최대 반경 오차가 약 0.02% 이하로 수렴한다 (`4 * (√2 − 1) / 3`).
 */
export const BEZIER_ARC_KAPPA = 0.5522847498307936;

/**
 * PDF 좌표계(pt)에서의 4모서리 반경.
 * - `tl`: 좌상단(top-left)
 * - `tr`: 우상단(top-right)
 * - `br`: 우하단(bottom-right)
 * - `bl`: 좌하단(bottom-left)
 */
export type PdfCornerRadiiPt = {
  tl: number;
  tr: number;
  br: number;
  bl: number;
};

/**
 * mm 단위의 4모서리 반경.
 *
 * `PdfCornerRadiiPt`의 mm 원본으로, `drawBackground`/`drawBorder`/`overlayImageOnPdf`
 * 설정에서 받는 단위다. PDF 경로 빌더(`buildRoundedRectPdfPathOps`)에 전달하기 전에
 * `MM_TO_PT`를 곱해 pt(`PdfCornerRadiiPt`)로 변환한다.
 */
export type CornerRadiiMm = {
  tl: number;
  tr: number;
  br: number;
  bl: number;
};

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
 * PDF 좌표계에서 `[x, x + width] × [y, y + height]` 영역에 대한 둥근 사각형
 * 닫힌 서브패스(`moveTo`/`lineTo`/`AppendBezierCurve`/`closePath`) 오퍼레이터를 생성한다.
 *
 * 주의: PDF 좌표계에서 `y`는 하단(bottom)이고 `y + height`가 상단(top)이다.
 * - 좌상단(`tl`): `(x, y + height)` 코너
 * - 우상단(`tr`): `(x + width, y + height)` 코너
 * - 우하단(`br`): `(x + width, y)` 코너
 * - 좌하단(`bl`): `(x, y)` 코너
 *
 * 각 모서리 반경이 `0`이면 해당 코너는 베지어 없이 직선으로 그려진다.
 *
 * @param x - 사각형 좌하단 X (pt)
 * @param y - 사각형 좌하단 Y (pt)
 * @param width - 사각형 폭 (pt)
 * @param height - 사각형 높이 (pt)
 * @param radiiPt - 4모서리 반경 (pt)
 * @returns 둥근 사각형 닫힌 서브패스 PDF 오퍼레이터 배열
 *
 * @example
 * ```ts
 * const ops = buildRoundedRectPdfPathOps(0, 0, 100, 50, {
 *   tl: 10, tr: 10, br: 0, bl: 0,
 * });
 * // moveTo(10, 50) → lineTo(90, 50) → c(우상단 원호) → … → closePath()
 * ```
 */
export const buildRoundedRectPdfPathOps = (
  x: number,
  y: number,
  width: number,
  height: number,
  radiiPt: PdfCornerRadiiPt,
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
  const sanitizeRadius = (r: number): number =>
    Number.isFinite(r) && r > 0 ? r : 0;
  let tl = sanitizeRadius(radiiPt.tl);
  let tr = sanitizeRadius(radiiPt.tr);
  let br = sanitizeRadius(radiiPt.br);
  let bl = sanitizeRadius(radiiPt.bl);
  const scaleFactor = Math.min(
    1,
    tl + tr > 0 ? width / (tl + tr) : 1,
    bl + br > 0 ? width / (bl + br) : 1,
    tl + bl > 0 ? height / (tl + bl) : 1,
    tr + br > 0 ? height / (tr + br) : 1,
  );
  if (scaleFactor < 1) {
    tl *= scaleFactor;
    tr *= scaleFactor;
    br *= scaleFactor;
    bl *= scaleFactor;
  }
  const k = 1 - BEZIER_ARC_KAPPA;
  const right = x + width;
  const top = y + height;

  const ops: PDFOperator[] = [];

  // 상단 직선 시작점: 좌상단 원호 끝점 (x + tl, top)
  ops.push(moveTo(x + tl, top));

  // 상단 직선 → 우상단 코너 시작점 (right - tr, top)
  ops.push(lineTo(right - tr, top));
  if (tr > 0) {
    ops.push(
      cubicBezierTo(right - tr * k, top, right, top - tr * k, right, top - tr),
    );
  }

  // 우측 직선 → 우하단 코너 시작점 (right, y + br)
  ops.push(lineTo(right, y + br));
  if (br > 0) {
    ops.push(
      cubicBezierTo(right, y + br * k, right - br * k, y, right - br, y),
    );
  }

  // 하단 직선 → 좌하단 코너 시작점 (x + bl, y)
  ops.push(lineTo(x + bl, y));
  if (bl > 0) {
    ops.push(cubicBezierTo(x + bl * k, y, x, y + bl * k, x, y + bl));
  }

  // 좌측 직선 → 좌상단 코너 시작점 (x, top - tl)
  ops.push(lineTo(x, top - tl));
  if (tl > 0) {
    ops.push(cubicBezierTo(x, top - tl * k, x + tl * k, top, x + tl, top));
  }

  ops.push(closePath());
  return ops;
};

/**
 * 회전(y-down 로컬 프레임)에서 PDF 좌표계(y-up) 경로 빌더에 맞춰
 * 상단/하단 모서리 반경을 교환한다.
 *
 * `drawBackground`/`drawBorder`의 회전 경로는 `scale(1, -1)`로 로컬 프레임을
 * 화면(y-down)으로 뒤집는데, `buildRoundedRectPdfPathOps`는 y-up을 가정하므로
 * `tl ↔ bl`, `tr ↔ br`을 교환해야 화면 기준 반경이 올바른 코너에 붙는다.
 *
 * @param radii - 화면 기준 모서리 반경 (pt)
 * @returns 상단/하단이 교환된 모서리 반경
 */
export const swapTopBottomRadii = (radii: PdfCornerRadiiPt): PdfCornerRadiiPt => ({
  tl: radii.bl,
  tr: radii.br,
  br: radii.tr,
  bl: radii.tl,
});

/**
 * mm 단위 모서리 반경을 pt 단위로 변환한다.
 *
 * @param radii - mm 단위 모서리 반경 (미설정이면 전부 0)
 * @returns pt 단위 모서리 반경
 */
export const cornerRadiiMmToPt = (radii: CornerRadiiMm | undefined): PdfCornerRadiiPt => {
  if (radii === undefined) return { tl: 0, tr: 0, br: 0, bl: 0 };
  return {
    tl: radii.tl * MM_TO_PT,
    tr: radii.tr * MM_TO_PT,
    br: radii.br * MM_TO_PT,
    bl: radii.bl * MM_TO_PT,
  };
};

type Pt = { x: number; y: number };
type CubicSegment = { p0: Pt; p1: Pt; p2: Pt; p3: Pt };

const midPt = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

const splitCubicAtMid = (seg: CubicSegment): [CubicSegment, CubicSegment] => {
  const m01 = midPt(seg.p0, seg.p1);
  const m12 = midPt(seg.p1, seg.p2);
  const m23 = midPt(seg.p2, seg.p3);
  const m012 = midPt(m01, m12);
  const m123 = midPt(m12, m23);
  const m = midPt(m012, m123);
  return [
    { p0: seg.p0, p1: m01, p2: m012, p3: m },
    { p0: m, p1: m123, p2: m23, p3: seg.p3 },
  ];
};

const emitCubic = (seg: CubicSegment): PDFOperator =>
  cubicBezierTo(seg.p1.x, seg.p1.y, seg.p2.x, seg.p2.y, seg.p3.x, seg.p3.y);

/**
 * 둥근 사각형의 단일 변(직선 + 인접 코너 원호 절반)에 해당하는 열린 서브패스
 * 오퍼레이터를 생성한다. 비균일 두께 점선/파선 테두리의 변별 스트로크용.
 *
 * @param x - 사각형 좌하단 X (pt)
 * @param y - 사각형 좌하단 Y (pt)
 * @param width - 사각형 폭 (pt)
 * @param height - 사각형 높이 (pt)
 * @param radiiPt - 4모서리 반경 (pt)
 * @param edge - 그릴 변 (`'top' | 'right' | 'bottom' | 'left'`)
 * @returns 열린 서브패스 PDF 오퍼레이터 배열
 */
export const buildRoundedRectEdgePathOps = (
  x: number,
  y: number,
  width: number,
  height: number,
  radiiPt: PdfCornerRadiiPt,
  edge: 'top' | 'right' | 'bottom' | 'left',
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
  const sanitizeRadius = (r: number): number =>
    Number.isFinite(r) && r > 0 ? r : 0;
  let tl = sanitizeRadius(radiiPt.tl);
  let tr = sanitizeRadius(radiiPt.tr);
  let br = sanitizeRadius(radiiPt.br);
  let bl = sanitizeRadius(radiiPt.bl);
  const scaleFactor = Math.min(
    1,
    tl + tr > 0 ? width / (tl + tr) : 1,
    bl + br > 0 ? width / (bl + br) : 1,
    tl + bl > 0 ? height / (tl + bl) : 1,
    tr + br > 0 ? height / (tr + br) : 1,
  );
  if (scaleFactor < 1) {
    tl *= scaleFactor;
    tr *= scaleFactor;
    br *= scaleFactor;
    bl *= scaleFactor;
  }
  const k = 1 - BEZIER_ARC_KAPPA;
  const right = x + width;
  const top = y + height;

  const tlArc: CubicSegment | null = tl > 0
    ? { p0: { x, y: top - tl }, p1: { x, y: top - tl * k }, p2: { x: x + tl * k, y: top }, p3: { x: x + tl, y: top } }
    : null;
  const trArc: CubicSegment | null = tr > 0
    ? { p0: { x: right - tr, y: top }, p1: { x: right - tr * k, y: top }, p2: { x: right, y: top - tr * k }, p3: { x: right, y: top - tr } }
    : null;
  const brArc: CubicSegment | null = br > 0
    ? { p0: { x: right, y: y + br }, p1: { x: right, y: y + br * k }, p2: { x: right - br * k, y }, p3: { x: right - br, y } }
    : null;
  const blArc: CubicSegment | null = bl > 0
    ? { p0: { x: x + bl, y }, p1: { x: x + bl * k, y }, p2: { x, y: y + bl * k }, p3: { x, y: y + bl } }
    : null;

  const ops: PDFOperator[] = [];
  if (edge === 'top') {
    const startArc = tlArc ? splitCubicAtMid(tlArc)[1] : null;
    ops.push(moveTo(startArc ? startArc.p0.x : x, startArc ? startArc.p0.y : top));
    if (startArc) ops.push(emitCubic(startArc));
    ops.push(lineTo(right - tr, top));
    if (trArc) ops.push(emitCubic(splitCubicAtMid(trArc)[0]));
  } else if (edge === 'right') {
    const startArc = trArc ? splitCubicAtMid(trArc)[1] : null;
    ops.push(moveTo(startArc ? startArc.p0.x : right, startArc ? startArc.p0.y : top));
    if (startArc) ops.push(emitCubic(startArc));
    ops.push(lineTo(right, y + br));
    if (brArc) ops.push(emitCubic(splitCubicAtMid(brArc)[0]));
  } else if (edge === 'bottom') {
    const startArc = brArc ? splitCubicAtMid(brArc)[1] : null;
    ops.push(moveTo(startArc ? startArc.p0.x : right, startArc ? startArc.p0.y : y));
    if (startArc) ops.push(emitCubic(startArc));
    ops.push(lineTo(x + bl, y));
    if (blArc) ops.push(emitCubic(splitCubicAtMid(blArc)[0]));
  } else {
    const startArc = blArc ? splitCubicAtMid(blArc)[1] : null;
    ops.push(moveTo(startArc ? startArc.p0.x : x, startArc ? startArc.p0.y : y));
    if (startArc) ops.push(emitCubic(startArc));
    ops.push(lineTo(x, top - tl));
    if (tlArc) ops.push(emitCubic(splitCubicAtMid(tlArc)[0]));
  }
  return ops;
};
