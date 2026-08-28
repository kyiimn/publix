import { z } from "zod";

/**
 * Schema for creating an edition within a media.
 * `id` is part of the unique key (mediaUid, id) and immutable after creation.
 * `mediaUid` identifies the parent media (was previously from route param).
 */
export const createEditionSchema = z.object({
  mediaUid: z.string().uuid(),
  id: z.number().int().positive(),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating an edition.
 * `id` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateEditionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const editionListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "id"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type EditionListQuery = z.infer<typeof editionListQuerySchema>;

export type CreateEditionRequest = z.infer<typeof createEditionSchema>;
export type UpdateEditionRequest = z.infer<typeof updateEditionSchema>;