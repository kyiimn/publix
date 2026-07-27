/**
 * Response types for the publish domain.
 * @module publish/publish.response
 */

/** Single publish item. */
export type PublishResponse = {
  uid: string;
  mediaUid: string;
  pubDate: string;
  pressNum: number;
};

/** List wrapper for GET / */
export type PublishListResponse = {
  items: PublishResponse[];
  total: number;
};

/**
 * Response for the next-publish-date computation endpoint.
 * `pubDate` is the recommended next publish date in YYYYMMDD format.
 * `pressNum` is the recommended next press number (latest + 1, or 1 if none exists).
 */
export type NextPubDateResponse = {
  pubDate: string;
  pressNum: number;
};

/**
 * Response for the generate-daily endpoint.
 * Returns the created Publish row and the number of DailyPlan rows copied from WeekPlan.
 */
export type GenerateDailyResponse = {
  publish: PublishResponse;
  copiedCount: number;
};