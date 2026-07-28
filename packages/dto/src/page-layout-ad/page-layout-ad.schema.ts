import { z } from "zod";

/**
 * Query schema for listing ad-layout items.
 *
 * Requires `mediaUid` and `pubDate` to scope the query.
 * Results are filtered to DailyPlan rows where `adInfoUid` is set
 * (i.e. only ad-bearing pages are returned).
 *
 * @example
 * const query = adLayoutListQuerySchema.parse({ mediaUid: "…", pubDate: "20260727" });
 */
export const adLayoutListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
});

export type AdLayoutListQuery = z.infer<typeof adLayoutListQuerySchema>;

/**
 * Schema for creating a new ad-layout (PageLayoutAd) row.
 *
 * @example
 * const dto = createAdLayoutSchema.parse({
 *   planUid: "…",
 *   editionUid: "…",
 *   adRegionUid: "…",
 * });
 */
export const createAdLayoutSchema = z.object({
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
  adRegionUid: z.string().uuid(),
});

export type CreateAdLayoutRequest = z.infer<typeof createAdLayoutSchema>;

/**
 * Schema for batch-creating ad-layout (PageLayoutAd) rows.
 *
 * Creates one PageLayoutAd per adRegionUid for the given planUid + editionUid.
 * @example
 * const dto = createAdLayoutBatchSchema.parse({
 *   planUid: "…",
 *   editionUid: "…",
 *   adRegionUids: ["uid1", "uid2"],
 * });
 */
export const createAdLayoutBatchSchema = z.object({
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
  adRegionUids: z.array(z.string().uuid()).min(1, "광고지역을 하나 이상 선택하세요"),
});

export type CreateAdLayoutBatchRequest = z.infer<typeof createAdLayoutBatchSchema>;

/**
 * Schema for syncing (replacing) the set of PageLayoutAd rows for a given
 * planUid + editionUid.
 *
 * The desired `adRegionUids` become the new full set: any existing
 * PageLayoutAd row whose `adRegionUid` is NOT in this list is deleted
 * (along with its layout file), and any uid in this list that does not
 * already exist is created (with a fresh layout file). Rows whose
 * `adRegionUid` is already present are left untouched.
 *
 * Unlike `createAdLayoutBatchSchema`, the array may be empty — meaning
 * all existing rows for this (planUid, editionUid) are removed.
 *
 * @example
 * const dto = syncAdLayoutBatchSchema.parse({
 *   planUid: "…",
 *   editionUid: "…",
 *   adRegionUids: ["uid1"], // keep only uid1; remove the rest; create if missing
 * });
 */
export const syncAdLayoutBatchSchema = z.object({
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
  adRegionUids: z.array(z.string().uuid()),
});

export type SyncAdLayoutBatchRequest = z.infer<typeof syncAdLayoutBatchSchema>;

export const saveAdLayoutSchema = z.object({
  documentData: z.record(z.string(), z.unknown()),
  /**
   * 현재 지면에 배치된 광고의 UID(Ad.uid).
   * 광고박스(role='ad')에서 추출한 contentUid로, 상징적 메타정보로만 사용된다.
   * 생략 시 adUid는 갱신되지 않는다.
   */
  adUid: z.string().uuid().optional(),
});

export type SaveAdLayoutRequest = z.infer<typeof saveAdLayoutSchema>;

export const copyAdLayoutToEditionSchema = z.object({
  editionUid: z.string().uuid(),
  documentData: z.record(z.string(), z.unknown()),
});

export type CopyAdLayoutToEditionRequest = z.infer<typeof copyAdLayoutToEditionSchema>;