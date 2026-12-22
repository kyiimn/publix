import { describe, expect, it } from 'vitest';
import { formatBytesAsGb, gbToBytes } from './storage-gb';

describe('storage GB conversion', () => {
  it('converts integer and fractional GB to exact bytes', (): void => {
    expect(gbToBytes('0')).toBe(0n);
    expect(gbToBytes('10')).toBe(10_000_000_000n);
    expect(gbToBytes('1.5')).toBe(1_500_000_000n);
    expect(gbToBytes('9007199.254740993')).toBe(9007199254740993n);
  });

  it('formats bytes as exact GB text', (): void => {
    expect(formatBytesAsGb(0n)).toBe('0');
    expect(formatBytesAsGb(10_000_000_000n)).toBe('10');
    expect(formatBytesAsGb(1_500_000_000n)).toBe('1.5');
    expect(formatBytesAsGb(9007199254740993n)).toBe('9007199.254740993');
  });
});
