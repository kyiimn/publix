import { z } from "zod";
import { colorTypeSchema } from "../week-plan/week-plan.schema.js";

/**
 * Schema for creating a PagePlan entry.
 *
 * `pageHeaderUid` and `pageTemplateUid` are both optional. A 지면 may have a
 * 면머리, a 템플릿, or neither (a bare skeleton built from the page struct).
 * At most one of the two should be set in practice, but this is a UI concern,
 * not a validation concern.
 * The composite key `(publishUid, mediaUid, sectionUid, regionUid, page)` must be
 * unique; the server enforces this via the Prisma `@@unique` constraint.
 *
 * @example
 * const dto = createPagePlanSchema.parse({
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
 *
 * @example
 * // No header/template — a bare page skeleton is used
 * const dto = createPagePlanSchema.parse({
 *   mediaUid: "11111111-1111-1111-1111-111111111111",
 *   publishUid: "22222222-2222-2222-2222-222222222222",
 *   sectionUid: "33333333-3333-3333-3333-333333333333",
 *   regionUid: "44444444-4444-4444-4444-444444444444",
 *   pageStructUid: "55555555-5555-5555-5555-555555555555",
 *   pageName: "종합", page: 1, sectionPage: 1, colorType: "CMYK",
 * });
 */
export const createPagePlanSchema = z.object({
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
});

/**
 * Schema for updating a PagePlan entry.
 *
 * All updatable fields are optional. `pageHeaderUid` and `pageTemplateUid`
 * are both nullable; send `null` to clear either. A 지면 may end up with a
 * 면머리, a 템플릿, or neither — there is no "exactly one" requirement.
 *
 * The following fields are immutable after creation and intentionally omitted:
 * `publishUid` (게재일), `page` (면), `sectionUid` (섹션), `sectionPage`
 * (섹션면), `regionUid` (지역), `pageStructUid` (지면구조). These fields
 * form the composite identity of a daily plan page and must not change.
 *
 * @example
 * // Update colorType only
 * const dto = updatePagePlanSchema.parse({ colorType: "GRAY" });
 *
 * @example
 * // Switch from header to template
 * const dto = updatePagePlanSchema.parse({
 *   pageHeaderUid: null,
 *   pageTemplateUid: "55555555-5555-5555-5555-555555555555",
 * });
 *
 * @example
 * // Clear both — the 지면 becomes a bare skeleton
 * const dto = updatePagePlanSchema.parse({
 *   pageHeaderUid: null,
 *   pageTemplateUid: null,
 * });
 */
export const updatePagePlanSchema = z.object({
  pageName: z.string().min(1).max(128).optional(),
  colorType: colorTypeSchema.optional(),
  adInfoUid: z.string().uuid().nullable(),
  workerUserUid: z.string().uuid().nullable(),
  pageHeaderUid: z.string().uuid().nullable(),
  pageTemplateUid: z.string().uuid().nullable(),
});

/**
 * List query schema for PagePlan.
 * The only domain-specific filter is `publishUid` (**required**).
 * `mediaUid` scopes the query to a media (required in practice by the planner UI).
 * Results are always ordered by `(page, region)` server-side — no `sortBy`/`sortOrder` params.
 * No pagination — all matching rows are returned.
 */
export const pagePlanListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
});

export type PagePlanListQuery = z.infer<typeof pagePlanListQuerySchema>;
export type CreatePagePlanRequest = z.infer<typeof createPagePlanSchema>;
export type UpdatePagePlanRequest = z.infer<typeof updatePagePlanSchema>;