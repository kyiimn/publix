/**
 * Response types for the ad-region domain.
 * @module ad-region/ad-region.response
 */

/** Single ad-region item. */
export type AdRegionResponse = {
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
export type AdRegionListResponse = {
  items: AdRegionResponse[];
  total: number;
  page?: number;
  limit?: number;
};