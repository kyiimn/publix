/**
 * App-local utility re-exports for layout-ui.
 *
 * `cn` now lives in `@publix/ui` — it is re-exported here so existing
 * `@/lib/utils` imports keep working. The date/size formatting helpers
 * below are layout-ui specific and stay local.
 *
 * @module lib/utils
 */
import { cn } from '@publix/ui';

export { cn };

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
 * Convert pixels to millimeters, rounded to one decimal place.
 *
 * @param px - Pixel value to convert
 * @param dpi - Dots-per-inch of the target device/render context
 * @returns Millimeters (1 decimal), or 0 when dpi is not positive
 *
 * @example
 * ```ts
 * pxToMm(96, 96); // → 25.4 (96 px at 96 dpi = 1 inch = 25.4 mm)
 * pxToMm(10, 0);  // → 0
 * ```
 */
export const pxToMm = (px: number, dpi: number): number => {
  if (dpi <= 0) return 0;
  return Math.round((px / dpi) * 25.4 * 10) / 10;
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
