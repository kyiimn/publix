import { cmyk, LineCapStyle } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

const MM_TO_PT = 72 / 25.4;

/**
 * 셀 대각선 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostDiagonal`과 동일한 구조.
 * 셀 내부에 그려지는 대각선으로, 보더 공유 대상이 아니다.
 */
export type TableDiagonal = {
  /** 대각선 방향 */
  direction: 'tl-br' | 'tr-bl';

  /** 시작점 X (mm, 절대) */
  x1: number;

  /** 시작점 Y (mm, 절대) */
  y1: number;

  /** 끝점 X (mm, 절대) */
  x2: number;

  /** 끝점 Y (mm, 절대) */
  y2: number;

  /** 선 두께 (mm) */
  width: number;

  /** 선 색상 (CMYK) */
  color: CMYKColor;
};

/**
 * 대각선 그리기 설정.
 */
export type DrawDiagonalsConfig = {
  diagonals: TableDiagonal[];
};

/**
 * PDF 페이지에 셀 대각선들을 그린다.
 *
 * 각 대각선은 셀 내부에 그려지며, 보더 공유 대상이 아니다.
 * `direction`이 `'tl-br'`이면 좌상단→우하단, `'tr-bl'`이면 우상단→좌하단이다.
 * `x1`/`y1`/`x2`/`y2`는 절대 mm 좌표(문서 기준)이며, `width`도 mm 단위다.
 *
 * 좌표 변환은 `drawBorder`와 동일하게 `MM_TO_PT`를 사용한다.
 * PDF 좌표계는 좌하단 원점이므로 Y축을 뒤집는다.
 *
 * @param page - 대각선을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawDiagonalsConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawDiagonals(page, {
 *   diagonals: [
 *     {
 *       direction: 'tl-br',
 *       x1: 100, y1: 200, x2: 400, y2: 500,
 *       width: 1, color: { c: 0, m: 0, y: 0, k: 255 },
 *     },
 *   ],
 * });
 * ```
 */
export const drawDiagonals = (
  page: PDFPage,
  config: DrawDiagonalsConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  for (const diag of config.diagonals) {
    if (diag.width <= 0) continue;

    const color = cmyk(
      diag.color.c / 255,
      diag.color.m / 255,
      diag.color.y / 255,
      diag.color.k / 255,
    );

    const thicknessPt = diag.width * MM_TO_PT;

    page.drawLine({
      start: { x: diag.x1 * MM_TO_PT, y: pdfHeightPt - (diag.y1 * MM_TO_PT) },
      end: { x: diag.x2 * MM_TO_PT, y: pdfHeightPt - (diag.y2 * MM_TO_PT) },
      thickness: thicknessPt,
      color,
      lineCap: LineCapStyle.Butt,
    });
  }
};