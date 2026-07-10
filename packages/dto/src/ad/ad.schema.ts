import { z } from "zod";

/**
 * Ad position values, mirroring the Prisma `AdPosition` enum.
 */
export const adPositionValues = ["LEFT_BOTTOM", "RIGHT_BOTTOM", "BOTTOM"] as const;

/** Zod enum for ad position. */
export const adPositionSchema = z.enum([...adPositionValues]);

/** TypeScript type for ad position. */
export type AdPosition = z.infer<typeof adPositionSchema>;

/**
 * Human-readable labels for each ad position value.
 */
export const adPositionLabels: Record<AdPosition, string> = {
  LEFT_BOTTOM: "좌측 하단",
  RIGHT_BOTTOM: "우측 하단",
  BOTTOM: "하단 전체",
};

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
  position: adPositionSchema,
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

/**
 * Schema for updating an ad category. All fields optional.
 */
export const updateAdSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  position: adPositionSchema.optional(),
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