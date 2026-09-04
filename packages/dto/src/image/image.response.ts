/**
 * Response types for the image domain.
 * @module image/image.response
 */

/** Single image item. */
export type ImageResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string | null;
  regionName: string | null;
  page: number;
  baseCode: number;
  height: number;
  width: number;
  resolution: number;
  extension: string;
  fileSize: number;
  colorType: "CMYK" | "GRAY" | "RGB";
  imageType: "CUT" | "IMAGE" | "GRAPHIC";
  title: string;
  description: string | null;
  isFixed: boolean;
  skipPathExtraction: boolean;
  isLock: boolean;
  lockUserUid: string | null;
  orgId: string | null;
  version: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
  editionName: string;
  sectionName: string;
  createdUserName: string | null;
  updatedUserName: string | null;
};

/** List wrapper for GET / */
export type ImageListResponse = {
  items: ImageResponse[];
  total: number;
  page?: number;
  limit?: number;
};