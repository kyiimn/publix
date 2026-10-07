import type { PDFPage } from 'pdf-lib';
import { pushGraphicsState, popGraphicsState, translate, rotateDegrees, scale } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import { MM_TO_PT, toPdfCmyk } from './pdf-units.js';

/**
 * 배경 그리기 설정.
 */
export type DrawBackgroundConfig = {
  /** 배경색 (CMYK). */
  color: CMYKColor;
  /**
   * 프레임 위치·크기 (mm 단위, `PrintPostDataRect`와 동일).
   * `rotation`이 지정되면 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `width`/`height`는 로컬 크기다 (docs/FRAME_ROTATION.md §3.1).
   */
  rect: { x: number; y: number; width: number; height: number };
  /**
   * 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음.
   * 회전 존재 시 rect는 `p_page = (x, y) + R(θ) · p_local` 쿼드로 그려진다.
   */
  rotation?: number;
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
 * `rect`는 mm 단위의 프레임 위치/크기(`PrintPostDataRect`와 동일)이며,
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

  const w = config.rect.width * MM_TO_PT;
  const h = config.rect.height * MM_TO_PT;
  const x = config.rect.x * MM_TO_PT;
  const y = pdfHeightPt - (config.rect.y * MM_TO_PT) - h;

  const color = toPdfCmyk(config.color);

  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;
  if (rotated) {
    // 계약 (docs/FRAME_ROTATION.md §3.1): rect.x/y = T·로컬 (0,0) — 쿼드
    // `P, P+R(θ)(w,0), P+R(θ)(w,h), P+R(θ)(0,h)`. θ는 화면(y-down) 반시계 +
    // 부호이므로 PDF(y-up)에서는 −θ가 된다.
    // 로컬 rect는 화면 y-down 형태 (원점 (0,0) = 로컬 좌상단, y는 아래로 +)로
    // 기술되므로, 회전 뒤 scale(1, −1)로 로컬 프레임을 y 뒤집는다:
    //   화면 로컬 (px, py) → PDF 로컬 (px, −py) (§3.1 재구성 공식의 y 반전)
    // rect.x/y는 축정렬 사각형의 하단이 아니라 로컬 (0,0)의 P 좌표이므로
    // translate(x, H − y) — h를 빼지 않는다 (축정렬 경로와 이 점이 다르다).
    page.pushOperators(
      pushGraphicsState(),
      translate(x, pdfHeightPt - config.rect.y * MM_TO_PT),
      rotateDegrees(-rotationDeg),
      scale(1, -1),
    );
    page.drawRectangle({
      x: 0,
      y: 0,
      width: w,
      height: h,
      color,
      ...(config.opacity !== undefined && { opacity: config.opacity }),
    });
    page.pushOperators(popGraphicsState());
    return;
  }

  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color,
    ...(config.opacity !== undefined && { opacity: config.opacity }),
  });
};