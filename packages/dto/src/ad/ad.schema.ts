import { z } from "zod";

/**
 * Schema for creating an ad category within a media.
 * `mediaUid` identifies the parent media (was previously from route param).
 */
export const createAdSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

/**
 * Schema for updating an ad category. All fields optional.
 * `isLock` and `version` are managed by the API (lock/unlock endpoints + auto-increment on save).
 */
export const updateAdSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const adListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
}).merge(searchSchema);

export type AdListQuery = z.infer<typeof adListQuerySchema>;

export type CreateAdRequest = z.infer<typeof createAdSchema>;
export type UpdateAdRequest = z.infer<typeof updateAdSchema>;