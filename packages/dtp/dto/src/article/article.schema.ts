import { z } from "zod";
import { paginationSchema } from "../shared/pagination.schema.js";

/** Schema for creating an article. */
export const createArticleSchema = z.object({
  titleUid: z.string().uuid(),
  name: z.string().min(1).max(255),
  body: z.string().optional(),
});

/** Schema for updating an article. */
export const updateArticleSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  body: z.string().nullable().optional(),
});

/** Schema for placing an article into a document text frame. */
export const placeArticleSchema = z.object({
  editionUid: z.string().uuid(),
  documentUid: z.string().uuid(),
  storyId: z.string().min(1).max(100),
});

/** Schema for listing articles. */
export const articleListQuerySchema = paginationSchema.extend({
  titleUid: z.string().uuid().optional(),
});

export type CreateArticleRequest = z.infer<typeof createArticleSchema>;
export type UpdateArticleRequest = z.infer<typeof updateArticleSchema>;
export type PlaceArticleRequest = z.infer<typeof placeArticleSchema>;
export type ArticleListQuery = z.infer<typeof articleListQuerySchema>;
