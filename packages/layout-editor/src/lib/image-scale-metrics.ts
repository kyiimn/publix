import { DEFAULT_IMAGE_DPI, type ImageData, type ImageEngine } from 'layout-element/react';

/** 배율 → 백분율 변환 상수. */
export const PERCENT_MULTIPLIER = 100;

/** 이미지의 표시 배율과 유효 해상도. */
export type ImageScaleMetrics = {
  baseDpi: number;
  displayWidthMm: number;
  displayHeightMm: number;
  originalWidthMm: number | undefined;
  originalHeightMm: number | undefined;
  /** 원본·표시 치수가 모두 양수여야 실제 배율·유효 해상도를 측정할 수 있다. */
  isMeasurable: boolean;
  scaleX: number;
  scaleY: number;
  effectiveDpiX: number;
  effectiveDpiY: number;
  effectiveDpi: number;
  aspectDistortionPct: number;
  maxScalePct: number;
};

/**
 * 이미지의 표시 크기와 원본 크기로 배율·유효 해상도를 계산한다.
 *
 * 프리플라이트 규칙과 정보 패널이 함께 쓰는 단일 소스다. 원본 크기를 모르면 배율 1로 간주하고
 * `isMeasurable`을 `false`로 둔다.
 */
export const computeImageScaleMetrics = (
  imageEngine: ImageEngine,
  imageData: Pick<ImageData, 'dpi' | 'originalWidth' | 'originalHeight'>,
): ImageScaleMetrics => {
  const baseDpi =
    typeof imageData.dpi === 'number' && Number.isFinite(imageData.dpi) && imageData.dpi > 0
      ? imageData.dpi
      : DEFAULT_IMAGE_DPI;
  const display = imageEngine.displayRect;
  const displayWidthMm = display.absWidth;
  const displayHeightMm = display.absHeight;
  const origW = imageData.originalWidth;
  const origH = imageData.originalHeight;

  const isMeasurable =
    origW !== undefined &&
    origW > 0 &&
    origH !== undefined &&
    origH > 0 &&
    displayWidthMm > 0 &&
    displayHeightMm > 0;

  if (isMeasurable) {
    const scaleX = displayWidthMm / origW;
    const scaleY = displayHeightMm / origH;
    const effectiveDpiX = baseDpi / scaleX;
    const effectiveDpiY = baseDpi / scaleY;
    const effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
    const maxScale = Math.max(scaleX, scaleY);
    const aspectDistortionPct =
      maxScale > 0 ? (Math.abs(scaleX - scaleY) / maxScale) * PERCENT_MULTIPLIER : 0;

    return {
      baseDpi,
      displayWidthMm,
      displayHeightMm,
      originalWidthMm: origW,
      originalHeightMm: origH,
      isMeasurable: true,
      scaleX,
      scaleY,
      effectiveDpiX,
      effectiveDpiY,
      effectiveDpi,
      aspectDistortionPct,
      maxScalePct: maxScale * PERCENT_MULTIPLIER,
    };
  }

  return {
    baseDpi,
    displayWidthMm,
    displayHeightMm,
    originalWidthMm: origW,
    originalHeightMm: origH,
    isMeasurable: false,
    scaleX: 1,
    scaleY: 1,
    effectiveDpiX: baseDpi,
    effectiveDpiY: baseDpi,
    effectiveDpi: baseDpi,
    aspectDistortionPct: 0,
    maxScalePct: PERCENT_MULTIPLIER,
  };
};
