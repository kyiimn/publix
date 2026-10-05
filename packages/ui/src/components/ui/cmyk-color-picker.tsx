'use client';

import * as React from 'react';
import { HexColorPicker } from 'react-colorful';
import { cmykToHex, hexToRgb, rgbToCmyk } from '../../lib/cmyk-to-rgb';

/**
 * Props for the {@link CmykColorPicker} component.
 */
interface CmykColorPickerProps {
  /** Cyan value (0–255) */
  cyan: number;
  /** Magenta value (0–255) */
  magenta: number;
  /** Yellow value (0–255) */
  yellow: number;
  /** Black (Key) value (0–255) */
  black: number;
  /**
   * Called when the user picks a new color via the color picker.
   * @param cmyk - The new CMYK values, each 0–255
   */
  onChange: (cmyk: { cyan: number; magenta: number; yellow: number; black: number }) => void;
}

/**
 * Inline hex color picker that reads/writes CMYK values (0–255).
 *
 * Renders the `react-colorful` picker directly (no popover).
 * Internally converts CMYK → RGB → Hex for display,
 * then converts the picked Hex back to CMYK on change.
 *
 * @example
 * ```tsx
 * <CmykColorPicker
 *   cyan={form.cyan}
 *   magenta={form.magenta}
 *   yellow={form.yellow}
 *   black={form.black}
 *   onChange={({ cyan, magenta, yellow, black }) =>
 *     setForm((prev) => ({ ...prev, cyan, magenta, yellow, black }))
 *   }
 * />
 * ```
 */
export function CmykColorPicker({
  cyan,
  magenta,
  yellow,
  black,
  onChange,
}: CmykColorPickerProps): React.ReactElement {
  const hexColor = cmykToHex(cyan, magenta, yellow, black);

  /**
   * Handles hex color selection from the picker.
   * Converts the picked hex to CMYK (0–255) and fires onChange.
   * @param hex - Hex color string from react-colorful
   */
  const handleHexChange = React.useCallback(
    (hex: string) => {
      const rgb = hexToRgb(hex);
      if (!rgb) return;
      const { c, m, y, k } = rgbToCmyk(rgb[0], rgb[1], rgb[2]);
      onChange({ cyan: c, magenta: m, yellow: y, black: k });
    },
    [onChange],
  );

  return <HexColorPicker color={hexColor} onChange={handleHexChange} />;
}