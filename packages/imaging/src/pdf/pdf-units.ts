/**
 * PDF 도면 유틸 공용 변환 상수/헬퍼.
 *
 * draw-* 유틸들이 공유하는 mm→pt 변환과 CMYK 색상 정규화를 한 곳에 모은다.
 * 이 파일은 `pdf/index.ts`에서 재export하지 않는다(내부 헬퍼).
 *
 * @module pdf/pdf-units
 */
import { cmyk, grayscale, rgb, type Color } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

/** 1 mm = 72/25.4 pt — 인쇄 표준 변환 (RULES.md#units) */
export const MM_TO_PT = 72 / 25.4;

/** Colour operator target space for shared PDF drawing helpers. */
export type PdfColorTargetSpace = 'CMYK' | 'Gray' | 'RGB';

const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * 0~255 CMYK 색상을 pdf-lib `cmyk()`(0~1)로 정규화한다.
 *
 * @param color - 0~255 범위의 CMYK 색상
 * @returns pdf-lib 색상 객체
 *
 * @example
 * toPdfCmyk({ c: 0, m: 0, y: 0, k: 255 }); // cmyk(0, 0, 0, 1)
 */
export const toPdfCmyk = (color: CMYKColor): ReturnType<typeof cmyk> =>
  cmyk(color.c / 255, color.m / 255, color.y / 255, color.k / 255);

/**
 * Converts 0–255 CMYK source colour values into a pdf-lib colour object in the
 * requested OutputIntent colour space (byte-identical CMYK by default).
 *
 * @param color - 0–255 CMYK source colour.
 * @param targetColorSpace - Target colour space (default `'CMYK'`).
 * @returns pdf-lib CMYK, Grayscale, or RGB colour object.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * toPdfTargetColor({ c: 0, m: 0, y: 0, k: 255 }, 'Gray'); // grayscale(0)
 * toPdfTargetColor({ c: 0, m: 255, y: 255, k: 0 }, 'RGB'); // rgb(1, 0, 0)
 * ```
 */
export const toPdfTargetColor = (
  color: CMYKColor,
  targetColorSpace: PdfColorTargetSpace = 'CMYK',
): Color => {
  const c = color.c / 255;
  const m = color.m / 255;
  const y = color.y / 255;
  const k = color.k / 255;
  if (targetColorSpace === 'Gray') {
    const gray = 1 - Math.min(1, k + 0.30 * c + 0.59 * m + 0.11 * y);
    return grayscale(clampUnit(gray));
  }
  if (targetColorSpace === 'RGB') {
    const invK = 1 - k;
    return rgb(
      clampUnit((1 - c) * invK),
      clampUnit((1 - m) * invK),
      clampUnit((1 - y) * invK),
    );
  }
  return cmyk(c, m, y, k);
};