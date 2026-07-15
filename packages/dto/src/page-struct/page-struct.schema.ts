import { z } from "zod";

/**
 * Schema for creating a page structure within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 * `mediaUid` identifies the parent media (was previously from route param).
 */
export const createPageStructSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  paddingTop: z.number().int().min(0),
  paddingBottom: z.number().int().min(0),
  paddingLeft: z.number().int().min(0),
  paddingRight: z.number().int().min(0),
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  columns: z.array(z.number()).min(1).default([1]),
  gap: z.number().min(0).default(0),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a page structure.
 * `name` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updatePageStructSchema = z.object({
  paddingTop: z.number().int().min(0).optional(),
  paddingBottom: z.number().int().min(0).optional(),
  paddingLeft: z.number().int().min(0).optional(),
  paddingRight: z.number().int().min(0).optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  columns: z.array(z.number()).min(1).optional(),
  gap: z.number().min(0).optional(),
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