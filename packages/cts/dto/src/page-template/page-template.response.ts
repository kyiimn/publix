/**
 * Response types for the page-template domain.
 * @module page-template/page-template.response
 */

/** Single page template item. */
export type PageTemplateResponse = {
  uid: string;
  version: number;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  pageHeaderUid: string;
  pageHeaderName: string;
  pageHeaderPageStructUid: string | null;
  pageHeaderPageStructName: string | null;
  title: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type PageTemplateListResponse = {
  items: PageTemplateResponse[];
  total: number;
  page?: number;
  limit?: number;
};