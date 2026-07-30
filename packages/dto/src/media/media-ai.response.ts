/**
 * Response types for the media AI domain.
 * @module media/media-ai.response
 */

import type { AIType } from "./media-ai.schema.js";

/** Single media AI info item (1:1 with MediaInfo). */
export type MediaAiResponse = {
  uid: string;
  mediaUid: string;
  type: AIType;
  apiKey: string | null;
  apiUrl: string | null;
  apiModel: string | null;
  isUse: boolean;
};