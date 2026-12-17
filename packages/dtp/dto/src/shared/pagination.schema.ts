import { z } from "zod";

/** Default page number (1-based). */
export const DEFAULT_PAGE = 1;
/** Default items per page when pagination is active. */
export const DEFAULT_LIMIT = 20;
/** Maximum items per page. */
export const MAX_LIMIT = 100;

/** Sort order direction. */
export const sortOrderSchema = z.enum(["asc", "desc"]);

/**
 * Common pagination query parameters.
 * When `page` is provided without `limit`, `DEFAULT_LIMIT` (20) is applied.
 * When both `page` and `limit` are omitted, all matching rows are returned.
 * @example
 * // Paginated (default limit): GET /items?page=1
 * // Paginated (custom limit): GET /items?page=1&limit=50
 * // All items: GET /items
 */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
});

/** Search (case-insensitive partial match) query parameter. */
export const searchSchema = z.object({
  search: z.string().trim().optional(),
});

/**
 * Query parameter for boolean filtering (e.g. `isUse`).
 * URL query strings are always strings, so `z.coerce.boolean()` is wrong because
 * `Boolean("false")` === `true`. This schema safely converts `"true"`/`"1"` → `true`,
 * `"false"`/`"0"` → `false`, and empty/absent → `undefined`.
 */
export const booleanFilterSchema = z.preprocess(
  (val) => {
    if (val === undefined || val === "") return undefined;
    return val === "true" || val === "1";
  },
  z.boolean().optional(),
);

export type SortOrder = z.infer<typeof sortOrderSchema>;
export type PaginationQuery = z.infer<typeof paginationSchema>;
export type SearchQuery = z.infer<typeof searchSchema>;
