const MAX_PERCENT = 100;
const MAX_BYTE = 255;

const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

/**
 * Clamps a tint percentage using the cross-package SSOT contract:
 * - omitted (`undefined`/`null`) → 100
 * - explicit non-finite (`NaN`, `±Infinity`) → 0
 * - finite values → `[0, 100]`
 *
 * @param tint - Raw tint percentage.
 * @returns Clamped tint percentage.
 * @throws This function does not throw.
 */
export const clampTintPercent = (tint: number | undefined | null): number => {
  if (tint === undefined || tint === null) return 100;
  if (!Number.isFinite(tint)) return 0;
  return normalizeZero(Math.max(0, Math.min(MAX_PERCENT, tint)));
};

/**
 * Clamps a unit tint (`0..1`) using the cross-package SSOT contract.
 * Omitted input maps to 1; explicit non-finite input maps to 0.
 *
 * @param tint - Raw unit tint.
 * @returns Clamped unit tint in `[0, 1]`.
 * @throws This function does not throw.
 */
export const clampUnitTint = (tint: number | undefined | null): number => {
  if (tint === undefined || tint === null) return 1;
  if (!Number.isFinite(tint)) return 0;
  return normalizeZero(Math.max(0, Math.min(1, tint)));
};

/**
 * Combines independent subtractive ink coverages with the single shared
 * formula `1 - Π(1 - c_i)` where every coverage `c_i` is clamped to `[0, 1]`.
 *
 * This is the SSOT for DeviceN process reduction and mixed-ink coverage
 * multiplication; non-finite inputs contribute no ink (`0`).
 *
 * @param coverages - Individual ink coverages in `[0, 1]`.
 * @returns Combined coverage in `[0, 1]`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * combineSubtractiveCoverage([0.5, 0.5]); // 0.75
 * ```
 */
export const combineSubtractiveCoverage = (
  coverages: readonly number[],
): number => {
  let transmitted = 1;
  for (const coverage of coverages) {
    const clamped = Number.isFinite(coverage)
      ? Math.max(0, Math.min(1, coverage))
      : 0;
    transmitted *= 1 - clamped;
  }
  return normalizeZero(1 - transmitted);
};

const clampPercent = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAX_PERCENT, value));
};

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
  normalizeZero(Math.round((clampPercent(percent) / MAX_PERCENT) * MAX_BYTE));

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
  normalizeZero(Math.round((clampByte(byte) / MAX_BYTE) * MAX_PERCENT));
