import { z } from "zod";

export const DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/**
 * Schema for creating a media within a company.
 * `mediaId` is part of the unique key (mediaId, companyUid) and immutable after creation.
 */
export const createMediaSchema = z.object({
  mediaId: z.number().int().positive(),
  name: z.string().min(1).max(128),
  pressNum: z.number().int().min(0).default(0),
  serverJobTime: z.string().regex(/^\d{2}:\d{2}$/, "HH:MM 형식이어야 합니다").nullable().optional(),
  publishDays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a media.
 * `mediaId` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateMediaSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  pressNum: z.number().int().min(0).optional(),
  serverJobTime: z.string().regex(/^\d{2}:\d{2}$/, "HH:MM 형식이어야 합니다").nullable().optional(),
  publishDays: z.array(z.number().int().min(0).max(6)).optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const mediaListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["mediaId", "name", "createdAt"]).default("mediaId"),
  sortOrder: sortOrderSchema.default("asc"),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type MediaListQuery = z.infer<typeof mediaListQuerySchema>;

export type CreateMediaRequest = z.infer<typeof createMediaSchema>;
export type UpdateMediaRequest = z.infer<typeof updateMediaSchema>;