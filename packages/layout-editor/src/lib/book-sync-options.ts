import type {
  BookSyncOptions,
  BookSyncCategory,
  BookSyncDriftItem,
  BookSyncDriftResult,
  DocumentData,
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

export const DEFAULT_BOOK_SYNC_OPTIONS: BookSyncOptions = Object.fromEntries(
  BOOK_SYNC_OPTION_ITEMS.map((item) => [item.key, item.defaultValue]),
) as BookSyncOptions;

export const BOOK_SYNC_CATEGORY_LABELS: Readonly<Record<BookSyncCategory, string>> =
  Object.fromEntries(
    BOOK_SYNC_OPTION_ITEMS.map((item) => [item.key, item.label]),
  ) as Record<BookSyncCategory, string>;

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

/**
 * 문서의 동기화 관련 필드만 추려 안정 서명 문자열을 만든다.
 *
 * `detectBookSyncDrift`가 비교하는 카테고리(스타일·색상·마스터·목차 스타일·상호참조
 * 형식·목록·각주/미주 옵션)만 직렬화하므로, 본문 프레임·페이지·텍스트 등 동기화와
 * 무관한 편집으로는 서명이 바뀌지 않는다. 배지의 반응적 재계산 트리거로 사용해
 * 지오메트리 전용 편집에서 불필요한 `detectBookSyncDrift`(구조 복제) 호출을 막는다.
 *
 * @param doc - 활성 문서 데이터
 * @returns 동기화 관련 필드의 JSON 서명 (직렬화 순서 고정)
 * @throws 없음
 * @example
 * ```ts
 * resolveBookSyncSignature(doc); // '[[...styles],[...colors],...]'
 * ```
 */
export const resolveBookSyncSignature = (doc: DocumentData): string =>
  JSON.stringify([
    doc.styles,
    doc.colors,
    doc.masters,
    doc.tocStyles,
    doc.crossReferenceFormats,
    doc.lists,
    doc.footnoteOptions,
    doc.endnoteOptions,
  ]);
