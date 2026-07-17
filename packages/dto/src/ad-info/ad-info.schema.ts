import { z } from "zod";

/**
 * Schema for creating an ad info (ad specification/size) within a media.
 * `mediaUid` identifies the parent media.
 */
export const createAdInfoSchema = z.object({
  mediaUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

/**
 * Schema for updating an ad info. All fields optional.
 */
export const updateAdInfoSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const adInfoListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
}).merge(searchSchema);

export type AdInfoListQuery = z.infer<typeof adInfoListQuerySchema>;

export type CreateAdInfoRequest = z.infer<typeof createAdInfoSchema>;
export type UpdateAdInfoRequest = z.infer<typeof updateAdInfoSchema>;