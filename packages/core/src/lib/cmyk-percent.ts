const MAX_PERCENT = 100;
const MAX_BYTE = 255;

const clampPercent = (value: number): number =>
  Math.max(0, Math.min(MAX_PERCENT, Number.isFinite(value) ? value : 0));

const clampByte = (value: number): number =>
  Math.max(0, Math.min(MAX_BYTE, Number.isFinite(value) ? value : 0));

/**
 * Converts a CMYK percentage (`0–100`, DTP admin/override domain) to the
 * 0–255 byte scale used by `layout-element` and `@publix/pdf-renderer`.
 *
 * @param percent - CMYK channel percentage; out-of-range values are clamped to 0–100.
 * @returns Rounded channel byte in the 0–255 range.
 * @throws This function does not throw; non-finite input maps to 0.
 *
 * @example
 * ```ts
 * cmykPercentToByte(100); // 255
 * cmykPercentToByte(50);  // 128
 * ```
 */
export const cmykPercentToByte = (percent: number): number =>
  Math.round((clampPercent(percent) / MAX_PERCENT) * MAX_BYTE);

/**
 * Converts a CMYK channel byte (`0–255`) back to a 0–100 percentage.
 *
 * @param byte - CMYK channel byte; out-of-range values are clamped to 0–255.
 * @returns Rounded channel percentage in the 0–100 range.
 * @throws This function does not throw; non-finite input maps to 0.
 *
 * @example
 * ```ts
 * cmykByteToPercent(255); // 100
 * cmykByteToPercent(128); // 50
 * ```
 */
export const cmykByteToPercent = (byte: number): number =>
  Math.round((clampByte(byte) / MAX_BYTE) * MAX_PERCENT);
