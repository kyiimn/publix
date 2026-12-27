import { LineCapStyle } from 'pdf-lib';
import { pushGraphicsState, popGraphicsState, translate, rotateDegrees, scale } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import { MM_TO_PT, toPdfTargetColor, type PdfColorTargetSpace } from './pdf-units.js';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';

/**
 * 테이블 보더 엣지 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostBorderEdge`와 동일한 구조.
 * `TableBorderStore.toSegments()`가 테이블 면 기반으로 해석한 보더 선분을
 * 절대 mm 좌표로 변환한 것이다. `x`/`y`는 보더 면의 시작 좌표(셀 경계)이며,
 * 보더 두께에 따른 외곽/내부 정렬은 `lineIndex`와 `rowCount`/`colCount`로
 * 계산한다 (EDITING_TABLE.md 9.4 규칙).
 */
export type TableBorderEdge = {
  /** 엣지 방향 */
  direction: 'horizontal' | 'vertical';

  /** 시작 X (mm, 절대) */
  x: number;

  /** 시작 Y (mm, 절대) */
  y: number;

  /** 엣지 길이 (mm) */
  length: number;

  /** 보더 두께 (mm) */
  width: number;

  /** 보더 색상 (CMYK) */
  color: CMYKColor;

  /** 보더 스타일 */
  style: 'solid' | 'dotted' | 'dashed';

  /**
   * 그리드 라인 인덱스.
   * 수평: 0~rowCount. 수직: 0~colCount.
   * 외곽 판정은 `rowCount`/`colCount`와 함께 수행.
   */
  lineIndex: number;
};

/**
 * 테이블 보더 엣지 그리기 설정.
 */
export type DrawTableBorderEdgesConfig = {
  edges: TableBorderEdge[];
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** 테이블 행 수. 외곽 하단 보더 판정용. */
  rowCount: number;
  /** 테이블 열 수. 외곽 우측 보더 판정용. */
  colCount: number;
  /**
   * 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음.
   * 회전 존재 시 엣지 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `length`는 로컬 길이다 (docs/ENGINE.md § 13.3).
   */
  rotation?: number;
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
};

/**
 * PDF 페이지에 테이블 보더 엣지들을 그린다.
 *
 * 각 엣지는 `TableBorderStore.toSegments()`가 테이블 면 기반으로 해석한 결과를
 * 절대 mm 좌표로 변환한 것이다. `x`/`y`는 보더 면의 시작 좌표(셀 경계)이며,
 * `lineIndex`와 `rowCount`/`colCount`로 외곽/내부 보더 정렬을 계산한다
 * (EDITING_TABLE.md 9.4 규칙):
 *
 * - 외곽 상단/좌측 (`lineIndex === 0`): 보더를 테이블 안쪽으로만 그린다
 *   (시작 좌표 유지, 두께가 안쪽으로 확장)
 * - 외곽 하단/우측 (`lineIndex === rowCount`/`colCount`): 보더를 테이블 안쪽으로만 그린다
 *   (시작 좌표에서 두께만큼 뒤로 밀림)
 * - 내부: 보더를 셀 경계 중심에 양분하여 그린다 (시작 좌표에서 두께/2 뒤로 밀림)
 *
 * 좌표 변환은 `drawBorder`와 동일하게 `MM_TO_PT`를 사용한다.
 * PDF 좌표계는 좌하단 원점이므로 Y축을 뒤집는다.
 *
 * 보더 두께(`width`)가 0 이하인 엣지는 건너뛴다.
 *
 * @param page - 보더를 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawTableBorderEdgesConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawTableBorderEdges(page, {
 *   rowCount: 3,
 *   colCount: 3,
 *   edges: [
 *     {
 *       direction: 'horizontal',
 *       x: 100, y: 200, length: 300, width: 1,
 *       color: { c: 0, m: 0, y: 0, k: 255 },
 *       style: 'solid',
 *       lineIndex: 0,
 *     },
 *   ],
 * });
 * ```
 */
export const drawTableBorderEdges = (
  page: PDFPage,
  config: DrawTableBorderEdgesConfig,
): void => {
  const gsOp = buildOpacityGraphicsStateOperator(page, config.opacity);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
  const { height: pdfHeightPt } = page.getSize();
  const { edges, rowCount, colCount } = config;

  // 회전 존재 (docs/ENGINE.md § 13.3): 엣지 원점도 T·로컬 — 보더는 글자/
  // 배경과 같은 회전 프레임에서 그려져야 한다. translate(엣지 원점) → rotate(−θ)
  // → 로컬 선분. θ는 화면(y-down) 반시계 + 부호이므로 PDF(y-up)에서는 −θ.
  // 회전 없으면 기존 경로 (byte-identical).
  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;

  for (const edge of edges) {
    if (edge.width <= 0) continue;

    const color = toPdfTargetColor(edge.color, config.targetColorSpace);

    const isOuterTopOrLeft = edge.lineIndex === 0;
    const isOuterBottom = edge.direction === 'horizontal' && edge.lineIndex === rowCount;
    const isOuterRight = edge.direction === 'vertical' && edge.lineIndex === colCount;
    const isOuterBottomOrRight = isOuterBottom || isOuterRight;

    // pdf-lib drawLine 은 선의 중심축을 start/end 좌표로 사용한다 (두께가 ±width/2 로 양분).
    // 9.4 규칙에 따라 보더 중심을 화면 좌표계에서 계산한 뒤 PDF 좌표로 변환한다.
    //   - 내부: 보더 중심 = 셀 경계 (offset 0)
    //   - 외곽 상단/좌측: 보더가 테이블 안쪽으로만 → 중심 = 경계 + width/2
    //   - 외곽 하단/우측: 보더가 테이블 안쪽으로만 → 중심 = 경계 - width/2
    const centerShiftMm = isOuterTopOrLeft
      ? edge.width / 2
      : isOuterBottomOrRight
        ? -edge.width / 2
        : 0;

    const thicknessPt = edge.width * MM_TO_PT;

    const getDash = (): number[] => {
      if (edge.style === 'dashed') return [thicknessPt * 3, thicknessPt * 1.5];
      if (edge.style === 'dotted') return [thicknessPt, thicknessPt];
      return [];
    };

    if (rotated) {
      // 엣지 원점은 T·로컬(로컬 (0,0)의 P 좌표). 9.4 오프셋은 화면 y-down
      // 로컬 mm 형태(아래로 +)이므로 rotate(−θ) 뒤 scale(1, −1)로 로컬
      // 프레임을 뒤집어 화면 로컬 오프셋을 그대로 소비한다:
      //   화면 로컬 (px, py) → PDF 로컬 (px, −py) (§3.1 y 반전).
      const lengthPt = edge.length * MM_TO_PT;
      const centerShiftPt = centerShiftMm * MM_TO_PT;
      const dash = getDash();
      page.pushOperators(
        pushGraphicsState(),
        translate(edge.x * MM_TO_PT, pdfHeightPt - edge.y * MM_TO_PT),
        rotateDegrees(-rotationDeg),
        scale(1, -1),
      );
      const start = edge.direction === 'horizontal'
        ? { x: 0, y: centerShiftPt }
        : { x: centerShiftPt, y: 0 };
      const end = edge.direction === 'horizontal'
        ? { x: lengthPt, y: centerShiftPt }
        : { x: centerShiftPt, y: lengthPt };
      page.drawLine({
        start,
        end,
        thickness: thicknessPt,
        color,
        lineCap: LineCapStyle.Butt,
        ...(dash.length > 0 && { dashArray: dash }),
      });
      page.pushOperators(popGraphicsState());
      continue;
    }

    const lengthPt = edge.length * MM_TO_PT;

    const start = edge.direction === 'horizontal'
      ? { x: edge.x * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y * MM_TO_PT) };
    const end = edge.direction === 'horizontal'
      ? { x: (edge.x + edge.length) * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y + edge.length) * MM_TO_PT };

    const dash = getDash();
    page.drawLine({
      start,
      end,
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