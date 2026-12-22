import { describe, expect, it } from 'vitest';
import { formatCountLimit, formatMcpLimit, formatStorageLimit } from './columns';

describe('company column formatters', () => {
  it('renders MCP limit sentinels', (): void => {
    expect(formatMcpLimit(-1)).toBe('사용불가');
    expect(formatMcpLimit(0)).toBe('무제한');
    expect(formatMcpLimit(7)).toBe('7');
  });

  it('renders title and user count limits with 0 as unlimited', (): void => {
    expect(formatCountLimit(0)).toBe('무제한');
    expect(formatCountLimit(10)).toBe('10');
  });

  it('formats bigint storage limits as GB without losing precision', (): void => {
    expect(formatStorageLimit(0n)).toBe('무제한');
    expect(formatStorageLimit(10_000_000_000n)).toBe('10GB');
    expect(formatStorageLimit(1_500_000_000n)).toBe('1.5GB');
    expect(formatStorageLimit(9007199254740993n)).toBe('9007199.254740993GB');
    expect(formatStorageLimit(null)).toBe('—');
    expect(formatStorageLimit(undefined)).toBe('—');
  });
});
