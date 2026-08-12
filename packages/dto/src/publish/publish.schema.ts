import { z } from "zod";

/**
 * List query schema for Publish.
 * `mediaUid` scopes the query to a media (required in practice by the planner UI).
 * Results are ordered by `pubDate` descending server-side — no `sortBy`/`sortOrder` params.
 * No pagination — all matching rows are returned.
 */
export const publishListQuerySchema = z.object({
  mediaUid: z.string().uuid().optional(),
});

/**
 * Query schema for computing the next publish date.
 * `mediaUid` is required — the calculation depends on the media's
 * `publishDays`, `holidays`, and the latest `Publish` row for that media.
 */
export const nextPubDateQuerySchema = z.object({
  mediaUid: z.string().uuid(),
});

export type PublishListQuery = z.infer<typeof publishListQuerySchema>;
export type NextPubDateQuery = z.infer<typeof nextPubDateQuerySchema>;

/**
 * Schema for generating a daily plan set from WeekPlan.
 *
 * Creates a Publish row, updates `MediaInfo.pressNum`, and copies matching
 * WeekPlan rows (by weekday) into PagePlan rows linked to the new Publish.
 *
 * When `day` is provided, it overrides the weekday derived from `pubDate`.
 * This allows copying WeekPlan data from a different day than the pubDate's weekday.
 * Values: 0=Sunday, 1=Monday, …, 6=Saturday.
 */
export const generateDailySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
  pressNum: z.number().int().min(1),
  day: z.number().int().min(0).max(6).optional(),
});

export type GenerateDailyRequest = z.infer<typeof generateDailySchema>;