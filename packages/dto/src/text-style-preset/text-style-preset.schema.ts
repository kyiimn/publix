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
export const textStylePresetDataSchema = z.object({
  textStyle: textStyleSchema.optional().default({}),
  paragraphStyle: paragraphStyleSchema.optional().default({}),
});

/** `data` 필드에 저장되는 텍스트 스타일 프리셋 데이터의 타입. */
export type TextStylePresetData = z.infer<typeof textStylePresetDataSchema>;

/**
 * Schema for creating a text style preset within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 * `mediaUid` identifies the parent media.
 * `data` contains the style fields (textStyle, paragraphStyle) as a JSONB object.
 * `sort` is part of the unique key (mediaUid, sort) — it has no default because
 * two presets created with the same implicit value would violate the constraint.
 *
 * @example
 * // 텍스트 스타일 프리셋 생성
 * {
 *   mediaUid: "a1b2c3d4-...",
 *   name: "본문 명조 4급",
 *   data: { textStyle: { fontFamily: "명조", fontSize: 4 }, paragraphStyle: { lineGap: 1.5 } },
 *   sort: 0,
 *   isUse: false
 * }
 */
export const createTextStylePresetSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  data: textStylePresetDataSchema,
  sort: z.number().int(),
  isUse: z.boolean().default(false),
});

/**
 * Schema for updating a text style preset.
 * `name` is intentionally omitted — it is part of the unique key and immutable.
 * `data` is optional; when provided, it replaces the entire style data object.
 *
 * @example
 * // 스타일 데이터 교체 + 사용 설정
 * { data: { textStyle: { fontFamily: "명조", fontSize: 4 } }, isUse: true }
 */
export const updateTextStylePresetSchema = z.object({
  data: textStylePresetDataSchema.optional(),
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
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type TextStylePresetListQuery = z.infer<typeof textStylePresetListQuerySchema>;

export type CreateTextStylePresetRequest = z.infer<typeof createTextStylePresetSchema>;
export type UpdateTextStylePresetRequest = z.infer<typeof updateTextStylePresetSchema>;