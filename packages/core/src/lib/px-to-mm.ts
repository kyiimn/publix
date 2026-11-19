/**
 * Convert pixels to millimeters, rounded to one decimal place.
 *
 * @param px - Pixel value to convert
 * @param dpi - Dots-per-inch of the target device/render context
 * @returns Millimeters (1 decimal), or 0 when dpi is not positive
 *
 * @example
 * ```ts
 * pxToMm(96, 96); // → 25.4 (96 px at 96 dpi = 1 inch = 25.4 mm)
 * pxToMm(10, 0);  // → 0
 * ```
 */
export const pxToMm = (px: number, dpi: number): number => {
  if (dpi <= 0) return 0;
  return Math.round((px / dpi) * 25.4 * 10) / 10;
};
