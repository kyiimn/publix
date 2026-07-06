import { z } from "zod";

/**
 * Schema for creating a section within a media.
 * `code` is part of the unique key (mediaUid, code) and immutable after creation.
 */
export const createSectionSchema = z.object({
  code: z.string().length(2),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a section.
 * `code` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateSectionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export type CreateSectionRequest = z.infer<typeof createSectionSchema>;
export type UpdateSectionRequest = z.infer<typeof updateSectionSchema>;