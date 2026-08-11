import { z } from "zod";

/**
 * ColorType enum — mirrors the Prisma `ColorType` enum.
 * Used by WeekPlan `colorType` field.
 */
export const colorTypeSchema = z.enum(["CMYK", "GRAY", "RGB"]);

export type ColorTypeValue = z.infer<typeof colorTypeSchema>;

/**
 * Schema for creating a WeekPlan entry.
 *
 * `pageHeaderUid` and `pageTemplateUid` are individually optional, but
 * exactly one of them MUST be provided — enforced by `.refine()`.
 * The composite key `(mediaUid, day, sectionUid, regionUid, page)` must be
 * unique; the server enforces this via the Prisma `@@unique` constraint.
 *
 * @example
 * const dto = createWeekPlanSchema.parse({
 *   mediaUid: "11111111-1111-1111-1111-111111111111",
 *   day: 1, // Monday
 *   sectionUid: "22222222-2222-2222-2222-222222222222",
 *   regionUid: "33333333-3333-3333-3333-333333333333",
 *   pageStructUid: "44444444-4444-4444-4444-444444444444",
 *   pageName: "종합",
 *   page: 1,
 *   sectionPage: 1,
 *   colorType: "CMYK",
 *   pageHeaderUid: "55555555-5555-5555-5555-555555555555",
 * });
 */
export const createWeekPlanSchema = z
  .object({
    mediaUid: z.string().uuid(),
    day: z.number().int().min(0).max(6),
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
 * Schema for updating a WeekPlan entry.
 *
 * All updatable fields are optional. When either `pageHeaderUid` or
 * `pageTemplateUid` is present in the payload, the "exactly one" rule is
 * re-evaluated against the resulting state. Use `null` to explicitly clear
 * an optional reference (adUid, workerUserUid). To clear both header and
 * template, send both as `null` — but note the server rejects that state
 * because at least one must remain set.
 *
 * @example
 * // Update colorType only
 * const dto = updateWeekPlanSchema.parse({ colorType: "GRAY" });
 *
 * @example
 * // Switch from header to template
 * const dto = updateWeekPlanSchema.parse({
 *   pageHeaderUid: null,
 *   pageTemplateUid: "55555555-5555-5555-5555-555555555555",
 * });
 */
export const updateWeekPlanSchema = z
  .object({
    day: z.number().int().min(0).max(6).optional(),
    sectionUid: z.string().uuid().optional(),
    regionUid: z.string().uuid().optional(),
    pageStructUid: z.string().uuid().optional(),
    pageName: z.string().min(1).max(128).optional(),
    page: z.number().int().min(1).optional(),
    sectionPage: z.number().int().min(1).optional(),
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
 * List query schema for WeekPlan.
 * The only domain-specific filter is `day` (0=Sunday … 6=Saturday, **required**).
 * `mediaUid` scopes the query to a media (required in practice by the planner UI).
 * Results are always ordered by `(day, page, region)` server-side — no `sortBy`/`sortOrder` params.
 * No pagination — all matching rows are returned.
 */
export const weekPlanListQuerySchema = z.object({
  mediaUid: z.string().uuid().optional(),
  day: z.coerce.number().int().min(0).max(6),
});

export type WeekPlanListQuery = z.infer<typeof weekPlanListQuerySchema>;
export type CreateWeekPlanRequest = z.infer<typeof createWeekPlanSchema>;
export type UpdateWeekPlanRequest = z.infer<typeof updateWeekPlanSchema>;

/**
 * Schema for copying all WeekPlan entries of a source day to a target day
 * within the same media.
 *
 * `mediaUid` scopes the operation. `sourceDay` is the day whose plans are
 * copied (0=Sunday … 6=Saturday). `targetDay` is the destination day whose
 * existing plans are **deleted** and then replaced with copies of the source
 * day's plans. Both fields are required and must differ.
 *
 * @example
 * const dto = copyWeekPlanSchema.parse({
 *   mediaUid: "11111111-1111-1111-1111-111111111111",
 *   sourceDay: 1, // Monday
 *   targetDay: 2, // Tuesday — Monday's plans overwrite Tuesday's
 * });
 */
export const copyWeekPlanSchema = z
  .object({
    mediaUid: z.string().uuid(),
    sourceDay: z.number().int().min(0).max(6),
    targetDay: z.number().int().min(0).max(6),
  })
  .refine((data) => data.sourceDay !== data.targetDay, {
    message: "sourceDay와 targetDay는 서로 달라야 합니다.",
    path: ["targetDay"],
  });

export type CopyWeekPlanRequest = z.infer<typeof copyWeekPlanSchema>;