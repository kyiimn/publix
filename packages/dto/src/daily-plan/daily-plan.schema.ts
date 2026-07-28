import { z } from "zod";
import { colorTypeSchema } from "../week-plan/week-plan.schema.js";

/**
 * Schema for creating a DailyPlan entry.
 *
 * `pageHeaderUid` and `pageTemplateUid` are individually optional, but
 * exactly one of them MUST be provided — enforced by `.refine()`.
 * The composite key `(publishUid, mediaUid, sectionUid, regionUid, page)` must be
 * unique; the server enforces this via the Prisma `@@unique` constraint.
 *
 * @example
 * const dto = createDailyPlanSchema.parse({
 *   mediaUid: "11111111-1111-1111-1111-111111111111",
 *   publishUid: "22222222-2222-2222-2222-222222222222",
 *   sectionUid: "33333333-3333-3333-3333-333333333333",
 *   regionUid: "44444444-4444-4444-4444-444444444444",
 *   pageStructUid: "55555555-5555-5555-5555-555555555555",
 *   pageName: "종합",
 *   page: 1,
 *   sectionPage: 1,
 *   colorType: "CMYK",
 *   pageHeaderUid: "66666666-6666-6666-6666-666666666666",
 * });
 */
export const createDailyPlanSchema = z
  .object({
    mediaUid: z.string().uuid(),
    pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
    sectionUid: z.string().uuid(),
    regionUid: z.string().uuid(),
    pageStructUid: z.string().uuid(),
    pageName: z.string().min(1).max(128),
    page: z.number().int().min(1),
    sectionPage: z.number().int().min(1),
    colorType: colorTypeSchema,
    adInfoUid: z.string().uuid().optional(),
    workerUserUid: z.string().uuid().optional(),
    pageHeaderUid: z.string().uuid().optional(),
    pageTemplateUid: z.string().uuid().optional(),
  })
  .refine(
    (data) => (data.pageHeaderUid !== undefined) !== (data.pageTemplateUid !== undefined),
    {
      message: "pageHeaderUid 또는 pageTemplateUid 중 하나는 반드시 선택되어야 합니다.",
      path: ["pageHeaderUid"],
    },
  );

/**
 * Schema for updating a DailyPlan entry.
 *
 * All updatable fields are optional. When either `pageHeaderUid` or
 * `pageTemplateUid` is present in the payload, the "exactly one" rule is
 * re-evaluated against the resulting state. Use `null` to explicitly clear
 * an optional reference (adInfoUid, workerUserUid). To clear both header and
 * template, send both as `null` — but note the server rejects that state
 * because at least one must remain set.
 *
 * The following fields are immutable after creation and intentionally omitted:
 * `publishUid` (게재일), `page` (면), `sectionUid` (섹션), `sectionPage`
 * (섹션면), `regionUid` (지역), `pageStructUid` (지면구조). These fields
 * form the composite identity of a daily plan page and must not change.
 *
 * @example
 * // Update colorType only
 * const dto = updateDailyPlanSchema.parse({ colorType: "GRAY" });
 *
 * @example
 * // Switch from header to template
 * const dto = updateDailyPlanSchema.parse({
 *   pageHeaderUid: null,
 *   pageTemplateUid: "55555555-5555-5555-5555-555555555555",
 * });
 */
export const updateDailyPlanSchema = z
  .object({
    pageName: z.string().min(1).max(128).optional(),
    colorType: colorTypeSchema.optional(),
    adInfoUid: z.string().uuid().nullable(),
    workerUserUid: z.string().uuid().nullable(),
    pageHeaderUid: z.string().uuid().nullable(),
    pageTemplateUid: z.string().uuid().nullable(),
  })
  .refine(
    (data) => {
      // After applying the patch, at least one of the two must be set.
      // When a field is omitted (undefined) the existing value is kept on the server,
      // so we only enforce the rule when both fields are explicitly provided.
      if (data.pageHeaderUid === undefined && data.pageTemplateUid === undefined) return true;
      const header = data.pageHeaderUid ?? null;
      const template = data.pageTemplateUid ?? null;
      return (header !== null) !== (template !== null);
    },
    {
      message: "pageHeaderUid 또는 pageTemplateUid 중 하나는 반드시 선택되어야 합니다.",
      path: ["pageHeaderUid"],
    },
  );

/**
 * List query schema for DailyPlan.
 * The only domain-specific filter is `publishUid` (**required**).
 * `mediaUid` scopes the query to a media (required in practice by the planner UI).
 * Results are always ordered by `(page, region)` server-side — no `sortBy`/`sortOrder` params.
 * No pagination — all matching rows are returned.
 */
export const dailyPlanListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
});

export type DailyPlanListQuery = z.infer<typeof dailyPlanListQuerySchema>;
export type CreateDailyPlanRequest = z.infer<typeof createDailyPlanSchema>;
export type UpdateDailyPlanRequest = z.infer<typeof updateDailyPlanSchema>;