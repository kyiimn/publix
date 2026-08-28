import { z } from "zod";

/**
 * Schema for creating a page within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 * `mediaUid` identifies the parent media (was previously from route param).
 */
export const createPageSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a page.
 * `name` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updatePageSchema = z.object({
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const pageListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type PageListQuery = z.infer<typeof pageListQuerySchema>;

export type CreatePageRequest = z.infer<typeof createPageSchema>;
export type UpdatePageRequest = z.infer<typeof updatePageSchema>;