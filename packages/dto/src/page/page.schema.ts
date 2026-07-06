import { z } from "zod";

/**
 * Schema for creating a page within a media.
 * `name` is part of the unique key (mediaUid, name) and immutable after creation.
 */
export const createPageSchema = z.object({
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

export type CreatePageRequest = z.infer<typeof createPageSchema>;
export type UpdatePageRequest = z.infer<typeof updatePageSchema>;