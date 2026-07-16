/**
 * Response types for the page-header domain.
 * @module page-header/page-header.response
 */

/** Single page header item. */
export type PageHeaderResponse = {
  uid: string;
  version: number;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  name: string;
  description: string | null;
  height: number;
  pageStructUid: string | null;
  pageStructName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type PageHeaderListResponse = {
  items: PageHeaderResponse[];
  total: number;
  page?: number;
  limit?: number;
};