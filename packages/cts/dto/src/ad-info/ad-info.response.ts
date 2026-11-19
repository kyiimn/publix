/**
 * Response types for the ad-info domain.
 * @module ad-info/ad-info.response
 */

/** Single ad info item. */
export type AdInfoResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  name: string;
  description: string | null;
  height: number;
  width: number;
  isUse: boolean;
  sort: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type AdInfoListResponse = {
  items: AdInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};