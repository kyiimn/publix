import { cmyk, LineCapStyle } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

const MM_TO_PT = 72 / 25.4;

/**
 * 테이블 보더 엣지 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostBorderEdge`와 동일한 구조.
 * `border-resolver`가 border-collapse 규칙으로 해석한 결과를
 * 절대 mm 좌표로 변환한 것이다.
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
};

/**
 * 테이블 보더 엣지 그리기 설정.
 */
export type DrawTableBorderEdgesConfig = {
  edges: TableBorderEdge[];
};

/**
 * PDF 페이지에 테이블의 border-collapse 엣지들을 그린다.
 *
 * 각 엣지는 `layout-element`의 `border-resolver`가 해석한 결과로,
 * 인접 셀의 보더 선언을 중복 제거한 단일 선분이다. 엣지의 `x`/`y`는
 * 절대 mm 좌표(문서 기준)이며, `length`/`width`도 mm 단위다.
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
 *   edges: [
 *     {
 *       direction: 'horizontal',
 *       x: 100, y: 200, length: 300, width: 1,
 *       color: { c: 0, m: 0, y: 0, k: 255 },
 *       style: 'solid',
 *     },
 *   ],
 * });
 * ```
 */
export const drawTableBorderEdges = (
  page: PDFPage,
  config: DrawTableBorderEdgesConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  for (const edge of config.edges) {
    if (edge.width <= 0) continue;

    const color = cmyk(
      edge.color.c / 255,
      edge.color.m / 255,
      edge.color.y / 255,
      edge.color.k / 255,
    );

    const startXPt = edge.x * MM_TO_PT;
    const startYPt = pdfHeightPt - (edge.y * MM_TO_PT);
    const lengthPt = edge.length * MM_TO_PT;
    const thicknessPt = edge.width * MM_TO_PT;

    const getDash = (): number[] => {
      if (edge.style === 'dashed') return [thicknessPt * 3, thicknessPt * 1.5];
      if (edge.style === 'dotted') return [thicknessPt, thicknessPt];
      return [];
    };

    const start = { x: startXPt, y: startYPt };
    const end = edge.direction === 'horizontal'
      ? { x: startXPt + lengthPt, y: startYPt }
      : { x: startXPt, y: startYPt - lengthPt };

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
};