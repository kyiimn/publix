import { z } from "zod";

/**
 * Schema for creating a font info entry within a company.
 */
export const createFontInfoSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  fileName: z.string().min(1).max(256),
  fileSize: z.number().int().nonnegative(),
  sort: z.number().int(),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a font info entry.
 */
export const updateFontInfoSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  fileName: z.string().min(1).max(256).optional(),
  fileSize: z.number().int().nonnegative().optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const fontInfoListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
}).merge(searchSchema).extend({
  isUse: booleanFilterSchema,
});

export type FontInfoListQuery = z.infer<typeof fontInfoListQuerySchema>;

export type CreateFontInfoRequest = z.infer<typeof createFontInfoSchema>;
export type UpdateFontInfoRequest = z.infer<typeof updateFontInfoSchema>;