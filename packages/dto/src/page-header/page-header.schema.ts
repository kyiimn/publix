import { z } from "zod";

/**
 * Schema for creating a page header within a media.
 * `mediaUid` identifies the parent media.
 * `name` is the header name.
 * `height` is the header height in pixels.
 */
export const createPageHeaderSchema = z.object({
  mediaUid: z.string().uuid(),
  pageStructUid: z.string().uuid(),
  name: z.string().min(1).max(128),
  description: z.string().optional(),
  height: z.number().int().positive(),
  documentData: z.record(z.string(), z.unknown()),
});

/**
 * Schema for updating a page header.
 * All fields are optional; `description` can be set to `null` to clear it.
 * @example
 * // Update name and height only
 * const dto = updatePageHeaderSchema.parse({
 *   name: "New Header Name",
 *   height: 200,
 * });
 */
export const updatePageHeaderSchema = z.object({
  pageStructUid: z.string().uuid().optional(),
  name: z.string().min(1).max(128).optional(),
  description: z.string().optional().nullable(),
  height: z.number().int().positive().optional(),
  documentData: z.record(z.string(), z.unknown()).optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const pageHeaderListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["name", "createdAt"]).default("name"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  pageStructUid: z.string().uuid().optional(),
}).merge(searchSchema);

/**
 * Schema for copying a page header.
 * Creates a new header by cloning an existing one.
 * `name` and `description` override the source values.
 * If `name` is omitted, the source name is used with a " (사본)" suffix.
 */
export const copyPageHeaderSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().optional().nullable(),
});

export type PageHeaderListQuery = z.infer<typeof pageHeaderListQuerySchema>;
export type CreatePageHeaderRequest = z.infer<typeof createPageHeaderSchema>;
export type UpdatePageHeaderRequest = z.infer<typeof updatePageHeaderSchema>;
export type CopyPageHeaderRequest = z.infer<typeof copyPageHeaderSchema>;