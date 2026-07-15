/**
 * Response types for the page-struct domain.
 * @module page-struct/page-struct.response
 */

/** Single page structure item. */
export type PageStructResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  name: string;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
  height: number;
  width: number;
  columns: number[];
  gap: number;
  sort: number;
  isUse: boolean;
};

/** List wrapper for GET / */
export type PageStructListResponse = {
  items: PageStructResponse[];
  total: number;
  page?: number;
  limit?: number;
};