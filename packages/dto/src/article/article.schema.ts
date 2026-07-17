import { z } from "zod";

/**
 * Schema for creating an article.
 * `mediaUid` identifies the parent media.
 */
export const createArticleSchema = z.object({
  mediaUid: z.string().uuid(),
  deptUid: z.string().uuid(),
  pubDate: z.string().length(8),
  editionUid: z.string().uuid(),
  sectionUid: z.string().uuid(),
  page: z.number().int().positive(),
  title: z.string().min(1).max(255),
  content: z.string().min(1),
  regionUid: z.string().uuid().optional(),
  byline: z.string().optional(),
  isFixed: z.boolean().default(false),
  isLock: z.boolean().default(false),
  orgId: z.string().max(48).optional(),
  version: z.number().int().default(1),
});

/**
 * Schema for updating an article. All fields optional.
 */
export const updateArticleSchema = z.object({
  mediaUid: z.string().uuid().optional(),
  deptUid: z.string().uuid().optional(),
  pubDate: z.string().length(8).optional(),
  editionUid: z.string().uuid().optional(),
  sectionUid: z.string().uuid().optional(),
  regionUid: z.string().uuid().optional(),
  page: z.number().int().positive().optional(),
  title: z.string().min(1).max(255).optional(),
  content: z.string().min(1).optional(),
  byline: z.string().optional(),
  isFixed: z.boolean().optional(),
  isLock: z.boolean().optional(),
  orgId: z.string().max(48).optional(),
  version: z.number().int().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const articleListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("pubDate"),
  sortOrder: sortOrderSchema.default("desc"),
  mediaUid: z.string().uuid().optional(),
  pubDate: z.string().length(8).optional(),
  editionUid: z.string().uuid().optional(),
  sectionUid: z.string().uuid().optional(),
  regionUid: z.string().uuid().optional(),
  deptUid: z.string().uuid().optional(),
  pageNumber: z.coerce.number().int().optional(),
  isLock: booleanFilterSchema,
}).merge(searchSchema);

export type ArticleListQuery = z.infer<typeof articleListQuerySchema>;

export type CreateArticleRequest = z.infer<typeof createArticleSchema>;
export type UpdateArticleRequest = z.infer<typeof updateArticleSchema>;