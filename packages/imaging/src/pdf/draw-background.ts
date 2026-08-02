import { cmyk } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

const PX_TO_PT = 72 / 96;

/**
 * 배경 그리기 설정.
 */
export type DrawBackgroundConfig = {
  /** 배경색 (CMYK). */
  color: CMYKColor;
  /** 박스 위치·크기 (CSS 픽셀 단위, `PrintPostDataRect`와 동일). */
  rect: { x: number; y: number; width: number; height: number };
  /**
   * 배경색 투명도 (0~1).
   * `1` 또는 `undefined`면 불투명, `0`이면 완전 투명, `0.5`면 반투명.
   * pdf-lib가 내부적으로 `ExtGState`(`ca` fill alpha)를 생성하여 적용한다.
   */
  opacity?: number;
};

/**
 * PDF 페이지에 반투명 배경색 사각형을 그린다.
 *
 * `rect`는 CSS 픽셀 단위의 박스 위치/크기(`PrintPostDataRect`와 동일)이며,
 * 내부에서 pt 단위로 변환한다. PDF 좌표계는 좌하단 원점이므로 Y축을 뒤집는다.
 * `color`는 CMYK(0~255) → pdf-lib `cmyk()`로 변환하여 전달한다.
 * `opacity`는 pdf-lib `drawRectangle`의 `opacity` 파라미터에 직접 전달되며,
 * pdf-lib가 PDF `ExtGState`의 fill alpha(`ca`) 상수로 처리한다.
 *
 * `drawBorder`와 동일한 좌표 변환 로직을 사용하므로, 동일한 `rect`로
 * `drawBackground`를 먼저 호출하고 `drawBorder`를 이어 호출하면
 * 테두리 안쪽에 배경이 깔린다.
 *
 * @param page - 배경을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawBackgroundConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * // 50% 불투명한 마젠타 배경
 * drawBackground(page, {
 *   color: { c: 0, m: 255, y: 255, k: 0 },
 *   rect: { x: 100, y: 200, width: 300, height: 150 },
 *   opacity: 0.5,
 * });
 * ```
 */
export const drawBackground = (
  page: PDFPage,
  config: DrawBackgroundConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  const w = config.rect.width * PX_TO_PT;
  const h = config.rect.height * PX_TO_PT;
  const x = config.rect.x * PX_TO_PT;
  const y = pdfHeightPt - (config.rect.y * PX_TO_PT) - h;

  const color = cmyk(
    config.color.c / 255,
    config.color.m / 255,
    config.color.y / 255,
    config.color.k / 255,
  );

  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color,
    ...(config.opacity !== undefined && { opacity: config.opacity }),
  });
};