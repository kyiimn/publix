import type { TextStylePresetData, TextStyleType } from "./text-style-preset.schema.js";

/**
 * Response types for the text-style-preset domain.
 * @module text-style-preset/text-style-preset.response
 */

/** Single text style preset item. */
export type TextStylePresetResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  styleType: TextStyleType;
  name: string;
  data: TextStylePresetData;
  isUse: boolean;
  sort: number;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type TextStylePresetListResponse = {
  items: TextStylePresetResponse[];
  total: number;
  page?: number;
  limit?: number;
};