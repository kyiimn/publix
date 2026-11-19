/**
 * Response types for the section domain.
 * @module section/section.response
 */

/** Single section item. */
export type SectionResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  code: string;
  name: string;
  sort: number;
  isUse: boolean;
};

/** List wrapper for GET / */
export type SectionListResponse = {
  items: SectionResponse[];
  total: number;
  page?: number;
  limit?: number;
};