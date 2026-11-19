/**
 * cts/layout specific formatting helpers.
 *
 * Cross-app `cn` lives in `@publix/ui` and must be imported from there directly.
 *
 * @module lib/utils
 */

/**
 * Format an ISO date string into "YYYY-MM-DD HH:mm" for display.
 *
 * @param iso - ISO 8601 date string (e.g. "2026-10-05T09:30:00+09:00")
 * @returns Formatted string, or "-" when the input is not a valid date
 *
 * @example
 * ```ts
 * formatDateTime('2026-10-05T09:30:00'); // → "2026-10-05 09:30"
 * formatDateTime('invalid');              // → "-"
 * ```
 */
export const formatDateTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Format a YYYYMMDD string into YYYY-MM-DD for display.
 *
 * @param pubDate - 8-digit date string (e.g. "20260727")
 * @returns Formatted date string (e.g. "2026-07-27"), or the original string if the format is unexpected
 *
 * @example
 * formatPubDate("20260727") // "2026-07-27"
 * formatPubDate("abc")      // "abc"
 */
export const formatPubDate = (pubDate: string): string => {
  if (pubDate.length !== 8 || !/^\d{8}$/.test(pubDate)) return pubDate;
  return `${pubDate.slice(0, 4)}-${pubDate.slice(4, 6)}-${pubDate.slice(6, 8)}`;
};
