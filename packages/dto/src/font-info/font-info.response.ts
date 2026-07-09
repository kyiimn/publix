/**
 * Response types for the font info domain.
 * @module font-info/font-info.response
 */

/** Single font info item. */
export type FontInfoResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  extension: string;
  sort: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type FontInfoListResponse = {
  items: FontInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};