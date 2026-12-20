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
