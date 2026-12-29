/**
 * CMYK ↔ RGB color conversion utilities.
 *
 * CMYK values in this project use the range **0–255** (not 0–100%).
 * RGB values are always 0–255 as is standard for CSS hex colors.
 *
 * 화면 CSS 미리보기 전용 공식이며 인쇄 출력 색변환에는 사용하지 않는다.
 * 수식은 `packages/layout-element/src/engine/color-conversion.ts`와 동일한
 * 표준 화면 미리보기 계약을 따른다.
 *
 * @module lib/cmyk-to-rgb
 */

/**
 * Convert CMYK (0–255 range) to RGB (0–255 range).
 *
 * The formula first normalizes each CMYK component to 0–1,
 * applies the standard CMYK-to-RGB conversion, then scales
 * back to 0–255.
 *
 * @param c - Cyan component (0–255)
 * @param m - Magenta component (0–255)
 * @param y - Yellow component (0–255)
 * @param k - Black (Key) component (0–255)
 * @returns An `[r, g, b]` tuple where each value is 0–255
 *
 * @example
 * ```ts
 * const [r, g, b] = cmykToRgb(0, 0, 0, 0)   // → [255, 255, 255] (white)
 * const [r, g, b] = cmykToRgb(0, 0, 0, 255)  // → [0, 0, 0]       (black)
 * const [r, g, b] = cmykToRgb(255, 0, 0, 0)   // → [0, 255, 255]   (cyan)
 * ```
 */
const clampChannel = (value: number): number =>
  Number.isFinite(value) ? Math.min(255, Math.max(0, value)) : 0;

export function cmykToRgb(
  c: number,
  m: number,
  y: number,
  k: number,
): [number, number, number] {
  const cn = clampChannel(c) / 255;
  const mn = clampChannel(m) / 255;
  const yn = clampChannel(y) / 255;
  const kn = clampChannel(k) / 255;

  const r = Math.round(255 * (1 - cn) * (1 - kn));
  const g = Math.round(255 * (1 - mn) * (1 - kn));
  const b = Math.round(255 * (1 - yn) * (1 - kn));

  return [r, g, b];
}

/**
 * Convert RGB (0–255 range) to CMYK (0–255 range).
 *
 * The formula converts from RGB to CMYK in the 0–1 range,
 * then scales each component to 0–255.
 *
 * @param r - Red component (0–255)
 * @param g - Green component (0–255)
 * @param b - Blue component (0–255)
 * @returns A `{ c, m, y, k }` object where each value is 0–255
 *
 * @example
 * ```ts
 * const { c, m, y, k } = rgbToCmyk(255, 255, 255) // → { c: 0, m: 0, y: 0, k: 0 }
 * const { c, m, y, k } = rgbToCmyk(0, 0, 0)       // → { c: 0, m: 0, y: 0, k: 255 }
 * const { c, m, y, k } = rgbToCmyk(0, 255, 255)   // → { c: 255, m: 0, y: 0, k: 0 }
 * ```
 */
export function rgbToCmyk(
  r: number,
  g: number,
  b: number,
): { c: number; m: number; y: number; k: number } {
  const rn = clampChannel(r) / 255;
  const gn = clampChannel(g) / 255;
  const bn = clampChannel(b) / 255;

  const kn = 1 - Math.max(rn, gn, bn);

  if (kn >= 1) {
    return { c: 0, m: 0, y: 0, k: 255 };
  }

  const cn = (1 - rn - kn) / (1 - kn);
  const mn = (1 - gn - kn) / (1 - kn);
  const yn = (1 - bn - kn) / (1 - kn);

  return {
    c: Math.round(cn * 255),
    m: Math.round(mn * 255),
    y: Math.round(yn * 255),
    k: Math.round(kn * 255),
  };
}

/**
 * Convert CMYK (0–255 range) to a CSS hex color string.
 *
 * @param c - Cyan component (0–255)
 * @param m - Magenta component (0–255)
 * @param y - Yellow component (0–255)
 * @param k - Black (Key) component (0–255)
 * @returns A hex color string like `#00ffff`
 *
 * @example
 * ```ts
 * cmykToHex(0, 0, 0, 0)    // → '#ffffff'
 * cmykToHex(0, 0, 0, 255)  // → '#000000'
 * cmykToHex(255, 0, 0, 0)  // → '#00ffff'
 * ```
 */
export function cmykToHex(
  c: number,
  m: number,
  y: number,
  k: number,
): string {
  const [r, g, b] = cmykToRgb(c, m, y, k);
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Parse a CSS hex color string to RGB (0–255 range).
 *
 * @param hex - A hex color string like `#rrggbb` or `#rgb`
 * @returns An `[r, g, b]` tuple, or `null` if parsing fails
 *
 * @example
 * ```ts
 * hexToRgb('#00ffff') // → [0, 255, 255]
 * hexToRgb('#fff')    // → [255, 255, 255]
 * hexToRgb('invalid') // → null
 * ```
 */
export function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;

  const digits = match[1]!;
  const expanded =
    digits.length === 3
      ? digits
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : digits;

  const n = parseInt(expanded, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}