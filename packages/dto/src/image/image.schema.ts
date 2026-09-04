import { z } from "zod";

/**
 * Schema for creating an image.
 * `mediaUid` identifies the parent media.
 */
export const createImageSchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().length(8),
  editionUid: z.string().uuid(),
  sectionUid: z.string().uuid(),
  page: z.number().int().positive(),
  baseCode: z.number().int(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  resolution: z.number().int().positive().optional(),
  extension: z.string().max(4).optional(),
  fileSize: z.number().int().positive().optional(),
  colorType: z.enum(["CMYK", "GRAY", "RGB"]).optional(),
  imageType: z.enum(["CUT", "IMAGE", "GRAPHIC"]),
  title: z.string().min(1).max(255),
  description: z.string().max(4096).optional(),
  regionUid: z.string().uuid().optional(),
  skipPathExtraction: z.boolean().default(false),
  isFixed: z.boolean().default(false),
  isLock: z.boolean().default(false),
  orgId: z.string().max(48).optional(),
  version: z.number().int().default(1),
});

/**
 * Schema for updating an image. All fields optional.
 * `isLock` and `version` are managed by the API (lock/unlock endpoints + auto-increment on save).
 */
export const updateImageSchema = z.object({
  mediaUid: z.string().uuid().optional(),
  pubDate: z.string().length(8).optional(),
  editionUid: z.string().uuid().optional(),
  sectionUid: z.string().uuid().optional(),
  regionUid: z.string().uuid().optional(),
  page: z.number().int().positive().optional(),
  baseCode: z.number().int().optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  resolution: z.number().int().positive().optional(),
  extension: z.string().max(4).optional(),
  fileSize: z.number().int().positive().optional(),
  colorType: z.enum(["CMYK", "GRAY", "RGB"]).optional(),
  imageType: z.enum(["CUT", "IMAGE", "GRAPHIC"]).optional(),
  title: z.string().min(1).max(255).optional(),
  description: z.string().max(4096).optional(),
  isFixed: z.boolean().optional(),
  skipPathExtraction: z.boolean().optional(),
  orgId: z.string().max(48).optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const imageListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("pubDate"),
  sortOrder: sortOrderSchema.default("desc"),
  mediaUid: z.string().uuid().optional(),
  pubDate: z.string().length(8).optional(),
  editionUid: z.string().uuid().optional(),
  sectionUid: z.string().uuid().optional(),
  regionUid: z.string().uuid().optional(),
  pageNumber: z.coerce.number().int().optional(),
  isLock: booleanFilterSchema,
  isFixed: booleanFilterSchema,
  imageType: z.enum(["CUT", "IMAGE", "GRAPHIC"]).optional(),
  baseCode: z.coerce.number().int().optional(),
}).merge(searchSchema);

export type ImageListQuery = z.infer<typeof imageListQuerySchema>;

export type CreateImageRequest = z.infer<typeof createImageSchema>;
export type UpdateImageRequest = z.infer<typeof updateImageSchema>;