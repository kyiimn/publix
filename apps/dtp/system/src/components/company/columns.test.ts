import { describe, expect, it } from 'vitest';
import { formatCountLimit, formatMcpLimit, formatStorageBytes } from './columns';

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

  it('formats bigint storage bytes without losing precision', (): void => {
    expect(formatStorageBytes(9007199254740993n)).toBe('9,007,199,254,740,993 bytes');
    expect(formatStorageBytes(null)).toBe('—');
    expect(formatStorageBytes(undefined)).toBe('—');
  });
});
