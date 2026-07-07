/**
 * Response types for the edition domain.
 * @module edition/edition.response
 */

/** Single edition item. */
export type EditionResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  id: number;
  name: string;
  sort: number;
  isUse: boolean;
};

/** List wrapper for GET / */
export type EditionListResponse = {
  items: EditionResponse[];
  total: number;
  page?: number;
  limit?: number;
};