import { z } from "zod";

/**
 * Schema for creating a region within a media.
 * `code` is part of the unique key (mediaUid, code) and immutable after creation.
 */
export const createRegionSchema = z.object({
  code: z.string().length(2),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a region.
 * `code` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateRegionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export type CreateRegionRequest = z.infer<typeof createRegionSchema>;
export type UpdateRegionRequest = z.infer<typeof updateRegionSchema>;