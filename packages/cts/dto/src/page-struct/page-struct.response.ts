import type { PageStructData } from "./page-struct.schema.js";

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
  data: PageStructData;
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