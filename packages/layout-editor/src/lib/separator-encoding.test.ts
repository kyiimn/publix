import { describe, expect, it } from 'vitest';
import { TOC_SEPARATOR_PRESETS } from 'layout-element';
import { decodeSep, decodeTocSeparator, encodeSep, encodeTocSeparator } from './separator-encoding';

describe('separator-encoding', () => {
  it('keeps legacy encodeSep/decodeSep behavior (\\t <-> NORMAL_TAB_CHAR)', () => {
    expect(encodeSep('a\tb')).toBe('a\\tb');
    expect(decodeSep('a\\tb')).toBe('a\uE000b');
  });

  it('round-trips each TOC separator preset character', () => {
    for (const preset of TOC_SEPARATOR_PRESETS) {
      expect(decodeTocSeparator(encodeTocSeparator(preset.char))).toBe(preset.char);
      expect(encodeTocSeparator(decodeTocSeparator(preset.inDesignCode))).toBe(preset.inDesignCode);
    }
  });

  it('decodes ^t / ^y / ^m / ^n / ^s codes and leaves unknown codes literal', () => {
    expect(decodeTocSeparator('A^tB')).toBe('A\uE000B');
    expect(decodeTocSeparator('A^yB')).toBe('A\tB');
    expect(decodeTocSeparator('A^mB')).toBe('A\u2003B');
    expect(decodeTocSeparator('A^nB')).toBe('A\u2002B');
    expect(decodeTocSeparator('A^sB')).toBe('A\u00A0B');
    expect(decodeTocSeparator('^x')).toBe('^x');
  });

  it('encodes separator characters to their InDesign codes', () => {
    expect(encodeTocSeparator('A\uE000B')).toBe('A^tB');
    expect(encodeTocSeparator('A\tB')).toBe('A^yB');
    expect(encodeTocSeparator('A\u2003B')).toBe('A^mB');
    expect(encodeTocSeparator('A\u2002B')).toBe('A^nB');
    expect(encodeTocSeparator('A\u00A0B')).toBe('A^sB');
  });
});
