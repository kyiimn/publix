/**
 * Response types for the color info domain.
 * @module color-info/color-info.response
 */

/** Single color info item. */
export type ColorInfoResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  description: string | null;
  cyan: number;
  magenta: number;
  yellow: number;
  black: number;
  sort: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type ColorInfoListResponse = {
  items: ColorInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};