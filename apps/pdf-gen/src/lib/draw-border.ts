import type { CMYKColor, PrintPostDataRect } from 'layout-element';
import { cmyk, LineCapStyle } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';

const PX_TO_PT = 72 / 96;
const MM_TO_PT = 2.83465;

type BorderWidth = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

type BorderConfig = {
  color: CMYKColor;
  rect: PrintPostDataRect;
  style: 'solid' | 'dashed' | 'dotted';
  width: BorderWidth;
};

export const drawBorder = (
  page: PDFPage,
  config: BorderConfig,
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

  const borderColor = cmyk(config.color.c, config.color.m, config.color.y, config.color.k);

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

  // Top
  drawLine(
    { x: baseX, y: baseY + baseH - (tTop / 2) },
    { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
    tTop,
  );

  // Bottom
  drawLine(
    { x: baseX, y: baseY + (tBottom / 2) },
    { x: baseX + baseW, y: baseY + (tBottom / 2) },
    tBottom,
  );

  // Left
  drawLine(
    { x: baseX + (tLeft / 2), y: baseY + tBottom },
    { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
    tLeft,
  );

  // Right
  drawLine(
    { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
    { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
    tRight,
  );
};