import { z } from "zod";

/**
 * 페이지 구조의 구조적 데이터를 정의하는 Zod 스키마.
 * 이 스키마는 `data` JSONB 필드 내부에 저장되는 객체의 형태를 검증한다.
 *
 * @example
 * // 유효한 데이터
 * { paddingTop: 10, paddingBottom: 10, paddingLeft: 10, paddingRight: 10, height: 545, width: 391, columns: [381], gap: 5 }
 */
export const pageStructDataSchema = z.object({
  paddingTop: z.number().int().min(0),
  paddingBottom: z.number().int().min(0),
  paddingLeft: z.number().int().min(0),
  paddingRight: z.number().int().min(0),
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  columns: z.array(z.number()).min(1).default([1]),
  gap: z.number().min(0).default(0),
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

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const pageStructListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
}).merge(searchSchema);

export type PageStructListQuery = z.infer<typeof pageStructListQuerySchema>;

export type CreatePageStructRequest = z.infer<typeof createPageStructSchema>;
export type UpdatePageStructRequest = z.infer<typeof updatePageStructSchema>;