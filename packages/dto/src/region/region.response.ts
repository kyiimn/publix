/**
 * Response types for the region domain.
 * @module region/region.response
 */

/** Single region item. */
export type RegionResponse = {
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
export type RegionListResponse = {
  items: RegionResponse[];
  total: number;
  page?: number;
  limit?: number;
};