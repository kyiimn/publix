/**
 * Response types for the ad domain.
 * @module ad/ad.response
 */

/** Single ad item. */
export type AdResponse = {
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
  isLock: boolean;
  lockUserUid: string | null;
  version: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type AdListResponse = {
  items: AdResponse[];
  total: number;
  page?: number;
  limit?: number;
};