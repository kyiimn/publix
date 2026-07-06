import { z } from "zod";

/**
 * Schema for creating a media within a company.
 * `mediaId` is part of the unique key (mediaId, companyUid) and immutable after creation.
 */
export const createMediaSchema = z.object({
  mediaId: z.number().int().positive(),
  name: z.string().min(1).max(128),
  pressNum: z.number().int().min(0).default(0),
  serverJobTime: z.coerce.date().nullable().optional(),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a media.
 * `mediaId` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateMediaSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  pressNum: z.number().int().min(0).optional(),
  serverJobTime: z.coerce.date().nullable().optional(),
  isUse: z.boolean().optional(),
});

export type CreateMediaRequest = z.infer<typeof createMediaSchema>;
export type UpdateMediaRequest = z.infer<typeof updateMediaSchema>;