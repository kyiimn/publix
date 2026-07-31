import { CMYKColor, PrintPostDataRect } from "layout-element";
import { cmyk, LineCapStyle, PDFPage } from "pdf-lib";

const PX_TO_PT = 72 / 96;
const MM_TO_PT = 2.83465;

type BorderWidth = {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// 전체 설정 객체
type BorderConfig = {
  color: CMYKColor; // CMYK 색상
  rect: PrintPostDataRect;
  style: 'solid' | 'dashed' | 'dotted';         // 선 스타일
  width: BorderWidth;     // 4방향 두께 (mm)
}

export const drawBorder = (
  page: PDFPage,
  config: BorderConfig
) => {
  const { height: pdfHeightPt } = page.getSize();

  // 2. 좌표 변환 (HTML px -> PDF pt)
  const baseW = config.rect.width * PX_TO_PT;
  const baseH = config.rect.height * PX_TO_PT;
  const baseX = config.rect.x * PX_TO_PT;

  // PDF Y좌표 계산 (Bottom-Left 기준, Y축 반전)
  const baseY = pdfHeightPt - (config.rect.y * PX_TO_PT) - baseH;

  // 3. 테두리 두께 변환 (mm -> pt)
  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = cmyk(config.color.c, config.color.m, config.color.y, config.color.k);

  // 대시 스타일 계산 헬퍼
  const getDash = (thick: number): number[] | undefined => {
    if (config.style === 'solid') return undefined;
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick]; // 점선
    return undefined;
  };

  // 선 그리기 헬퍼 (Butt Cap: 좌표에서 정확히 끊음)
  const drawLine = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number) => {
    if (thick <= 0) return;
    page.drawLine({
      start, end,
      thickness: thick,
      color: borderColor,
      dashArray: getDash(thick),
      lineCap: LineCapStyle.Butt,
    });
  };

  // -------------------------------------------------------
  // 4. 실제 그리기 (Inset Offset 적용)
  // 두께의 절반만큼 안쪽으로 이동시켜, 외곽선이 Rect를 벗어나지 않게 함
  // -------------------------------------------------------

  // [Top Line] (위쪽)
  // Y위치: 상단(baseY + baseH)에서 두께 절반만큼 내림(-)
  drawLine(
    { x: baseX, y: baseY + baseH - (tTop / 2) },
    { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
    tTop
  );

  // [Bottom Line] (아래쪽)
  // Y위치: 하단(baseY)에서 두께 절반만큼 올림(+)
  drawLine(
    { x: baseX, y: baseY + (tBottom / 2) },
    { x: baseX + baseW, y: baseY + (tBottom / 2) },
    tBottom
  );

  // [Left Line] (왼쪽)
  // X위치: 좌측(baseX)에서 두께 절반만큼 우측 이동(+)
  // 높이: 상하 테두리 두께만큼 뺀 공간만 채움 (겹침 방지)
  drawLine(
    { x: baseX + (tLeft / 2), y: baseY + tBottom },
    { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
    tLeft
  );

  // [Right Line] (오른쪽)
  // X위치: 우측(baseX + baseW)에서 두께 절반만큼 좌측 이동(-)
  drawLine(
    { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
    { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
    tRight
  );
};
