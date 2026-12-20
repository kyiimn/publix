import type { DocumentData } from 'layout-element/engine';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isPositiveFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isFiniteNumberOrArray = (value: unknown): boolean =>
  (typeof value === 'number' && Number.isFinite(value)) ||
  (Array.isArray(value) && value.every((entry) => typeof entry === 'number' && Number.isFinite(entry)));

export type ValidateDocumentDataOptions = {
  /** Require at least one page (e.g. standalone DOCUMENT PDF export). Defaults to `false`. */
  requireNonEmptyPages?: boolean;
};

/**
 * Shared structural guard for serialized `DocumentData` JSON payloads across
 * `pdf-renderer` adapters and the DTP PDF worker. Aligned with
 * `normalizeDocumentData` defaults: optional `columns`, `gap`,
 * `paragraphStyle`, `textStyle`, and per-page `id`/`children` are validated
 * when present rather than falsely rejected when omitted.
 */
export const isValidDocumentData = (
  value: unknown,
  options: ValidateDocumentDataOptions = {},
): value is DocumentData => {
  if (!isPlainObject(value)) return false;
  if (!isPositiveFiniteNumber(value['width']) || !isPositiveFiniteNumber(value['height'])) {
    return false;
  }
  if (value['columns'] !== undefined && !isFiniteNumberOrArray(value['columns'])) {
    return false;
  }
  if (value['gap'] !== undefined && !isFiniteNumberOrArray(value['gap'])) {
    return false;
  }
  if (value['paragraphStyle'] !== undefined && !isPlainObject(value['paragraphStyle'])) {
    return false;
  }
  if (value['textStyle'] !== undefined && !isPlainObject(value['textStyle'])) {
    return false;
  }
  const pages = value['pages'];
  if (!Array.isArray(pages)) return false;
  if (options.requireNonEmptyPages === true && pages.length === 0) return false;

  for (const page of pages) {
    if (!isPlainObject(page)) return false;
    if (page['id'] !== undefined && typeof page['id'] !== 'string') return false;
    if (page['width'] !== undefined && !isPositiveFiniteNumber(page['width'])) return false;
    if (page['height'] !== undefined && !isPositiveFiniteNumber(page['height'])) return false;
    if (page['children'] !== undefined && !Array.isArray(page['children'])) return false;
  }
  return true;
};
