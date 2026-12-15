import type { DocumentData } from 'layout-element/react';

export const NONE_STYLE_VALUE = '__none__';

export type IndexStyleItem = { value: string; label: string };

export const toOptionalStyleName = (value: string): string | undefined =>
  value === NONE_STYLE_VALUE || value.length === 0 ? undefined : value;

export const getDocumentStyleItems = (
  pageData: DocumentData | undefined,
  kind: 'paragraph' | 'character',
  options?: { includeNone?: boolean; noneLabel?: string },
): IndexStyleItem[] => {
  const names = (pageData?.styles ?? [])
    .filter((s) => (kind === 'character' ? s.type === 'character' : s.type !== 'character'))
    .map((s) => s.name);
  const items = names.map((name) => ({ value: name, label: name }));
  if (options?.includeNone) {
    return [{ value: NONE_STYLE_VALUE, label: options.noneLabel ?? '없음 (기본)' }, ...items];
  }
  return items;
};
