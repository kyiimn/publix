import { buildQueryString } from '@publix/core';

export type DocumentTemplateListQueryParams = {
  search: string;
  page: number;
  limit: number;
  titleUid?: string;
};

/**
 * Builds the query string for `GET /document-templates`.
 *
 * When `titleUid` is provided the request lists company-shared plus that title's
 * templates (`?titleUid=`); otherwise it lists every title visible to the user
 * via `?scope=all`.
 *
 * @param params - Search, pagination, and optional title scope.
 * @returns A leading-`?` query string for the document template list endpoint.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildDocumentTemplateListQuery({ search: '', page: 1, limit: 20 });
 * // => '?page=1&limit=20&scope=all'
 * ```
 */
export const buildDocumentTemplateListQuery = (
  params: DocumentTemplateListQueryParams,
): string =>
  buildQueryString({
    page: params.page,
    limit: params.limit,
    ...(params.search !== '' && { search: params.search }),
    ...(params.titleUid !== undefined ? { titleUid: params.titleUid } : { scope: 'all' }),
  });
