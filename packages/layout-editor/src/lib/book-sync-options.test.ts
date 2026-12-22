import { describe, expect, it } from 'vitest';
import type {
  BookSyncCategory,
  BookSyncDriftItem,
  BookSyncDriftResult,
  BookSyncOptions,
  DocumentData,
} from 'layout-element/react';
import {
  BOOK_SYNC_OPTION_ITEMS,
  DEFAULT_BOOK_SYNC_OPTIONS,
  formatBookSyncDriftItems,
  resolveBookSyncSignature,
  resolveEffectiveBookSyncOptions,
  summarizeBookSyncDrift,
} from './book-sync-options';

describe('book-sync-options', () => {
  it('resolveEffectiveBookSyncOptions는 미지정 시 9키 기본값을 채운다', () => {
    expect(resolveEffectiveBookSyncOptions(undefined)).toEqual({
      paragraphStyles: true,
      characterStyles: true,
      colors: true,
      masters: true,
      tocStyles: true,
      crossReferenceFormats: true,
      lists: true,
      footnoteOptions: false,
      endnoteOptions: false,
    });
    expect(DEFAULT_BOOK_SYNC_OPTIONS).toEqual(resolveEffectiveBookSyncOptions(undefined));
  });

  it('resolveEffectiveBookSyncOptions는 저장된 키만 기본값 위에 덮어쓴다', () => {
    expect(
      resolveEffectiveBookSyncOptions({ characterStyles: false, footnoteOptions: true }),
    ).toEqual({
      paragraphStyles: true,
      characterStyles: false,
      colors: true,
      masters: true,
      tocStyles: true,
      crossReferenceFormats: true,
      lists: true,
      footnoteOptions: true,
      endnoteOptions: false,
    });
  });

  it('BOOK_SYNC_OPTION_ITEMS 키 집합은 BookSyncOptions 9키와 동일하고 중복이 없다', () => {
    const keys = BOOK_SYNC_OPTION_ITEMS.map((item) => item.key);
    const expected: readonly (keyof BookSyncOptions)[] = [
      'paragraphStyles',
      'characterStyles',
      'colors',
      'masters',
      'tocStyles',
      'crossReferenceFormats',
      'lists',
      'footnoteOptions',
      'endnoteOptions',
    ];
    expect(keys).toHaveLength(9);
    expect(new Set(keys).size).toBe(9);
    expect(new Set(keys)).toEqual(new Set(expected));
  });

  it('summarizeBookSyncDrift는 drifted 문서만 book 순서대로 요약하고 in-sync 문서는 제외한다', () => {
    const drift: BookSyncDriftResult = {
      sourceDocumentId: 'd1',
      documents: [
        { documentId: 'd2', items: [], counts: { added: 0, updated: 0 } },
        {
          documentId: 'd3',
          items: [
            { category: 'colors', kind: 'updated', key: 'Red' },
            { category: 'paragraphStyles', kind: 'added', key: '제목' },
            { category: 'paragraphStyles', kind: 'updated', key: '본문' },
          ],
          counts: { added: 1, updated: 2 },
        },
        { documentId: 'd4', items: [], counts: { added: 0, updated: 0 } },
      ],
      driftedDocumentIds: ['d3'],
    };
    const summary = summarizeBookSyncDrift(drift, new Map([['d3', '3장']]));
    expect(summary.driftedCount).toBe(1);
    expect(summary.lines).toHaveLength(1);
    expect(summary.lines[0]).toEqual({
      documentId: 'd3',
      documentTitle: '3장',
      added: 1,
      updated: 2,
      categories: ['paragraphStyles', 'colors'],
      items: drift.documents[1]?.items,
    });

    const fallbackSummary = summarizeBookSyncDrift(drift, new Map());
    expect(fallbackSummary.lines[0]?.documentTitle).toBe('d3');
  });

  it('formatBookSyncDriftItems는 카테고리 순서대로 추가/갱신 문구를 만든다', () => {
    const items: readonly BookSyncDriftItem[] = [
      { category: 'colors', kind: 'updated', key: 'Red' },
      { category: 'paragraphStyles', kind: 'added', key: '제목' },
      { category: 'paragraphStyles', kind: 'updated', key: '본문' },
      { category: 'masters', kind: 'added', key: 'B' },
    ];
    expect(formatBookSyncDriftItems(items)).toBe(
      '문단 스타일 추가 1 · 갱신 1 · 색상 갱신 1 · 마스터 페이지 추가 1',
    );
  });

  it('formatBookSyncDriftItems는 모든 9카테고리 라벨을 처리한다', () => {
    const categories: readonly BookSyncCategory[] = [
      'paragraphStyles',
      'characterStyles',
      'colors',
      'masters',
      'tocStyles',
      'crossReferenceFormats',
      'lists',
      'footnoteOptions',
      'endnoteOptions',
    ];
    const items = categories.map<BookSyncDriftItem>((category) => ({
      category,
      kind: 'added',
      key: category,
    }));
    expect(formatBookSyncDriftItems(items)).toBe(
      '문단 스타일 추가 1 · 문자 스타일 추가 1 · 색상 추가 1 · 마스터 페이지 추가 1 · 목차 스타일 추가 1 · 상호참조 형식 추가 1 · 목록 추가 1 · 각주 옵션 추가 1 · 미주 옵션 추가 1',
    );
  });

  it('resolveBookSyncSignature는 동기화 관련 필드만 반영해 지오메트리 편집에 불변이다', () => {
    const makeDoc = (): DocumentData => ({
      id: 'd1',
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }],
      colors: { Red: { c: 0, m: 255, y: 255, k: 0 } },
    });
    const base = makeDoc();
    // 본문 페이지·프레임(동기화와 무관)만 바꿔도 서명은 같다.
    const geometryChanged: DocumentData = {
      ...makeDoc(),
      pages: [{ id: 'p1', width: 210, height: 297, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {} }],
    };
    expect(resolveBookSyncSignature(geometryChanged)).toBe(resolveBookSyncSignature(base));
    // 스타일(동기화 관련)이 바뀌면 서명도 바뀐다.
    const styleChanged: DocumentData = {
      ...makeDoc(),
      styles: [{ name: '본문', textStyle: { fontSize: 8 }, paragraphStyle: {} }],
    };
    expect(resolveBookSyncSignature(styleChanged)).not.toBe(resolveBookSyncSignature(base));
  });
});
