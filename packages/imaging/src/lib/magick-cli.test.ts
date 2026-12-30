import { describe, expect, it } from 'vitest';
import { assertSafeCliPath } from './magick-cli.js';

describe('assertSafeCliPath (P30-T26)', () => {
  it('rejects empty, whitespace-only, and non-string paths', () => {
    expect(() => assertSafeCliPath('')).toThrow();
    expect(() => assertSafeCliPath('   ')).toThrow();
    expect(() => assertSafeCliPath(null as unknown as string)).toThrow();
    expect(() => assertSafeCliPath(undefined as unknown as string)).toThrow();
  });

  it('accepts normal absolute file paths', () => {
    expect(() => assertSafeCliPath('/tmp/sample.icc')).not.toThrow();
  });

  it('rejects C0 and DEL control characters (P31-T36)', () => {
    for (const bad of ['/tmp/a\tb.icc', '/tmp/a\x1bb.icc', '/tmp/a\x7fb.icc', '/tmp/a\x0bb.icc']) {
      expect(() => assertSafeCliPath(bad)).toThrow(/containing control characters/);
    }
  });
});
