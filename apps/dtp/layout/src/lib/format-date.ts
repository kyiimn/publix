/**
 * Formats an ISO timestamp as a Korean short date.
 *
 * @param iso - ISO-8601 timestamp string.
 * @returns Localized date string.
 * @throws This function does not throw; invalid dates render 'Invalid Date'.
 *
 * @example
 * ```ts
 * formatDate('2026-12-20T00:00:00.000Z');
 * ```
 */
export const formatDate = (iso: string): string => new Date(iso).toLocaleDateString('ko-KR');

/**
 * Formats an ISO timestamp as `YYYY-MM-DD HH:mm`.
 *
 * @param iso - ISO-8601 timestamp string.
 * @returns Formatted timestamp, or `-` for an invalid date.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatDateTime('2026-12-20T09:30:00.000Z');
 * ```
 */
export const formatDateTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
