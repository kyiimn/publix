/**
 * Response types for the media domain.
 * @module media/media.response
 */

import type { AIType } from "./media-ai.schema.js";

/** Single media item. */
export type MediaResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  mediaId: number;
  name: string;
  pressNum: number;
  serverJobTime: string | null; // HH:MM
  publishDays: number[]; // 0=일, 1=월, ..., 6=토
  isUse: boolean;
  aiType: AIType | null; // null = MediaAIInfo 미설정
};

/** List wrapper for GET / */
export type MediaListResponse = {
  items: MediaResponse[];
  total: number;
  page?: number;
  limit?: number;
};