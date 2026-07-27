import { HttpError } from "./http-error";

/**
 * Convert a `YYYYMMDD` string (Publish.pubDate, `Char(8)`) into a `Date`
 * at UTC midnight, for use as the date segment of a storage path.
 *
 * @param pubDate - 8-digit date string, e.g. `"20260727"`
 * @returns `Date` for that calendar day (UTC midnight)
 * @throws HttpError 500 if the string is not a valid `YYYYMMDD` date
 *
 * @example
 * parsePubDateToDate("20260727") // → Date(2026-06-27T00:00:00.000Z)
 */
export const parsePubDateToDate = (pubDate: string): Date => {
  const year = Number(pubDate.slice(0, 4));
  const month = Number(pubDate.slice(4, 6));
  const day = Number(pubDate.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(500, `Invalid pubDate: ${pubDate}`, "INVALID_PUB_DATE");
  }
  return date;
};