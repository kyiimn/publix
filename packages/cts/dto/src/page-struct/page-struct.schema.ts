import { z } from "zod";

/**
 * 글자 스타일 Zod 스키마.
 * layout-element의 TextStyle 타입과 동일한 구조를 가지며,
 * 모든 필드가 선택적이다.
 */
/**
 * 글자 스타일 Zod 스키마.
 * layout-element의 TextStyle 타입과 동일한 구조를 가지며,
 * 모든 필드가 선택적이다. 밑줄/취소선/외곽선 장식 필드를 포함한다 —
 * 색상 미지정('' 또는 생략) 시 글자 색상을 따른다.
 */
export const textStyleSchema = z.object({
  color: z.string().min(1, "색상을 선택하세요").optional(),
  fontFamily: z.string().min(1, "글꼴을 선택하세요").optional(),
  fontWeight: z.number().optional(),
  fontStyle: z.enum(["normal", "italic"]).optional(),
  fontSize: z.number().positive().optional(),
  letterSpacing: z.number().optional(),
  widthRatio: z.number().positive().optional(),
  spaceRatio: z.number().positive().optional(),
  underline: z.boolean().optional(),
  underlineColor: z.string().optional(),
  breakline: z.boolean().optional(),
  breaklineColor: z.string().optional(),
  outline: z.number().min(0).optional(),
  outlineColor: z.string().optional(),
});

/**
 * 행간 계산 모드. layout-element의 `LineGapMode`와 일치.
 * - `ratio` — lineGap을 fontSize 배율로 해석 (기본값)
 * - `fixed` — lineGap을 고정 mm 행 높이로 해석
 * - `fixed-min` — lineGap을 최소 보장 mm 행 높이로 해석
 */
export const lineGapModeSchema = z.enum(["ratio", "fixed", "fixed-min"]);

/** {@link lineGapModeSchema}에서 추론된 타입. */
export type LineGapMode = z.infer<typeof lineGapModeSchema>;

/**
 * 문단 스타일 Zod 스키마.
 * layout-element의 ParagraphStyle 타입과 동일한 구조를 가지며,
 * 모든 필드가 선택적이다.
 */
export const listStyleSchema = z.object({
  type: z.enum(["none", "bullet", "decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]),
  bulletChar: z.string().optional(),
  level: z.number().int().min(0).optional(),
  hierarchical: z.boolean().optional(),
  format: z.string().optional(),
  startAt: z.number().int().min(1).optional(),
  indentMm: z.number().min(0).optional(),
  gapMm: z.number().min(0).optional(),
  markerAlign: z.enum(["left", "center", "right"]).optional(),
  markerStyle: z.object({
    fontFamily: z.string().optional(),
    fontWeight: z.number().optional(),
    fontStyle: z.enum(["normal", "italic"]).optional(),
    fontSize: z.number().positive().optional(),
    color: z.string().optional(),
  }).optional(),
  listName: z.string().optional(),
});

export const paragraphStyleSchema = z.object({
  lineGap: z.number().positive().optional(),
  lineGapMode: lineGapModeSchema.optional(),
  verticalAlign: z.enum(["top", "center", "bottom", "justify"]).optional(),
  textAlign: z.enum(["left", "right", "center", "justify"]).optional(),
  hangingPunctuation: z.union([
    z.boolean(),
    z.object({
      lineEnd: z.union([z.boolean(), z.literal("always")]).optional(),
      lineStart: z.boolean().optional(),
    }),
  ]).optional(),
  wordWrap: z.boolean().optional(),
  spaceBefore: z.number().min(0).optional(),
  spaceAfter: z.number().min(0).optional(),
  leftIndent: z.number().min(0).optional(),
  rightIndent: z.number().min(0).optional(),
  firstLineIndent: z.number().optional(),
  listStyle: listStyleSchema.optional(),
});

/**
 * 페이지 구조의 구조적 데이터를 정의하는 Zod 스키마.
 * 이 스키마는 `data` JSONB 필드 내부에 저장되는 객체의 형태를 검증한다.
 *
 * @example
 * // 유효한 데이터
 * { paddingTop: 10.5, paddingBottom: 10, paddingLeft: 10, paddingRight: 10, height: 545.5, width: 391.2, columns: [381], gap: 5, textStyle: { fontFamily: "명조", fontSize: 4 }, paragraphStyle: { lineGap: 1.5, textAlign: "justify" } }
 */
export const pageStructDataSchema = z.object({
  paddingTop: z.number().min(0),
  paddingBottom: z.number().min(0),
  paddingLeft: z.number().min(0),
  paddingRight: z.number().min(0),
  height: z.number().positive(),
  width: z.number().positive(),
  columns: z.array(z.number()).min(1).default([1]),
  gap: z.number().min(0).default(0),
  styleName: z.string().min(1).optional(),
  textStyle: textStyleSchema.optional().default({}),
  paragraphStyle: paragraphStyleSchema.optional().default({}),
});

/**
 * `data` 필드에 저장되는 페이지 구조 데이터의 타입.
 */
export type PageStructData = z.infer<typeof pageStructDataSchema>;

/**
 * Schema for creating a page structure within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 * `mediaUid` identifies the parent media (was previously from route param).
 * `data` contains the structural fields (padding, dimensions, columns, gap) as a JSONB object.
 */
export const createPageStructSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  data: pageStructDataSchema,
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a page structure.
 * `name` is intentionally omitted — it is part of the unique key and immutable.
 * `data` is optional; when provided, it replaces the entire structural data object.
 */
export const updatePageStructSchema = z.object({
  data: pageStructDataSchema.optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const pageStructListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type PageStructListQuery = z.infer<typeof pageStructListQuerySchema>;

export type CreatePageStructRequest = z.infer<typeof createPageStructSchema>;
export type UpdatePageStructRequest = z.infer<typeof updatePageStructSchema>;