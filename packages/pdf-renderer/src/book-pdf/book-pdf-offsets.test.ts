import { describe, expect, it } from 'vitest';
import type { BookResolvedNumbering, DocumentData, PageData } from 'layout-element/engine';
import {
  buildBookPdfOffsetTable,
  remapBookPdfLinkAnnotations,
  remapBookPdfOutlines,
} from './book-pdf-offsets.js';

const PAGE_W = 100;
const PAGE_H = 150;

const makePage = (id: string): PageData => ({
  id,
  width: PAGE_W,
  height: PAGE_H,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
  children: [],
});

const makeSpreadDoc = (id: string, pageCount: number, spreadPages: number): DocumentData => ({
  id,
  width: PAGE_W,
  height: PAGE_H,
  columns: 1,
  gap: 0,
  outputMode: 'spreads',
  spreadPages,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
  pages: Array.from({ length: pageCount }, (_, index) => makePage(`${id}-p${index}`)),
});

const makeNumbering = (
  entries: Array<{ id: string; effectivePageNumbers: number[]; trailingBlankPages?: 0 | 1 }>,
): BookResolvedNumbering => {
  const documents = entries.map((entry, index) => ({
    documentId: entry.id,
    documentIndex: index,
    effectivePageNumbers: entry.effectivePageNumbers,
    formattedPageNumbers: entry.effectivePageNumbers.map((n) => String(n)),
    effectiveSections: entry.effectivePageNumbers.map(() => ''),
    chapterNumber: index + 1,
    formattedChapterNumber: String(index + 1),
    trailingBlankPages: entry.trailingBlankPages ?? 0,
    globalPdfPageOffset: 0,
  }));
  return {
    documents,
    totalContentPages: documents.reduce((sum, d) => sum + d.effectivePageNumbers.length, 0),
    totalPdfPages: documents.reduce(
      (sum, d) => sum + d.effectivePageNumbers.length + d.trailingBlankPages,
      0,
    ),
  };
};

const entriesOf = (map: Map<number, number> | undefined): Array<[number, number]> =>
  map === undefined ? [] : [...map.entries()].sort((a, b) => a[0] - b[0]);

describe('book-pdf-offsets — spreads 전역 행 계획', () => {
  it('spreadPages 2: 문서 경계가 같은 전역 행을 공유하면 두 문서의 행 인덱스가 같은 레코드를 가리킨다', () => {
    const docs = new Map<string, DocumentData>([
      ['a', makeSpreadDoc('a', 2, 2)],
      ['b', makeSpreadDoc('b', 2, 2)],
    ]);
    const numbering = makeNumbering([
      { id: 'a', effectivePageNumbers: [1, 2] },
      { id: 'b', effectivePageNumbers: [3, 4] },
    ]);

    const table = buildBookPdfOffsetTable(numbering, docs);

    // 행: [_|1], [2|3](공유), [_|4] → 3레코드
    expect(table.totalCount).toBe(3);
    const a = table.byDocumentId.get('a');
    const b = table.byDocumentId.get('b');
    expect(a?.startOffset).toBe(0);
    expect(a?.emittedCount).toBe(2);
    expect(entriesOf(a?.rowToPdfIndex)).toEqual([[0, 0], [1, 1]]);
    expect(entriesOf(a?.pageToPdfIndex)).toEqual([[0, 0], [1, 1]]);

    expect(b?.startOffset).toBe(1);
    expect(b?.emittedCount).toBe(2);
    expect(entriesOf(b?.rowToPdfIndex)).toEqual([[0, 1], [1, 2]]);
    expect(entriesOf(b?.pageToPdfIndex)).toEqual([[0, 1], [1, 2]]);
  });

  it('spreadPages 3: 빈 페이지가 이전·다음 문서의 경계 행을 잇는 슬롯에 병합된다', () => {
    const docs = new Map<string, DocumentData>([
      ['a', makeSpreadDoc('a', 2, 3)],
      ['b', makeSpreadDoc('b', 3, 3)],
    ]);
    const numbering = makeNumbering([
      { id: 'a', effectivePageNumbers: [1, 2], trailingBlankPages: 1 },
      { id: 'b', effectivePageNumbers: [4, 5, 6] },
    ]);

    const table = buildBookPdfOffsetTable(numbering, docs);

    // 행: [_|_|1], [2|blank3|4](공유), [5|6|_] → 3레코드
    expect(table.totalCount).toBe(3);
    const a = table.byDocumentId.get('a');
    const b = table.byDocumentId.get('b');
    expect(a?.startOffset).toBe(0);
    expect(a?.emittedCount).toBe(2);
    expect(entriesOf(a?.pageToPdfIndex)).toEqual([[0, 0], [1, 1]]);

    expect(b?.startOffset).toBe(1);
    expect(b?.emittedCount).toBe(2);
    expect(entriesOf(b?.rowToPdfIndex)).toEqual([[0, 1], [1, 2]]);
    expect(entriesOf(b?.pageToPdfIndex)).toEqual([[0, 1], [1, 2], [2, 2]]);
  });

  it('spreadPages 1: 자동 빈 페이지는 독립 레코드가 된다', () => {
    const docs = new Map<string, DocumentData>([
      ['a', makeSpreadDoc('a', 3, 1)],
      ['b', makeSpreadDoc('b', 2, 1)],
    ]);
    const numbering = makeNumbering([
      { id: 'a', effectivePageNumbers: [1, 2, 3], trailingBlankPages: 1 },
      { id: 'b', effectivePageNumbers: [5, 6] },
    ]);

    const table = buildBookPdfOffsetTable(numbering, docs);

    expect(table.totalCount).toBe(6);
    const a = table.byDocumentId.get('a');
    const b = table.byDocumentId.get('b');
    expect(a?.emittedCount).toBe(4);
    expect(entriesOf(a?.rowToPdfIndex)).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(entriesOf(a?.pageToPdfIndex)).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(b?.startOffset).toBe(4);
    expect(b?.emittedCount).toBe(2);
    expect(entriesOf(b?.pageToPdfIndex)).toEqual([[0, 4], [1, 5]]);
  });

  it('번호가 재시작(start-at)되는 문서 경계에서는 행을 병합하지 않는다', () => {
    const docs = new Map<string, DocumentData>([
      ['a', makeSpreadDoc('a', 2, 2)],
      ['b', makeSpreadDoc('b', 1, 2)],
    ]);
    const numbering = makeNumbering([
      { id: 'a', effectivePageNumbers: [1, 2] },
      { id: 'b', effectivePageNumbers: [2] },
    ]);

    const table = buildBookPdfOffsetTable(numbering, docs);

    expect(table.totalCount).toBe(3);
    const b = table.byDocumentId.get('b');
    expect(b?.startOffset).toBe(2);
    expect(b?.emittedCount).toBe(1);
    expect(entriesOf(b?.rowToPdfIndex)).toEqual([[0, 2]]);
    expect(entriesOf(b?.pageToPdfIndex)).toEqual([[0, 2]]);
  });
});

describe('book-pdf-offsets — spreads 링크·아웃라인 리매핑', () => {
  const docs = new Map<string, DocumentData>([
    ['a', makeSpreadDoc('a', 2, 2)],
    ['b', makeSpreadDoc('b', 2, 2)],
  ]);
  const numbering = makeNumbering([
    { id: 'a', effectivePageNumbers: [1, 2] },
    { id: 'b', effectivePageNumbers: [3, 4] },
  ]);
  const offsets = buildBookPdfOffsetTable(numbering, docs);
  const rect = { x: 0, y: 0, width: 10, height: 10 };

  it('동일 문서 링크는 로컬 행 인덱스를, 타 문서 링크 타깃은 대상 문서의 페이지 인덱스를 글로벌 레코드로 변환한다', () => {
    const remapped = remapBookPdfLinkAnnotations(
      [
        { sourcePageIndex: 1, targetPageIndex: 0, rectMm: rect },
        { sourcePageIndex: 0, targetPageIndex: 1, targetDocumentId: 'b', rectMm: rect },
        { sourcePageIndex: 1, targetPageIndex: 1, targetDocumentId: 'a', rectMm: rect },
      ],
      offsets,
      'a',
    );
    expect(remapped.map((l) => [l.sourcePageIndex, l.targetPageIndex])).toEqual([
      [1, 0],
      [0, 2],
      [1, 1],
    ]);
  });

  it('아웃라인: 같은 문서 노드는 로컬 행, 타 문서 노드는 대상 문서의 로컬 페이지 인덱스로 매핑한다', () => {
    const remapped = remapBookPdfOutlines(
      [
        { title: 'same-row-1', pageIndex: 1 },
        { title: 'same-explicit-doc', pageIndex: 0, documentId: 'a' },
        { title: 'cross-doc-page-1', pageIndex: 1, documentId: 'b' },
      ],
      offsets,
      'a',
    );
    expect(remapped.map((n) => [n.title, n.pageIndex])).toEqual([
      ['same-row-1', 1],
      ['same-explicit-doc', 0],
      ['cross-doc-page-1', 2],
    ]);
  });

  it('타 문서에서 시작하는 소스 링크도 공유 행의 글로벌 레코드로 변환된다', () => {
    const remapped = remapBookPdfLinkAnnotations(
      [{ sourcePageIndex: 0, targetPageIndex: 1, targetDocumentId: 'a', rectMm: rect }],
      offsets,
      'b',
    );
    expect(remapped.map((l) => [l.sourcePageIndex, l.targetPageIndex])).toEqual([[1, 1]]);
  });
});
