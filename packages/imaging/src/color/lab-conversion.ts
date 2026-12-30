/**
 * CIE Lab (D50) ↔ XYZ (D50) ↔ Bradford ↔ XYZ (D65) ↔ sRGB conversions,
 * CIEDE2000 color difference and subtractive ink screen blending.
 *
 * The math follows ICC.1:2010 Annex E (Bradford chromatic adaptation),
 * IEC 61966-2-1 (sRGB transfer/matrix) and Sharma, Wu & Dalal (2005) for
 * CIEDE2000 (kL = kC = kH = 1). No simplified Lab formulas are used.
 *
 * @module color/lab-conversion
 */

import type { LabColor } from '@publix/core';

/** RGB triple in the 0–255 sRGB byte domain. */
export type RgbColor = {
  r: number;
  g: number;
  b: number;
};

/** Result of converting a D50 Lab color to display sRGB. */
export type LabToSrgbResult = RgbColor & {
  /** `true` when the linear sRGB components leave the 0–1 display gamut before clamping. */
  outOfGamut: boolean;
};

/** A representative ink RGB color and its tint percentage (0–100) for subtractive blending. */
export type TintedInk = {
  rgb: RgbColor;
  tintPct: number;
};

type Vec3 = readonly [number, number, number];
type Mat3 = readonly [Vec3, Vec3, Vec3];

/** CIE D50 reference white (ASTM E308 / ICC.1, ISO 32000-1 Table 65). */
export const D50_WHITE_POINT = [0.96422, 1, 0.82521] as const;

/** Internal alias for {@link D50_WHITE_POINT}. */
const D50_WHITE: Vec3 = D50_WHITE_POINT;

/** Bradford D50 → D65 chromatic adaptation matrix (ICC.1:2010 Annex E). */
const BRADFORD_D50_TO_D65: Mat3 = [
  [0.9555766, -0.0230393, 0.0631636],
  [-0.0282895, 1.0099416, 0.0210077],
  [0.0122982, -0.020483, 1.3299098],
];

/** Bradford D65 → D50 inverse matrix (ICC.1:2010 Annex E). */
const BRADFORD_D65_TO_D50: Mat3 = [
  [1.0478112, 0.0228866, -0.050127],
  [0.0295424, 0.9904844, -0.0170491],
  [-0.0092345, 0.0150436, 0.7521316],
];

/** XYZ (D65) → linear sRGB matrix (IEC 61966-2-1). */
const XYZ_D65_TO_LINEAR_SRGB: Mat3 = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];

/** Linear sRGB → XYZ (D65) matrix (IEC 61966-2-1, inverse of the above). */
const LINEAR_SRGB_TO_XYZ_D65: Mat3 = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];

/** CIE Lab piecewise transfer constants: (6/29)^3 and 24389/27. */
const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

/** sRGB transfer function threshold and constants (IEC 61966-2-1). */
const SRGB_LINEAR_THRESHOLD = 0.0031308;
const SRGB_ENCODED_THRESHOLD = 0.04045;
const SRGB_SLOPE = 12.92;
const SRGB_SCALE = 1.055;
const SRGB_OFFSET = 0.055;
const SRGB_GAMMA = 2.4;

/** Tolerance used when deciding whether linear sRGB values are inside [0, 1]. */
const GAMUT_EPSILON = 1e-4;

const DEG_PER_RAD = 180 / Math.PI;
const RAD_PER_DEG = Math.PI / 180;

/**
 * Multiplies a 3×3 matrix by a 3-element column vector.
 *
 * @param matrix - Row-major 3×3 matrix.
 * @param vector - Column vector.
 * @returns Resulting column vector.
 * @throws This function does not throw.
 */
const applyMatrix3 = (matrix: Mat3, vector: Vec3): Vec3 => {
  const [row0, row1, row2] = matrix;
  const [x, y, z] = vector;
  return [
    row0[0] * x + row0[1] * y + row0[2] * z,
    row1[0] * x + row1[1] * y + row1[2] * z,
    row2[0] * x + row2[1] * y + row2[2] * z,
  ];
};

/**
 * Clamps a number to the inclusive [0, 1] interval.
 *
 * @param value - Input value.
 * @returns Clamped value in [0, 1].
 * @throws This function does not throw.
 */
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * Clamps a numeric value to the inclusive [0, 255] byte interval.
 *
 * @param value - Input value.
 * @returns Clamped value; non-finite input maps to 0.
 * @throws This function does not throw.
 */
const clampByte = (value: number): number =>
  Math.max(0, Math.min(255, Number.isFinite(value) ? value : 0));

/**
 * Clamps a percentage to the inclusive [0, 100] interval.
 *
 * @param value - Input percentage.
 * @returns Clamped percentage; non-finite input maps to 0.
 * @throws This function does not throw.
 */
const clampPercent = (value: number): number =>
  Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

/**
 * Normalizes negative zero to positive zero for stable numeric output.
 *
 * @param value - Numeric value.
 * @returns `0` when `value` is `-0` or `0`, otherwise `value`.
 * @throws This function does not throw.
 */
const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

/**
 * Applies the CIE Lab forward transfer function `f(t)`.
 *
 * @param t - Ratio of a tristimulus value to the reference white.
 * @returns Piecewise cube-root or linear transfer result.
 * @throws This function does not throw.
 */
const labForward = (t: number): number =>
  t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;

/**
 * Applies the inverse CIE Lab transfer function `f⁻¹(t)`.
 *
 * @param t - Transformed component (`fx`, `fy` or `fz`).
 * @returns Linear tristimulus ratio relative to the reference white.
 * @throws This function does not throw.
 */
const labInverse = (t: number): number => {
  const cubed = t * t * t;
  return cubed > LAB_EPSILON ? cubed : (116 * t - 16) / LAB_KAPPA;
};

/**
 * Converts CIE Lab (D50) to XYZ (D50).
 *
 * @param lab - CIE Lab color with D50 white point.
 * @returns XYZ tristimulus values relative to D50.
 * @throws This function does not throw.
 */
const labD50ToXyzD50 = (lab: LabColor): Vec3 => {
  const fy = (lab.l + 16) / 116;
  const fx = fy + lab.a / 500;
  const fz = fy - lab.b / 200;
  return [
    labInverse(fx) * D50_WHITE[0],
    labInverse(fy) * D50_WHITE[1],
    labInverse(fz) * D50_WHITE[2],
  ];
};

/**
 * Converts XYZ (D50) to CIE Lab (D50).
 *
 * @param xyz - XYZ tristimulus values relative to D50.
 * @returns CIE Lab color with D50 white point.
 * @throws This function does not throw.
 */
const xyzD50ToLabD50 = (xyz: Vec3): LabColor => {
  const fx = labForward(xyz[0] / D50_WHITE[0]);
  const fy = labForward(xyz[1] / D50_WHITE[1]);
  const fz = labForward(xyz[2] / D50_WHITE[2]);
  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
};

/**
 * Converts an sRGB encoded channel (0–255) to linear-light sRGB.
 *
 * @param channel - Encoded sRGB channel in 0–255.
 * @returns Linear-light sRGB value in 0–1.
 * @throws This function does not throw.
 */
const srgbChannelToLinear = (channel: number): number => {
  const encoded = clampByte(channel) / 255;
  return encoded <= SRGB_ENCODED_THRESHOLD
    ? encoded / SRGB_SLOPE
    : Math.pow((encoded + SRGB_OFFSET) / SRGB_SCALE, SRGB_GAMMA);
};

/**
 * Converts a linear-light sRGB channel (0–1) to encoded sRGB (0–1).
 *
 * @param linear - Linear-light sRGB value in 0–1.
 * @returns Gamma-encoded sRGB value in 0–1.
 * @throws This function does not throw.
 */
const linearToSrgbChannel = (linear: number): number =>
  linear <= SRGB_LINEAR_THRESHOLD
    ? SRGB_SLOPE * linear
    : SRGB_SCALE * Math.pow(linear, 1 / SRGB_GAMMA) - SRGB_OFFSET;

/**
 * Converts a CIE Lab (D50) color to display sRGB (0–255) via Bradford D50→D65
 * chromatic adaptation and the IEC 61966-2-1 transfer function.
 *
 * @param lab - CIE Lab color with D50 white point.
 * @returns Rounded sRGB channels in 0–255 and an `outOfGamut` flag.
 * @throws {RangeError} When `lab` is not an object or contains non-finite coordinates.
 *
 * @example
 * ```ts
 * labD50ToSrgb({ l: 100, a: 0, b: 0 }); // { r: 255, g: 255, b: 255, outOfGamut: false }
 * labD50ToSrgb({ l: 50, a: 120, b: 100 }).outOfGamut; // true
 * ```
 */
export const labD50ToSrgb = (lab: LabColor): LabToSrgbResult => {
  if (typeof lab !== 'object' || lab === null) {
    throw new RangeError('labD50ToSrgb requires a non-null Lab color object');
  }
  if (!Number.isFinite(lab.l) || !Number.isFinite(lab.a) || !Number.isFinite(lab.b)) {
    throw new RangeError(
      `labD50ToSrgb requires finite Lab coordinates, got (${String(lab.l)}, ${String(lab.a)}, ${String(lab.b)})`,
    );
  }
  const xyzD50 = labD50ToXyzD50(lab);
  const xyzD65 = applyMatrix3(BRADFORD_D50_TO_D65, xyzD50);
  const linear = applyMatrix3(XYZ_D65_TO_LINEAR_SRGB, xyzD65);
  const outOfGamut =
    linear[0] < -GAMUT_EPSILON ||
    linear[0] > 1 + GAMUT_EPSILON ||
    linear[1] < -GAMUT_EPSILON ||
    linear[1] > 1 + GAMUT_EPSILON ||
    linear[2] < -GAMUT_EPSILON ||
    linear[2] > 1 + GAMUT_EPSILON;
  const r = normalizeZero(Math.round(linearToSrgbChannel(clamp01(linear[0])) * 255));
  const g = normalizeZero(Math.round(linearToSrgbChannel(clamp01(linear[1])) * 255));
  const b = normalizeZero(Math.round(linearToSrgbChannel(clamp01(linear[2])) * 255));
  return { r, g, b, outOfGamut };
};

/**
 * Converts sRGB (0–255) to CIE Lab (D50) via linearization, the IEC
 * 61966-2-1 RGB→XYZ(D65) matrix and Bradford D65→D50 chromatic adaptation.
 *
 * @param rgb - sRGB color with channels in 0–255.
 * @returns CIE Lab color with D50 white point.
 * @throws {RangeError} When `rgb` is not an object or contains non-finite coordinates.
 *
 * @example
 * ```ts
 * srgbToLabD50({ r: 255, g: 255, b: 255 }); // { l: ~100, a: ~0, b: ~0 }
 * srgbToLabD50({ r: 0, g: 0, b: 0 }); // { l: 0, a: 0, b: 0 }
 * ```
 */
export const srgbToLabD50 = (rgb: RgbColor): LabColor => {
  if (typeof rgb !== 'object' || rgb === null) {
    throw new RangeError('srgbToLabD50 requires a non-null RGB color object');
  }
  if (!Number.isFinite(rgb.r) || !Number.isFinite(rgb.g) || !Number.isFinite(rgb.b)) {
    throw new RangeError(
      `srgbToLabD50 requires finite RGB coordinates, got (${String(rgb.r)}, ${String(rgb.g)}, ${String(rgb.b)})`,
    );
  }
  const linear: Vec3 = [
    srgbChannelToLinear(rgb.r),
    srgbChannelToLinear(rgb.g),
    srgbChannelToLinear(rgb.b),
  ];
  const xyzD65 = applyMatrix3(LINEAR_SRGB_TO_XYZ_D65, linear);
  const xyzD50 = applyMatrix3(BRADFORD_D65_TO_D50, xyzD65);
  return xyzD50ToLabD50(xyzD50);
};

/**
 * Computes the hue angle in degrees from the positive a* axis.
 *
 * @param b - b* component.
 * @param a - a* component.
 * @returns Hue angle in [0, 360), or 0 when both components are zero.
 * @throws This function does not throw.
 */
const hueAngleDegrees = (b: number, a: number): number => {
  if (a === 0 && b === 0) return 0;
  const degrees = Math.atan2(b, a) * DEG_PER_RAD;
  return degrees < 0 ? degrees + 360 : degrees;
};

/**
 * Overflow-safe equivalent of `sqrt(c^7 / (c^7 + 25^7))`.
 * Uses `1 / sqrt(1 + (25 / c)^7)` so arbitrarily large chroma values converge to `1`
 * instead of overflowing to `Infinity / Infinity = NaN`.
 */
const computeChromaFactor = (c: number): number => {
  if (c <= 0) return 0;
  const ratio = 25 / c;
  return 1 / Math.sqrt(1 + ratio ** 7);
};

/**
 * Computes the CIEDE2000 color difference between two CIE Lab colors using
 * the Sharma, Wu & Dalal (2005) formulation with kL = kC = kH = 1.
 *
 * @param a - First Lab color.
 * @param b - Second Lab color.
 * @returns CIEDE2000 ΔE value (0 for identical colors, symmetric for both argument orders).
 * @throws {RangeError} When either input is not an object or contains non-finite coordinates.
 *
 * @example
 * ```ts
 * // Sharma et al. (2005) Table 1, pair 1
 * deltaE2000(
 *   { l: 50, a: 2.6772, b: -79.7751 },
 *   { l: 50, a: 0, b: -82.7485 },
 * ); // ≈ 2.0425
 * ```
 */
export const deltaE2000 = (a: LabColor, b: LabColor): number => {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    throw new RangeError('deltaE2000 requires non-null Lab color objects');
  }
  if (
    !Number.isFinite(a.l) || !Number.isFinite(a.a) || !Number.isFinite(a.b) ||
    !Number.isFinite(b.l) || !Number.isFinite(b.a) || !Number.isFinite(b.b)
  ) {
    throw new RangeError(
      `deltaE2000 requires finite Lab coordinates, got (${String(a.l)}, ${String(a.a)}, ${String(a.b)}) vs (${String(b.l)}, ${String(b.a)}, ${String(b.b)})`,
    );
  }
  const c1 = Math.hypot(a.a, a.b);
  const c2 = Math.hypot(b.a, b.b);
  const cBar = (c1 + c2) / 2;
  const g = 0.5 * (1 - computeChromaFactor(cBar));

  const a1Prime = (1 + g) * a.a;
  const a2Prime = (1 + g) * b.a;
  const c1Prime = Math.hypot(a1Prime, a.b);
  const c2Prime = Math.hypot(a2Prime, b.b);
  const h1Prime = hueAngleDegrees(a.b, a1Prime);
  const h2Prime = hueAngleDegrees(b.b, a2Prime);

  const deltaLPrime = b.l - a.l;
  const deltaCPrime = c2Prime - c1Prime;
  let deltaHPrimeDegrees: number;
  if (c1Prime * c2Prime === 0) {
    deltaHPrimeDegrees = 0;
  } else {
    const hueDelta = h2Prime - h1Prime;
    if (Math.abs(hueDelta) <= 180) {
      deltaHPrimeDegrees = hueDelta;
    } else if (hueDelta > 180) {
      deltaHPrimeDegrees = hueDelta - 360;
    } else {
      deltaHPrimeDegrees = hueDelta + 360;
    }
  }
  const deltaHPrime =
    deltaHPrimeDegrees === 0
      ? 0
      : 2 * Math.sqrt(c1Prime) * Math.sqrt(c2Prime) * Math.sin((deltaHPrimeDegrees * RAD_PER_DEG) / 2);

  const lBarPrime = (a.l + b.l) / 2;
  const cBarPrime = (c1Prime + c2Prime) / 2;
  let hBarPrime: number;
  if (c1Prime === 0 || c2Prime === 0) {
    hBarPrime = h1Prime + h2Prime;
  } else if (Math.abs(h1Prime - h2Prime) <= 180) {
    hBarPrime = (h1Prime + h2Prime) / 2;
  } else if (h1Prime + h2Prime < 360) {
    hBarPrime = (h1Prime + h2Prime + 360) / 2;
  } else {
    hBarPrime = (h1Prime + h2Prime - 360) / 2;
  }

  const t =
    1 -
    0.17 * Math.cos((hBarPrime - 30) * RAD_PER_DEG) +
    0.24 * Math.cos(2 * hBarPrime * RAD_PER_DEG) +
    0.32 * Math.cos((3 * hBarPrime + 6) * RAD_PER_DEG) -
    0.2 * Math.cos((4 * hBarPrime - 63) * RAD_PER_DEG);

  const deltaTheta = 30 * Math.exp(-(((hBarPrime - 275) / 25) ** 2));
  const rC = 2 * computeChromaFactor(cBarPrime);
  const lBarMinus50 = lBarPrime - 50;
  const absL = Math.abs(lBarMinus50);
  const sL =
    absL === 0
      ? 1
      : 1 + 0.015 * absL * (absL / Math.hypot(absL, Math.sqrt(20)));
  const sC = 1 + 0.045 * cBarPrime;
  const sH = 1 + 0.015 * cBarPrime * t;
  const rT = -Math.sin(2 * deltaTheta * RAD_PER_DEG) * rC;

  const termL = deltaLPrime / sL;
  const termC = deltaCPrime / sC;
  const termH = deltaHPrime / sH;
  const result = Math.sqrt(termL * termL + termC * termC + termH * termH + rT * termC * termH);
  if (!Number.isFinite(result)) {
    throw new RangeError(
      `deltaE2000 overflowed to a non-finite result for extreme Lab coordinates (${a.l}, ${a.a}, ${a.b}) vs (${b.l}, ${b.a}, ${b.b})`,
    );
  }
  return result;
};

/**
 * Applies a tint percentage to an RGB color by linear interpolation against
 * paper white `(255, 255, 255)` (SC-D3; opaque halftone, never alpha).
 *
 * @param rgb - Base RGB color in 0–255.
 * @param tintPct - Tint percentage 0–100 (clamped to the valid domain).
 * @returns Tinted RGB color with rounded channels in 0–255.
 * @throws {RangeError} When `rgb` is not a non-null object.
 *
 * Non-finite (`NaN`/`±Infinity`) channels and `tintPct` are clamped to `0`
 * per the `clampTintPercent` SSOT contract (intentionally distinct from the
 * `RangeError` policy of `labD50ToSrgb`/`srgbToLabD50`/`deltaE2000`).
 *
 * @example
 * ```ts
 * applyTintToRgb({ r: 0, g: 0, b: 0 }, 50); // { r: 128, g: 128, b: 128 }
 * applyTintToRgb({ r: 0, g: 0, b: 0 }, 0); // { r: 255, g: 255, b: 255 }
 * ```
 */
export const applyTintToRgb = (rgb: RgbColor, tintPct: number): RgbColor => {
  if (typeof rgb !== 'object' || rgb === null) {
    throw new RangeError('applyTintToRgb requires a non-null RGB color object');
  }
  const factor = clampPercent(tintPct) / 100;
  const tintChannel = (channel: number): number =>
    normalizeZero(Math.round(255 - (255 - clampByte(channel)) * factor));
  return {
    r: tintChannel(rgb.r),
    g: tintChannel(rgb.g),
    b: tintChannel(rgb.b),
  };
};

/**
 * Composes multiple inks on screen using the subtractive reflectance model:
 * `R_total(c) = ∏ R_i(c)`, `R_i(c) = 1 - (1 - c_i/255) · (t_i/100)`.
 *
 * With white as 1.0 reflectance and 0 as full absorption, Cyan (0,255,255)
 * at 100% plus Yellow (255,255,0) at 100% yields Green (0,255,0).
 *
 * @param inks - Representative ink RGB colors with tint percentages.
 * @returns Composed RGB color with rounded channels in 0–255.
 * @throws {RangeError} When `inks` is not an array or an element lacks a non-null `rgb` object.
 *
 * Non-finite (`NaN`/`±Infinity`) channels and `tintPct` are clamped to `0`
 * per the `clampTintPercent` SSOT contract (intentionally distinct from the
 * `RangeError` policy of `labD50ToSrgb`/`srgbToLabD50`/`deltaE2000`).
 *
 * @example
 * ```ts
 * blendSubtractiveInksToRgb([
 *   { rgb: { r: 0, g: 255, b: 255 }, tintPct: 100 },
 *   { rgb: { r: 255, g: 255, b: 0 }, tintPct: 100 },
 * ]); // { r: 0, g: 255, b: 0 }
 * ```
 */
export const blendSubtractiveInksToRgb = (inks: ReadonlyArray<TintedInk>): RgbColor => {
  if (!Array.isArray(inks)) {
    throw new RangeError('blendSubtractiveInksToRgb requires an array of tinted inks');
  }
  let redReflectance = 1;
  let greenReflectance = 1;
  let blueReflectance = 1;

  for (const ink of inks) {
    if (typeof ink !== 'object' || ink === null || typeof ink.rgb !== 'object' || ink.rgb === null) {
      throw new RangeError('blendSubtractiveInksToRgb requires each ink to have a non-null rgb object');
    }
    const tint = clampPercent(ink.tintPct) / 100;
    redReflectance *= 1 - (1 - clampByte(ink.rgb.r) / 255) * tint;
    greenReflectance *= 1 - (1 - clampByte(ink.rgb.g) / 255) * tint;
    blueReflectance *= 1 - (1 - clampByte(ink.rgb.b) / 255) * tint;
  }

  return {
    r: normalizeZero(Math.round(clampByte(redReflectance * 255))),
    g: normalizeZero(Math.round(clampByte(greenReflectance * 255))),
    b: normalizeZero(Math.round(clampByte(blueReflectance * 255))),
  };
};
