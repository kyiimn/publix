import { z } from "zod";
import { textStyleSchema, paragraphStyleSchema } from "../page-struct/page-struct.schema.js";
import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

/**
 * 텍스트 스타일 프리셋의 `data` JSONB 필드 내부 구조를 정의하는 Zod 스키마.
 *
 * layout-element의 `StylePatternContent`(`textStyle` + `paragraphStyle`)와
 * 동일한 구조이며, 두 하위 스타일 모두 선택적이다.
 *
 * @example
 * // 유효한 데이터
 * { textStyle: { fontFamily: "명조", fontSize: 4, color: "black" }, paragraphStyle: { lineGap: 1.5, textAlign: "justify" } }
 *
 * @example
 * // 빈 스타일도 허용
 * {}
 */
export const textStyleTypeSchema = z.enum(["PARAGRAPH", "CHARACTER"]);
export type TextStyleType = z.infer<typeof textStyleTypeSchema>;

export const textStylePresetDataSchema = z.object({
  basedOn: z.string().min(1).optional(),
  nextStyle: z.string().min(1).optional(),
  textStyle: textStyleSchema.optional().default({}),
  paragraphStyle: paragraphStyleSchema.optional().default({}),
});

export const updateTextStylePresetDataSchema = z.object({
  basedOn: z.string().min(1).optional(),
  nextStyle: z.string().min(1).optional(),
  textStyle: textStyleSchema.optional(),
  paragraphStyle: paragraphStyleSchema.optional(),
}).strict();

/** `data` 필드에 저장되는 텍스트 스타일 프리셋 데이터의 타입 (스키마 단일 소스). */
export type TextStylePresetData = z.infer<typeof updateTextStylePresetDataSchema>;

/**
 * Schema for creating a text style preset within a media.
 * `name` is part of the unique key (mediaUid, styleType, name) and immutable after creation.
 * `mediaUid` identifies the parent media.
 * `data` contains the style fields (textStyle, paragraphStyle) as a JSONB object.
 * `sort` is part of the unique key (mediaUid, styleType, sort) — it has no default because
 * two presets created with the same implicit value would violate the constraint.
 */
export const createTextStylePresetSchema = z.object({
  mediaUid: z.string().uuid(),
  styleType: textStyleTypeSchema.default("PARAGRAPH"),
  name: z.string().min(1).max(128),
  data: updateTextStylePresetDataSchema,
  sort: z.number().int(),
  isUse: z.boolean().default(false),
}).superRefine((val, ctx) => {
  if (val.styleType === "CHARACTER" && val.data.paragraphStyle !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["data", "paragraphStyle"],
      message: "Character style cannot have paragraphStyle",
    });
  }
  if (val.styleType === "CHARACTER" && val.data.nextStyle !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["data", "nextStyle"],
      message: "Character style cannot have nextStyle",
    });
  }
}).transform((val) => ({
  ...val,
  data: val.styleType === "CHARACTER"
    ? {
        ...(val.data.basedOn !== undefined && { basedOn: val.data.basedOn }),
        textStyle: val.data.textStyle ?? {},
      }
    : {
        ...(val.data.basedOn !== undefined && { basedOn: val.data.basedOn }),
        ...(val.data.nextStyle !== undefined && { nextStyle: val.data.nextStyle }),
        textStyle: val.data.textStyle ?? {},
        paragraphStyle: val.data.paragraphStyle ?? {},
      },
}));

/**
 * Schema for updating a text style preset.
 * `name` and `styleType` are intentionally omitted — immutable after creation.
 * `data` is optional; uses `updateTextStylePresetDataSchema` without `.default({})`
 * so omitted `paragraphStyle` is not synthesized for CHARACTER presets.
 */
export const updateTextStylePresetSchema = z.object({
  data: updateTextStylePresetDataSchema.optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

/**
 * 텍스트 스타일 프리셋 목록 조회 쿼리 스키마.
 * `mediaUid`로 필터링하고, `search`는 name 부분 일치.
 */
export const textStylePresetListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  styleType: textStyleTypeSchema.optional(),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type TextStylePresetListQuery = z.infer<typeof textStylePresetListQuerySchema>;

export type CreateTextStylePresetRequest = z.infer<typeof createTextStylePresetSchema>;
export type UpdateTextStylePresetRequest = z.infer<typeof updateTextStylePresetSchema>;
/**
 * Schema for reordering text style presets within a media and styleType.
 * `uids` is the full ordered list of preset uids for `(mediaUid, styleType)` —
 * the array index becomes the new `sort` value.
 */
export const reorderTextStylePresetSchema = z.object({
  mediaUid: z.string().uuid(),
  styleType: textStyleTypeSchema.default("PARAGRAPH"),
  /** 전체 순서 목록 — 배열 인덱스 = 새 sort 값 */
  uids: z.array(z.string().uuid()).min(1),
});

export type ReorderTextStylePresetRequest = z.infer<typeof reorderTextStylePresetSchema>;
