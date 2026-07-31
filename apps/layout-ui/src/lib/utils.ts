import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));

export const formatDateTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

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