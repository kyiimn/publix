/**
 * Response types for the company domain.
 * These are pure output shapes — no Zod schema needed (server-side only).
 * Role fields are flattened at top level (no nested `role` object).
 * @module company/company.response
 */

/** Single company item returned in GET /:uid and POST / */
export type CompanyResponse = {
  uid: string;
  name: string;
  isUse: boolean;
  userLimit: number;
  mediaLimit: number;
  pageLimit: number;
  retentionDays: number;
  storageLimit: number;
  mcpLimit: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type CompanyListResponse = {
  items: CompanyResponse[];
  total: number;
  page?: number;
  limit?: number;
};