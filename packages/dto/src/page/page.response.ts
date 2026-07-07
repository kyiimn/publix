/**
 * Response types for the page domain.
 * @module page/page.response
 */

/** Single page item. */
export type PageResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  name: string;
  sort: number;
  isUse: boolean;
};

/** List wrapper for GET / */
export type PageListResponse = {
  items: PageResponse[];
  total: number;
  page?: number;
  limit?: number;
};