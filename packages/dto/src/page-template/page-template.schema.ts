import { z } from "zod";

/**
 * Schema for creating a page template.
 * `mediaUid` identifies the parent media.
 * `pageStructUid` identifies the page structure.
 * `title` is the template title.
 * `documentData` is the serialized layout-element DocumentData (JSON).
 */
export const createPageTemplateSchema = z.object({
  mediaUid: z.string().uuid(),
  pageStructUid: z.string().uuid(),
  pageHeaderUid: z.string().uuid(),
  title: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  documentData: z.record(z.string(), z.unknown()),
});

/**
 * Schema for updating a page template.
 * All fields are optional; `description` can be set to `null` to clear it.
 * `documentData` replaces the stored layout JSON when provided.
 */
export const updatePageTemplateSchema = z.object({
  pageStructUid: z.string().uuid().optional(),
  pageHeaderUid: z.string().uuid().optional(),
  title: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional().nullable(),
  documentData: z.record(z.string(), z.unknown()).optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const pageTemplateListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["title", "pageStructUid"]).default("title"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  pageStructUid: z.string().uuid().optional(),
  pageHeaderUid: z.string().uuid().optional(),
}).merge(searchSchema);

/**
 * Schema for copying a page template.
 * Creates a new template by cloning an existing one.
 * `title` and `description` override the source values.
 * If `title` is omitted, the source title is used with a " (사본)" suffix.
 */
export const copyPageTemplateSchema = z.object({
  title: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional().nullable(),
});

export type PageTemplateListQuery = z.infer<typeof pageTemplateListQuerySchema>;
export type CreatePageTemplateRequest = z.infer<typeof createPageTemplateSchema>;
export type UpdatePageTemplateRequest = z.infer<typeof updatePageTemplateSchema>;
export type CopyPageTemplateRequest = z.infer<typeof copyPageTemplateSchema>;