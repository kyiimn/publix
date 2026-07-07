import { z } from "zod";

/** Default page number (1-based). */
export const DEFAULT_PAGE = 1;
/** Default items per page. */
export const DEFAULT_LIMIT = 20;
/** Maximum items per page. */
export const MAX_LIMIT = 100;

/** Sort order direction. */
export const sortOrderSchema = z.enum(["asc", "desc"]);

/** Common pagination query parameters. */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

/** Search (case-insensitive partial match) query parameter. */
export const searchSchema = z.object({
  search: z.string().trim().optional(),
});

export type SortOrder = z.infer<typeof sortOrderSchema>;
export type PaginationQuery = z.infer<typeof paginationSchema>;
export type SearchQuery = z.infer<typeof searchSchema>;