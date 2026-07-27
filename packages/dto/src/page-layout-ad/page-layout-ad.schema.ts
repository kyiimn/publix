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

export const saveAdLayoutSchema = z.object({
  documentData: z.record(z.string(), z.unknown()),
});

export type SaveAdLayoutRequest = z.infer<typeof saveAdLayoutSchema>;

export const copyAdLayoutToEditionSchema = z.object({
  editionUid: z.string().uuid(),
  documentData: z.record(z.string(), z.unknown()),
});

export type CopyAdLayoutToEditionRequest = z.infer<typeof copyAdLayoutToEditionSchema>;