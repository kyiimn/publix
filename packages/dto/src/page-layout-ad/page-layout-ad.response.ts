import type { PageStatusValue } from "../page-layout/page-layout.schema.js";

/**
 * Single ad-layout list item.
 *
 * Each row represents a (DailyPlan, EditionInfo) pair.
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
  /** Denormalised from DailyPlan → Media. */
  mediaName: string;
  /** Denormalised from DailyPlan. */
  page: number;
  pageName: string;
  sectionName: string;
  sectionPage: number;
  /** Denormalised from DailyPlan → RegionInfo. Used as a sort key. */
  regionUid: string;
  regionName: string;
  colorType: "CMYK" | "GRAY" | "RGB";
  workerUserName: string | null;
  lockUserName: string | null;
  /** Denormalised from EditionInfo. */
  editionId: number;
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
  documentData: Record<string, unknown>;
};