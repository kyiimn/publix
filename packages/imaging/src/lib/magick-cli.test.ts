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
});
