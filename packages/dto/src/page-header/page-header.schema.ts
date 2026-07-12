import { z } from "zod";

/**
 * Schema for creating a page header within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 * `mediaUid` identifies the parent media.
 */
export const createPageHeaderSchema = z.object({
  mediaUid: z.string().uuid(),
  pageStructUid: z.string().uuid().optional(),
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive(),
});

/**
 * Schema for updating a page header.
 * `name` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updatePageHeaderSchema = z.object({
  description: z.string().max(4096).optional(),
  height: z.number().int().positive().optional(),
  pageStructUid: z.string().uuid().nullable().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const pageHeaderListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["name", "pageStructUid"]).default("name"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  pageStructUid: z.string().uuid().optional(),
}).merge(searchSchema);

export type PageHeaderListQuery = z.infer<typeof pageHeaderListQuerySchema>;
export type CreatePageHeaderRequest = z.infer<typeof createPageHeaderSchema>;
export type UpdatePageHeaderRequest = z.infer<typeof updatePageHeaderSchema>;