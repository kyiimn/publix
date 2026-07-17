/**
 * Response types for the article domain.
 * @module article/article.response
 */

/** Single article item. */
export type ArticleResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  deptUid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string | null;
  page: number;
  title: string;
  content: string;
  byline: string | null;
  isFixed: boolean;
  isLock: boolean;
  orgId: string | null;
  version: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type ArticleListResponse = {
  items: ArticleResponse[];
  total: number;
  page?: number;
  limit?: number;
};