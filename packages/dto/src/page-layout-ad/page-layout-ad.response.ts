import type { PageStatusValue } from "../page-layout/page-layout.schema.js";

/**
 * Single ad-layout list item.
 *
 * Each row represents a (PagePlan, EditionInfo) pair.
 * If `adRegionUid` is null, no PageLayoutAd exists yet for this
 * plan+edition — the user must set an ad region first.
 * If `adRegionUid` is set, a PageLayoutAd row exists and `uid` is populated.
 */
export type AdLayoutResponse = {
  uid: string;
  planUid: string;
  editionUid: string;
  adRegionUid: string | null;
  adInfoUid: string | null;
  adInfoName: string | null;
  status: PageStatusValue;
  isLock: boolean;
  pressedCount: number;
  pressedAt: string | null;
  /** Denormalised from PagePlan → Media. */
  mediaUid: string;
  /** Denormalised from PagePlan → Media. */
  mediaName: string;
  /** Denormalised from PagePlan → Publish (YYYYMMDD). */
  pubDate: string;
  /** Denormalised from PagePlan. */
  page: number;
  pageName: string;
  sectionName: string;
  sectionPage: number;
  /** Denormalised from PagePlan → RegionInfo. Used as a sort key. */
  regionUid: string;
  regionName: string;
  colorType: "CMYK" | "GRAY" | "RGB";
  workerUserName: string | null;
  lockUserUid: string | null;
  lockUserName: string | null;
  /** Denormalised from EditionInfo. */
  editionName: string;
  editionSort: number;
  /** Denormalised from AdRegionInfo. Null when ad region is not yet set. */
  adRegionName: string | null;
  updatedAt: string | null;
};

/** List wrapper for GET / */
export type AdLayoutListResponse = {
  items: AdLayoutResponse[];
  total: number;
};

/**
 * Response for POST /:uid/open — returns the ad-layout uid and its document data.
 * Mirrors `PageLayoutOpenResponse` but scoped to `PageLayoutAd`.
 */
export type AdLayoutOpenResponse = {
  uid: string;
  status: PageStatusValue;
  pressedCount: number;
  pressedAt: string | null;
  documentData: Record<string, unknown>;
};