/**
 * Response types for the company domain.
 * These are pure output shapes — no Zod schema needed (server-side only).
 * @module company/company.response
 */

/** Company role limits included in every company response. */
export type CompanyRoleResponse = {
  userLimit: number;
  mediaLimit: number;
  pageLimit: number;
  isUse: boolean;
};

/** Single company item returned in GET /:uid and POST / */
export type CompanyResponse = {
  uid: string;
  name: string;
  isUse: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
  role: CompanyRoleResponse;
};

/** List wrapper for GET / */
export type CompanyListResponse = {
  items: CompanyResponse[];
  total: number;
  page: number;
  limit: number;
};