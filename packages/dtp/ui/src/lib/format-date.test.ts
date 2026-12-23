import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from './format-date';

describe('formatDate', () => {
  it('formats an ISO timestamp as a non-empty localized string', (): void => {
    const result = formatDate('2026-12-20T00:00:00.000Z');
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(0);
  });

  it('renders "Invalid Date" for an invalid timestamp', (): void => {
    expect(formatDate('not-a-date')).toBe('Invalid Date');
  });
});

describe('formatDateTime', () => {
  it('renders "-" for an invalid timestamp', (): void => {
    expect(formatDateTime('')).toBe('-');
  });

  it('formats a valid timestamp as YYYY-MM-DD HH:mm', (): void => {
    expect(formatDateTime('2026-12-20T09:30:00.000Z')).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
  });
});
