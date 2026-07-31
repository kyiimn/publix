import { cmyk, LineCapStyle } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';

const PX_TO_PT = 72 / 96;
const MM_TO_PT = 2.83465;

/**
 * 테두리 두께(mm). 상/하/좌/우 각각 지정 가능.
 */
export type BorderWidth = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

/**
 * 테두리 스타일.
 * - `'solid'`: 실선
 * - `'dashed'`: 파선
 * - `'dotted'`: 점선
 */
export type BorderStyle = 'solid' | 'dashed' | 'dotted';

/**
 * CMYK 색상 (0~255).
 */
export type CMYKColor = {
  c: number;
  m: number;
  y: number;
  k: number;
};

/**
 * 테두리 그리기 설정.
 */
export type DrawBorderConfig = {
  color: CMYKColor;
  rect: { x: number; y: number; width: number; height: number };
  style: BorderStyle;
  width: BorderWidth;
};

/**
 * PDF 페이지에 박스 테두리를 그린다.
 *
 * `rect`는 CSS 픽셀 단위의 박스 위치/크기(`PrintPostDataRect`와 동일)이며,
 * `width`는 mm 단위의 테두리 두께다. 내부에서 각 단위를 pt로 변환한다.
 *
 * 테두리는 상/하/좌/우 4개의 선분으로 그려지며, `LineCapStyle.Butt`를
 * 사용한다. `style`이 `'dashed'` 또는 `'dotted'`면 `dashArray`를 설정한다.
 *
 * @param page - 테두리를 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawBorderConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawBorder(page, {
 *   color: { c: 0, m: 0, y: 0, k: 255 },
 *   rect: { x: 100, y: 200, width: 300, height: 150 },
 *   style: 'solid',
 *   width: { top: 1, bottom: 1, left: 1, right: 1 },
 * });
 * ```
 */
export const drawBorder = (
  page: PDFPage,
  config: DrawBorderConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  const baseW = config.rect.width * PX_TO_PT;
  const baseH = config.rect.height * PX_TO_PT;
  const baseX = config.rect.x * PX_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * PX_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = cmyk(
    config.color.c / 255,
    config.color.m / 255,
    config.color.y / 255,
    config.color.k / 255,
  );

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const drawLine = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
    if (thick <= 0) return;
    const dash = getDash(thick);
    const drawOptions: Parameters<typeof page.drawLine>[0] = {
      start,
      end,
      thickness: thick,
      color: borderColor,
      lineCap: LineCapStyle.Butt,
    };
    if (dash.length > 0) {
      drawOptions.dashArray = dash;
    }
    page.drawLine(drawOptions);
  };

  drawLine(
    { x: baseX, y: baseY + baseH - (tTop / 2) },
    { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
    tTop,
  );

  drawLine(
    { x: baseX, y: baseY + (tBottom / 2) },
    { x: baseX + baseW, y: baseY + (tBottom / 2) },
    tBottom,
  );

  drawLine(
    { x: baseX + (tLeft / 2), y: baseY + tBottom },
    { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
    tLeft,
  );

  drawLine(
    { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
    { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
    tRight,
  );
};