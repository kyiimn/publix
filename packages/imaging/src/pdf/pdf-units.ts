/**
 * PDF 도면 유틸 공용 변환 상수/헬퍼.
 *
 * draw-* 유틸들이 공유하는 mm→pt 변환과 CMYK 색상 정규화를 한 곳에 모은다.
 * 이 파일은 `pdf/index.ts`에서 재export하지 않는다(내부 헬퍼).
 *
 * @module pdf/pdf-units
 */
import { cmyk } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';

/** 1 mm = 72/25.4 pt — 인쇄 표준 변환 (RULES.md#units) */
export const MM_TO_PT = 72 / 25.4;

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