import type { PageStatusValue } from "./page-layout.schema.js";

/** Single page-layout item returned by the list endpoint. */
export type PageLayoutResponse = {
  uid: string;
  version: number;
  planUid: string;
  editionUid: string;
  status: PageStatusValue;
  isLock: boolean;
  /** Denormalised from PagePlan → Media. */
  mediaName: string;
  /** Denormalised from PagePlan. */
  page: number;
  pageName: string;
  sectionName: string;
  sectionPage: number;
  /** Denormalised from PagePlan → RegionInfo. Used as a sort key. */
  regionUid: string;
  regionName: string;
  colorType: "CMYK" | "GRAY" | "RGB";
  /** Denormalised from PagePlan → AdInfo. null when no ad spec is assigned. */
  adInfoName: string | null;
  workerUserName: string | null;
  /** Uid of the user who currently holds the lock. null when not locked. */
  lockUserUid: string | null;
  /** Name of the user who currently holds the lock, derived from lockUser relation. null when not locked. */
  lockUserName: string | null;
  /** Denormalised from EditionInfo. */
  editionName: string;
  editionSort: number;
  updatedAt: string | null;
};

/** List wrapper for GET / */
export type PageLayoutListResponse = {
  items: PageLayoutResponse[];
  total: number;
};

/** Response for POST /:uid/open — returns the layout uid and its document data. */
export type PageLayoutOpenResponse = {
  uid: string;
  version: number;
  status: PageStatusValue;
  documentData: Record<string, unknown>;
};