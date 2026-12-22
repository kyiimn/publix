import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOOTNOTE_OPTIONS,
  synchronizeBookDocument,
  type BookData,
  type DocumentData,
  type MasterPageData,
} from 'layout-element/react';
import { runBookPreflight } from './book-preflight';

const makeMaster = (
  id: string,
  prefix: string,
  name: string,
  width: number,
): MasterPageData => ({
  id,
  prefix,
  name,
  pages: [
    {
      id: `${id}-slot`,
      width,
      height: 280,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    },
  ],
});

const makeDoc = (id: string, over: Partial<DocumentData> = {}): DocumentData => ({
  id,
  width: 200,
  height: 280,
  columns: 4,
  gap: 4,
  paragraphStyle: {},
  textStyle: { fontSize: 3.5, fontFamily: 'NotoSans', color: 'K100' },
  colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
  pages: [
    {
      id: `${id}-p1`,
      width: 200,
      height: 280,
      columns: 4,
      gap: 4,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    },
  ],
  ...over,
});

const makeBook = (
  documents: BookData['documents'],
  extra: Partial<BookData> = {},
): BookData => ({
  id: 'book-1',
  name: 'Book',
  documents,
  ...extra,
});

describe('runBookPreflight', () => {
  it('reports book-missing-document for documents that fail to load', async () => {
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1' },
      { id: 'd2', title: 'D2', sourceRef: 'd2' },
    ]);
    const docs = new Map<string, DocumentData>([['d1', makeDoc('d1')]]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(report.issues.some((i) => i.ruleId === 'book-missing-document' && i.severity === 'error')).toBe(true);
    expect(report.issues.find((i) => i.ruleId === 'book-missing-document')?.details?.documentId).toBe('d2');
    expect(report.documents.find((d) => d.documentId === 'd2')?.report).toBeNull();

    const okReport = await runBookPreflight(book, async () => makeDoc('x'));
    expect(okReport.issues.some((i) => i.ruleId === 'book-missing-document')).toBe(false);
  });

  it('reports book-numbering-conflict when start-at creates duplicate formatted page numbers', async () => {
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1', numbering: { pageMode: 'start-at', startPageNumber: 1 } },
      { id: 'd2', title: 'D2', sourceRef: 'd2', numbering: { pageMode: 'start-at', startPageNumber: 1 } },
    ]);
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1')],
      ['d2', makeDoc('d2')],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(report.issues.some((i) => i.ruleId === 'book-numbering-conflict' && i.severity === 'warning')).toBe(true);

    const uniqueBook = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1', numbering: { pageMode: 'start-at', startPageNumber: 1 } },
      { id: 'd2', title: 'D2', sourceRef: 'd2', numbering: { pageMode: 'start-at', startPageNumber: 2 } },
    ]);
    const uniqueReport = await runBookPreflight(uniqueBook, async (id) => docs.get(id) ?? null);
    expect(uniqueReport.issues.some((i) => i.ruleId === 'book-numbering-conflict')).toBe(false);
  });

  it('reports book-cross-ref-broken-external for references to missing documents and not for valid targets', async () => {
    const brokenDoc = makeDoc('d1', {
      crossReferenceFormats: [{ id: 'fmt', name: '페이지', buildingBlocks: [{ type: 'pageNum' }] }],
      crossReferences: [
        {
          id: 'x1',
          destinationType: 'paragraph',
          targetDocumentId: 'missing-doc',
          targetStoryId: 's2',
          targetParagraphIndex: 0,
          formatId: 'fmt',
          lastResolvedText: 'old',
        },
      ],
    });
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1' },
      { id: 'd2', title: 'D2', sourceRef: 'd2' },
    ]);
    const docs = new Map<string, DocumentData>([
      ['d1', brokenDoc],
      ['d2', makeDoc('d2')],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(report.issues.some((i) => i.ruleId === 'book-cross-ref-broken-external' && i.severity === 'error')).toBe(true);

    const validTargetDoc = {
      ...makeDoc('d2'),
      stories: [
        { id: 's2', role: 'body' as const, textFrameIds: ['tf2'], content: '타깃', paragraphs: [{}] },
      ],
      pages: [
        {
          id: 'd2-p1',
          width: 200,
          height: 280,
          columns: 4,
          gap: 4,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              id: 'f2',
              type: 'frame' as const,
              position: 'absolute' as const,
              left: 10,
              top: 10,
              width: 80,
              height: 20,
              children: { type: 'text-frame' as const, id: 'tf2', content: '' },
            },
          ],
        },
      ],
    };
    const validDoc = makeDoc('d1', {
      crossReferenceFormats: [{ id: 'fmt', name: '페이지', buildingBlocks: [{ type: 'pageNum' }] }],
      crossReferences: [
        {
          id: 'x1',
          destinationType: 'paragraph',
          targetDocumentId: 'd2',
          targetStoryId: 's2',
          targetParagraphIndex: 0,
          formatId: 'fmt',
          lastResolvedText: 'old',
        },
      ],
    });
    const validDocs = new Map<string, DocumentData>([
      ['d1', validDoc],
      ['d2', validTargetDoc],
    ]);
    const validReport = await runBookPreflight(book, async (id) => validDocs.get(id) ?? null);
    expect(validReport.issues.some((i) => i.ruleId === 'book-cross-ref-broken-external')).toBe(false);
  });

  it('reports book-style-drift-warning when target styles differ from the style source', async () => {
    const book = makeBook(
      [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      { styleSourceDocumentId: 'd1' },
    );
    const source = makeDoc('d1', { styles: [{ name: '본문', textStyle: { fontSize: 4 } }] });
    const drifted = makeDoc('d2', { styles: [{ name: '본문', textStyle: { fontSize: 3 } }] });
    const docs = new Map<string, DocumentData>([
      ['d1', source],
      ['d2', drifted],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    const drift = report.issues.find((i) => i.ruleId === 'book-style-drift-warning');
    expect(drift?.severity).toBe('info');
    expect(drift?.title).toBe('동기화 불일치');
    expect(drift?.details?.documentId).toBe('d2');
    expect(String(drift?.details?.categories)).toContain('paragraphStyles');
    expect(drift?.message).toContain('D2');

    const same = makeDoc('d2', { styles: [{ name: '본문', textStyle: { fontSize: 4 } }] });
    const sameDocs = new Map<string, DocumentData>([
      ['d1', source],
      ['d2', same],
    ]);
    const sameReport = await runBookPreflight(book, async (id) => sameDocs.get(id) ?? null);
    expect(sameReport.issues.some((i) => i.ruleId === 'book-style-drift-warning')).toBe(false);
  });

  it('reports color and master drift as one book-style-drift-warning per document', async () => {
    const book = makeBook(
      [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      { styleSourceDocumentId: 'd1' },
    );
    const source = makeDoc('d1', {
      styles: [{ name: '본문', textStyle: { fontSize: 4 } }],
      colors: {
        K100: { c: 0, m: 0, y: 0, k: 255 },
        Red: { c: 0, m: 255, y: 255, k: 0 },
      },
      masters: [makeMaster('src-m', 'A', '본문 마스터', 200)],
    });
    const drifted = makeDoc('d2', {
      styles: [{ name: '본문', textStyle: { fontSize: 3 } }],
      colors: {
        K100: { c: 0, m: 0, y: 0, k: 255 },
        Red: { c: 0, m: 0, y: 0, k: 100 },
      },
      masters: [makeMaster('tgt-m', 'A', '본문 마스터', 100)],
    });
    const docs = new Map<string, DocumentData>([
      ['d1', source],
      ['d2', drifted],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    const driftIssues = report.issues.filter((i) => i.ruleId === 'book-style-drift-warning');
    expect(driftIssues).toHaveLength(1);
    expect(driftIssues[0]?.id).toBe('book-style-drift:d2');
    expect(String(driftIssues[0]?.details?.categories)).toContain('paragraphStyles');
    expect(String(driftIssues[0]?.details?.categories)).toContain('colors');
    expect(String(driftIssues[0]?.details?.categories)).toContain('masters');
    expect(driftIssues[0]?.details?.updated).toBe(3);
  });

  it('respects syncOptions and footnote opt-in in drift reporting', async () => {
    const makeDriftBook = (syncOptions?: BookData['syncOptions']): BookData =>
      makeBook(
        [
          { id: 'd1', title: 'D1', sourceRef: 'd1' },
          { id: 'd2', title: 'D2', sourceRef: 'd2' },
        ],
        {
          styleSourceDocumentId: 'd1',
          ...(syncOptions !== undefined && { syncOptions }),
        },
      );
    const source = makeDoc('d1', {
      colors: { Red: { c: 0, m: 255, y: 255, k: 0 } },
      footnoteOptions: { ...DEFAULT_FOOTNOTE_OPTIONS, startAt: 1 },
    });
    const target = makeDoc('d2', {
      colors: { Red: { c: 0, m: 0, y: 0, k: 100 } },
      footnoteOptions: { ...DEFAULT_FOOTNOTE_OPTIONS, startAt: 2 },
    });
    const docs = new Map<string, DocumentData>([
      ['d1', source],
      ['d2', target],
    ]);

    const colorsDisabled = await runBookPreflight(
      makeDriftBook({ colors: false }),
      async (id) => docs.get(id) ?? null,
    );
    expect(
      colorsDisabled.issues.some((i) => i.ruleId === 'book-style-drift-warning'),
    ).toBe(false);

    const defaultReport = await runBookPreflight(
      makeDriftBook(),
      async (id) => docs.get(id) ?? null,
    );
    const defaultDrift = defaultReport.issues.find(
      (i) => i.ruleId === 'book-style-drift-warning',
    );
    expect(String(defaultDrift?.details?.categories)).toContain('colors');
    expect(String(defaultDrift?.details?.categories)).not.toContain('footnoteOptions');

    const footnoteReport = await runBookPreflight(
      makeDriftBook({ footnoteOptions: true }),
      async (id) => docs.get(id) ?? null,
    );
    const footnoteDrift = footnoteReport.issues.find(
      (i) => i.ruleId === 'book-style-drift-warning',
    );
    expect(String(footnoteDrift?.details?.categories)).toContain('footnoteOptions');
  });

  it('reports no drift immediately after synchronization with preserved master ids', async () => {
    const book = makeBook(
      [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      { styleSourceDocumentId: 'd1' },
    );
    const source = makeDoc('d1', {
      styles: [{ name: '본문', textStyle: { fontSize: 4 } }],
      colors: { Red: { c: 0, m: 255, y: 255, k: 0 } },
      masters: [
        makeMaster('src-m-a', 'A', '본문 마스터', 200),
        {
          ...makeMaster('src-m-b', 'B', '챕터 마스터', 200),
          basedOnMasterId: 'src-m-a',
        },
      ],
    });
    const target = makeDoc('d2', {
      styles: [{ name: '본문', textStyle: { fontSize: 3 } }],
      colors: { Red: { c: 0, m: 0, y: 0, k: 100 } },
      masters: [makeMaster('tgt-m-a', 'A', '본문 마스터', 100)],
    });
    const { document: synced } = synchronizeBookDocument(source, target, {});
    const docs = new Map<string, DocumentData>([
      ['d1', source],
      ['d2', synced],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(
      report.issues.some((i) => i.ruleId === 'book-style-drift-warning'),
    ).toBe(false);
  });

  it('aggregates per-document preflight counts accurately', async () => {
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1' },
      { id: 'd2', title: 'D2', sourceRef: 'd2' },
    ]);
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1')],
      ['d2', makeDoc('d2')],
    ]);
    const report = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(report.documents).toHaveLength(2);
    for (const docReport of report.documents) {
      expect(docReport.report).not.toBeNull();
      const docCounts = docReport.report!.counts;
      expect(docCounts.error).toBe(docReport.report!.issues.filter((i) => i.severity === 'error').length);
      expect(docCounts.warning).toBe(docReport.report!.issues.filter((i) => i.severity === 'warning').length);
      expect(docCounts.info).toBe(docReport.report!.issues.filter((i) => i.severity === 'info').length);
      expect(docReport.report!.passed).toBe(docCounts.error === 0);
    }
    expect(report.counts.error).toBe(report.issues.filter((i) => i.severity === 'error').length);
    expect(report.counts.warning).toBe(report.issues.filter((i) => i.severity === 'warning').length);
    expect(report.counts.info).toBe(report.issues.filter((i) => i.severity === 'info').length);
    expect(report.counts.passed).toBe(report.counts.error === 0);
  });

  it('reports book-spine-width (info) from print spec using @publix/dto calcSpineWidthMm', async () => {
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1' },
      { id: 'd2', title: 'D2', sourceRef: 'd2' },
      { id: 'd3', title: 'D3', sourceRef: 'd3' },
    ]);
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1')],
      ['d2', makeDoc('d2')],
      ['d3', makeDoc('d3')],
    ]);
    const report = await runBookPreflight(
      book,
      async (id) => docs.get(id) ?? null,
      undefined,
      { bindingType: 'PERFECT', paperThicknessMm: 0.1, boardThicknessMm: null },
    );
    const spine = report.issues.find((i) => i.ruleId === 'book-spine-width');
    // totalPdfPages 3 → (3/2) * 0.1 = 0.15mm
    expect(spine?.severity).toBe('info');
    expect(spine?.details?.totalPdfPages).toBe(3);
    expect(spine?.details?.spineWidthMm).toBeCloseTo(0.15);
  });

  it('reports book-saddle-stitch-count (warning) only for non-multiple-of-4 saddle-stitch books', async () => {
    const book = makeBook([
      { id: 'd1', title: 'D1', sourceRef: 'd1' },
      { id: 'd2', title: 'D2', sourceRef: 'd2' },
      { id: 'd3', title: 'D3', sourceRef: 'd3' },
    ]);
    const docs = new Map<string, DocumentData>([
      ['d1', makeDoc('d1')],
      ['d2', makeDoc('d2')],
      ['d3', makeDoc('d3')],
    ]);
    const nonCompliant = await runBookPreflight(
      book,
      async (id) => docs.get(id) ?? null,
      undefined,
      { bindingType: 'SADDLE_STITCH', paperThicknessMm: 0.1, boardThicknessMm: null },
    );
    expect(nonCompliant.issues.some((i) => i.ruleId === 'book-saddle-stitch-count' && i.severity === 'warning')).toBe(true);

    // paperThicknessMm가 없어도(null) 중철 4배수 위반 경고는 실행되어야 한다.
    const withoutThickness = await runBookPreflight(
      book,
      async (id) => docs.get(id) ?? null,
      undefined,
      { bindingType: 'SADDLE_STITCH', paperThicknessMm: null, boardThicknessMm: null },
    );
    expect(withoutThickness.issues.some((i) => i.ruleId === 'book-saddle-stitch-count' && i.severity === 'warning')).toBe(true);
    expect(withoutThickness.issues.some((i) => i.ruleId === 'book-spine-width')).toBe(false);

    // 4페이지 북(중철 4배수 충족)이면 경고 없음
    const fourPageDoc = makeDoc('d4', {
      pages: ['a', 'b', 'c', 'd'].map((p) => ({
        id: `d4-${p}`,
        width: 200,
        height: 280,
        columns: 4,
        gap: 4,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      })),
    });
    const compliantBook = makeBook([{ id: 'd4', title: 'D4', sourceRef: 'd4' }]);
    const compliant = await runBookPreflight(
      compliantBook,
      async () => fourPageDoc,
      undefined,
      { bindingType: 'SADDLE_STITCH', paperThicknessMm: 0.1, boardThicknessMm: null },
    );
    expect(compliant.issues.some((i) => i.ruleId === 'book-saddle-stitch-count')).toBe(false);

    // printSpec 미지정 시 두 규칙 모두 미실행
    const noSpec = await runBookPreflight(book, async (id) => docs.get(id) ?? null);
    expect(noSpec.issues.some((i) => i.ruleId === 'book-spine-width')).toBe(false);
    expect(noSpec.issues.some((i) => i.ruleId === 'book-saddle-stitch-count')).toBe(false);

    // 0페이지 북은 printSpec이 있어도 책등·중철 규칙을 방출하지 않는다
    const emptyDoc = makeDoc('d0', { pages: [] });
    const emptyBook = makeBook([{ id: 'd0', title: 'Empty', sourceRef: 'd0' }]);
    const emptyReport = await runBookPreflight(
      emptyBook,
      async () => emptyDoc,
      undefined,
      { bindingType: 'SADDLE_STITCH', paperThicknessMm: 0.1, boardThicknessMm: 2 },
    );
    expect(emptyReport.issues.some((i) => i.ruleId === 'book-spine-width')).toBe(false);
    expect(emptyReport.issues.some((i) => i.ruleId === 'book-saddle-stitch-count')).toBe(false);
  });
});
