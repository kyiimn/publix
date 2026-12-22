import type {
  BookSyncOptions,
  BookSyncCategory,
  BookSyncDriftItem,
  BookSyncDriftResult,
} from 'layout-element/react';

export type BookSyncOptionKey = keyof BookSyncOptions;
export type BookSyncOptionItem = {
  key: BookSyncOptionKey;
  label: string;
  defaultValue: boolean;
};

export const BOOK_SYNC_OPTION_ITEMS: readonly BookSyncOptionItem[] = [
  { key: 'paragraphStyles', label: '문단 스타일', defaultValue: true },
  { key: 'characterStyles', label: '문자 스타일', defaultValue: true },
  { key: 'colors', label: '색상', defaultValue: true },
  { key: 'masters', label: '마스터 페이지', defaultValue: true },
  { key: 'tocStyles', label: '목차 스타일', defaultValue: true },
  { key: 'crossReferenceFormats', label: '상호참조 형식', defaultValue: true },
  { key: 'lists', label: '목록', defaultValue: true },
  { key: 'footnoteOptions', label: '각주 옵션', defaultValue: false },
  { key: 'endnoteOptions', label: '미주 옵션', defaultValue: false },
] as const;

export const DEFAULT_BOOK_SYNC_OPTIONS: BookSyncOptions = {
  paragraphStyles: true,
  characterStyles: true,
  colors: true,
  masters: true,
  tocStyles: true,
  crossReferenceFormats: true,
  lists: true,
  footnoteOptions: false,
  endnoteOptions: false,
};

export const BOOK_SYNC_CATEGORY_LABELS: Readonly<Record<BookSyncCategory, string>> = {
  paragraphStyles: '문단 스타일',
  characterStyles: '문자 스타일',
  colors: '색상',
  masters: '마스터 페이지',
  tocStyles: '목차 스타일',
  crossReferenceFormats: '상호참조 형식',
  lists: '목록',
  footnoteOptions: '각주 옵션',
  endnoteOptions: '미주 옵션',
};

const BOOK_SYNC_CATEGORY_ORDER = BOOK_SYNC_OPTION_ITEMS.map(
  (item) => item.key,
) as readonly BookSyncCategory[];

/**
 * 저장된 옵션에 기본값을 채워 9키 전부 boolean인 유효 옵션을 만든다.
 */
export const resolveEffectiveBookSyncOptions = (
  saved: BookSyncOptions | undefined,
): BookSyncOptions => {
  const resolved: BookSyncOptions = { ...DEFAULT_BOOK_SYNC_OPTIONS };
  for (const item of BOOK_SYNC_OPTION_ITEMS) {
    const savedValue = saved?.[item.key];
    if (typeof savedValue === 'boolean') resolved[item.key] = savedValue;
  }
  return resolved;
};

export type BookSyncDriftLine = {
  documentId: string;
  documentTitle: string;
  added: number;
  updated: number;
  categories: readonly BookSyncCategory[];
  items: readonly BookSyncDriftItem[];
};

export const summarizeBookSyncDrift = (
  drift: BookSyncDriftResult,
  titleById: ReadonlyMap<string, string>,
): { driftedCount: number; lines: readonly BookSyncDriftLine[] } => {
  const documentById = new Map(
    drift.documents.map((document) => [document.documentId, document]),
  );
  const lines: BookSyncDriftLine[] = [];
  for (const documentId of drift.driftedDocumentIds) {
    const document = documentById.get(documentId);
    if (document === undefined || document.items.length === 0) continue;
    const categories = BOOK_SYNC_CATEGORY_ORDER.filter((category) =>
      document.items.some((item) => item.category === category),
    );
    lines.push({
      documentId,
      documentTitle: titleById.get(documentId) ?? documentId,
      added: document.counts.added,
      updated: document.counts.updated,
      categories,
      items: document.items,
    });
  }
  return { driftedCount: lines.length, lines };
};

/** 드리프트 항목을 UI 문구로 포맷(카테고리 순서 고정). */
export const formatBookSyncDriftItems = (
  items: readonly BookSyncDriftItem[],
): string => {
  const parts: string[] = [];
  for (const category of BOOK_SYNC_CATEGORY_ORDER) {
    const categoryItems = items.filter((item) => item.category === category);
    if (categoryItems.length === 0) continue;
    const added = categoryItems.filter((item) => item.kind === 'added').length;
    const updated = categoryItems.filter((item) => item.kind === 'updated').length;
    const counts: string[] = [];
    if (added > 0) counts.push(`추가 ${added}`);
    if (updated > 0) counts.push(`갱신 ${updated}`);
    parts.push(`${BOOK_SYNC_CATEGORY_LABELS[category]} ${counts.join(' · ')}`);
  }
  return parts.join(' · ');
};
