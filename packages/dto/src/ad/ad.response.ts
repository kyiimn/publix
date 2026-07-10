import type { AdPosition } from "./ad.schema.js";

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
  position: AdPosition;
  isUse: boolean;
  sort: number;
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