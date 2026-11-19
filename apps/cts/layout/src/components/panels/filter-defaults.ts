import type { PageInfo } from './page-info-context';

/** Override defaults with pageInfo values when present and non-empty. */
export const buildDefaultFilters = <T extends Record<string, unknown>>(
  defaults: T,
  pageInfo: PageInfo | undefined,
  fieldMap: { [K in keyof T]?: keyof PageInfo },
): T => {
  if (!pageInfo) return defaults;
  const result = { ...defaults };
  for (const [filterKey, pageInfoKey] of Object.entries(fieldMap) as [string, keyof PageInfo][]) {
    const value = pageInfo[pageInfoKey];
    if (value !== undefined && value !== '' && value !== 0) {
      (result as Record<string, unknown>)[filterKey] = value;
    }
  }
  return result;
};
