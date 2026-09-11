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
/**
 * Schema for reordering text style presets within a media.
 * `uids` is the full ordered list of preset uids for the media —
 * the array index becomes the new `sort` value.
 *
 * PostgreSQL does not support deferred unique constraints (Prisma
 * `setDeferredMode` is MySQL-only), so the service applies the updates in a
 * transaction by first shifting all rows into a negative offset range and
 * then writing the final values — this avoids P2002 on every intermediate
 * state, including direct swaps.
 *
 * @example
 * // 프리셋 순서 일괄 재정렬 (배열 인덱스가 새 sort)
 * { mediaUid: "a1b2c3d4-...", uids: ["uid-2", "uid-1", "uid-3"] }
 */
export const reorderTextStylePresetSchema = z.object({
  mediaUid: z.string().uuid(),
  /** 전체 순서 목록 — 배열 인덱스 = 새 sort 값 */
  uids: z.array(z.string().uuid()).min(1),
});

export type ReorderTextStylePresetRequest = z.infer<typeof reorderTextStylePresetSchema>;
