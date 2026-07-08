import { z } from "zod";

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

/**
 * Schema for creating a color info entry within a company.
 */
export const createColorInfoSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  cyan: z.number().int().min(0).max(100),
  magenta: z.number().int().min(0).max(100),
  yellow: z.number().int().min(0).max(100),
  black: z.number().int().min(0).max(100),
  sort: z.number().int(),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a color info entry.
 */
export const updateColorInfoSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  cyan: z.number().int().min(0).max(100).optional(),
  magenta: z.number().int().min(0).max(100).optional(),
  yellow: z.number().int().min(0).max(100).optional(),
  black: z.number().int().min(0).max(100).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export const colorInfoListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
}).merge(searchSchema).extend({
  isUse: booleanFilterSchema,
});

export type ColorInfoListQuery = z.infer<typeof colorInfoListQuerySchema>;

export type CreateColorInfoRequest = z.infer<typeof createColorInfoSchema>;

export type UpdateColorInfoRequest = z.infer<typeof updateColorInfoSchema>;