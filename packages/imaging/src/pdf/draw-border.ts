import { LineCapStyle } from 'pdf-lib';
import { pushGraphicsState, popGraphicsState, translate, rotateDegrees, scale } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import { MM_TO_PT, toPdfCmyk } from './pdf-units.js';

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
  /**
   * 프레임 위치·크기 (mm 단위, `PrintPostDataRect`와 동일).
   * `rotation`이 지정되면 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `width`/`height`는 로컬 크기다 (docs/FRAME_ROTATION.md §3.1).
   */
  rect: { x: number; y: number; width: number; height: number };
  /** 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음. */
  rotation?: number;
  style: BorderStyle;
  width: BorderWidth;
};

/**
 * PDF 페이지에 프레임 테두리를 그린다.
 *
 * `rect`는 mm 단위의 프레임 위치/크기(`PrintPostDataRect`와 동일)이며,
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

  const baseW = config.rect.width * MM_TO_PT;
  const baseH = config.rect.height * MM_TO_PT;
  const baseX = config.rect.x * MM_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * MM_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = toPdfCmyk(config.color);

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;

  // 회전 존재 (docs/FRAME_ROTATION.md §3.1): rect.x/y = 변환 적용 원점(T·로컬 (0,0)),
  // θ는 화면(y-down) 반시계 + 부호이므로 PDF(y-up)에서는 −θ가 된다.
  // 로컬 보더 오프셋은 화면 y-down 형태(원점 (0,0) = 로컬 좌상단, y는 아래로 +)로
  // 기술되므로 회전 뒤 scale(1, −1)로 로컬 프레임을 y 뒤집는다:
  //   화면 로컬 (px, py) → PDF 로컬 (px, −py) (§3.1 재구성 공식의 y 반전).
  // translate 앵커는 rect의 좌하단(baseY = H − y − h)이 아니라 로컬 (0,0)의
  // P 좌표(baseY = H − y)다 — 축정렬 경로와 이 점이 다르다.
  // 회전 없으면 기존 경로 (byte-identical).
  if (rotated) {
    page.pushOperators(
      pushGraphicsState(),
      translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT),
      rotateDegrees(-rotationDeg),
      scale(1, -1),
    );
    const drawLineLocal = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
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

    // 로컬 프레임(scale(1,−1) 후): 화면 로컬 y-down 오프셋 그대로 소비한다 —
    // 상단 보더(화면 로컬 y≈0)는 로컬 y≈0, 하단 보더는 로컬 y≈H.
    drawLineLocal(
      { x: 0, y: tTop / 2 },
      { x: baseW, y: tTop / 2 },
      tTop,
    );
    drawLineLocal(
      { x: 0, y: baseH - (tBottom / 2) },
      { x: baseW, y: baseH - (tBottom / 2) },
      tBottom,
    );
    drawLineLocal(
      { x: tLeft / 2, y: tTop },
      { x: tLeft / 2, y: baseH - tBottom },
      tLeft,
    );
    drawLineLocal(
      { x: baseW - (tRight / 2), y: tTop },
      { x: baseW - (tRight / 2), y: baseH - tBottom },
      tRight,
    );

    page.pushOperators(popGraphicsState());
    return;
  }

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