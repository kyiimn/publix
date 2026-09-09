import { cmyk, LineCapStyle } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

const MM_TO_PT = 72 / 25.4;

/**
 * 텍스트 장식선(밑줄/취소선) 세그먼트 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostDecoration`과 동일한 구조.
 * `ParagraphEngine._computeDecorations()` 결과를 문서 절대 좌표로 변환한 값이다.
 */
export type TextDecoration = {
  /** 선 종류 */
  kind: 'underline' | 'breakline';

  /** 지면 기준 절대 X (mm) */
  x: number;

  /** 지면 기준 절대 Y (mm) */
  y: number;

  /** 선 폭 (mm) */
  width: number;

  /** 선 두께 (mm) */
  height: number;

  /** 선 색상 (CMYK) */
  color: CMYKColor;
};

/**
 * 장식선 그리기 설정.
 */
export type DrawTextDecorationsConfig = {
  decorations: TextDecoration[];
};

/**
 * PDF 페이지에 텍스트 장식선(밑줄/취소선) 세그먼트들을 그린다.
 *
 * `decorations`는 `ParagraphEngine._computeDecorations()`가 산출한 run 단위
 * 세그먼트(절대 mm 좌표)이며, 화면에서 그려지는 실제 선 div와 동일한 엔진 좌표다.
 * `y`는 지면 기준 절대 top(mm)이므로, PDF 좌하단 원점 기준으로 선의 **하단**
 * 은 `pdfHeightPt - (y + height) × MM_TO_PT`가 된다.
 *
 * 두께(`height`)가 0 이하인 세그먼트는 건너뛴다.
 *
 * @param page - 장식선을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawTextDecorationsConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawTextDecorations(page, {
 *   decorations: [
 *     {
 *       kind: 'underline',
 *       x: 100, y: 200, width: 30, height: 0.2,
 *       color: { c: 0, m: 0, y: 0, k: 255 },
 *     },
 *   ],
 * });
 * ```
 */
export const drawTextDecorations = (
  page: PDFPage,
  config: DrawTextDecorationsConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  for (const deco of config.decorations) {
    if (deco.height <= 0 || deco.width <= 0) continue;

    const color = cmyk(
      deco.color.c / 255,
      deco.color.m / 255,
      deco.color.y / 255,
      deco.color.k / 255,
    );

    page.drawRectangle({
      x: deco.x * MM_TO_PT,
      y: pdfHeightPt - (deco.y + deco.height) * MM_TO_PT,
      width: deco.width * MM_TO_PT,
      height: deco.height * MM_TO_PT,
      color,
    });
  }
};