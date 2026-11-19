import { describe, it, expect } from 'vitest';
import { formatMcpLimit } from './columns';

describe('formatMcpLimit', () => {
  it('renders disabled sentinel', (): void => {
    expect(formatMcpLimit(-1)).toBe('사용불가');
  });

  it('renders unlimited sentinel', (): void => {
    expect(formatMcpLimit(0)).toBe('무제한');
  });

  it('renders a positive limit as-is', (): void => {
    expect(formatMcpLimit(7)).toBe('7');
  });
});
