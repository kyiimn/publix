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
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  adRegionUid: string;
  page: number;
  baseCode: number;
  height: number;
  width: number;
  resolution: number;
  extension: string;
  fileSize: number;
  colorType: "CMYK" | "GRAY" | "RGB";
  title: string;
  description: string | null;
  isFixed: boolean;
  isLock: boolean;
  lockUserUid: string | null;
  orgId: string | null;
  version: number;
  editionName: string;
  sectionName: string;
  adRegionName: string;
  createdUserName: string | null;
  updatedUserName: string | null;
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
