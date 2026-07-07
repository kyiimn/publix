/**
 * Response types for the holiday domain.
 * @module holiday/holiday.response
 */

/** Single holiday item. */
export type HolidayResponse = {
  uid: string;
  mediaUid: string | null;
  companyUid: string | null;
  companyName: string | null;
  mediaName: string | null;
  name: string;
  year: number;
  month: number;
  day: number;
};

/** List wrapper for GET / */
export type HolidayListResponse = {
  items: HolidayResponse[];
  total: number;
  page?: number;
  limit?: number;
};