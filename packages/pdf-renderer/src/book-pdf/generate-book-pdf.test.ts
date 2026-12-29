import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import {
  generateOrUpdateBookToc,
  refreshBookCrossReferences,
  type BookData,
  type DocumentData,
  type FrameData,
  type PageData,
  type TextInlineData,
} from 'layout-element/engine';

const execFileAsync = promisify(execFile);

const extractTextViaGhostscript = async (pdfPath: string): Promise<string> => {
  const txtPath = `${pdfPath}.txt`;
  await execFileAsync('gs', ['-sDEVICE=txtwrite', '-o', txtPath, pdfPath]);
  const text = fs.readFileSync(txtPath, 'utf-8');
  return text.replace(/\s+/g, '');
};

type StoryData = NonNullable<DocumentData['stories']>[number];
type TocStyleDefinition = NonNullable<DocumentData['tocStyles']>[number];
type CrossReferenceFormatData = NonNullable<DocumentData['crossReferenceFormats']>[number];
import type { BookDataSourceAdapter, PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import { createLocalFileBookDataSourceAdapter } from '../adapters/local-file-book-data-source.adapter.js';
import { generateBookPdf } from './generate-book-pdf.js';

const FONT_TTF_PATH = path.resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY = {
  family: 'Myoungjo',
  base64Data: fs.readFileSync(FONT_TTF_PATH).toString('base64'),
};
const COLOR_SET = { K100: { c: 0, m: 0, y: 0, k: 255 } };

const PAGE_W = 100;
const PAGE_H = 150;

const makePage = (id: string, children: FrameData[]): PageData => ({
  id,
  width: PAGE_W,
  height: PAGE_H,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  children,
});

const textFrame = (
  frameId: string,
  textFrameId: string,
  content: string | (string | TextInlineData)[],
  styleName?: string,
): FrameData => ({
  id: frameId,
  type: 'frame',
  position: 'absolute',
  left: 10,
  top: 10,
  width: 80,
  height: 30,
  children: {
    type: 'text-frame',
    id: textFrameId,
    content,
    ...(styleName !== undefined && { styleName }),
  },
});

const tocStyle: TocStyleDefinition = {
  id: 'toc-book',
  name: '북 목차',
  title: '목차',
  titleStyleName: 'H1',
  includeBookDocuments: true,
  createPdfBookmarks: true,
  entries: [{ sourceStyleName: 'H1', level: 1, pageNumberPosition: 'after', betweenEntryAndNumber: '\t' }],
};

const xrefFormat: CrossReferenceFormatData = {
  id: 'fmt-page',
  name: '페이지',
  buildingBlocks: [{ type: 'pageNum' }],
};

const headingStory = (id: string, heading: string, frameId: string): StoryData => ({
  id,
  role: 'body',
  textFrameIds: [frameId],
  content: heading,
  paragraphs: [{ styleName: 'H1' }],
});

const buildBookDocs = (): { book: BookData; docs: Map<string, DocumentData> } => {
  const preface: DocumentData = {
    id: 'preface',
    width: PAGE_W,
    height: PAGE_H,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
    colors: COLOR_SET,
    styles: [{ name: 'H1', type: 'paragraph', textStyle: { fontSize: 6, fontWeight: 700 } }],
    tocStyles: [tocStyle],
    stories: [headingStory('s-preface', '서문', 'tf-preface-head')],
    pages: [
      makePage('preface-p0', [
        textFrame('f-preface-head', 'tf-preface-head', ''),
        textFrame('f-toc', 'tf-toc', ''),
      ]),
      makePage('preface-p1', []),
    ],
  };

  const ch1: DocumentData = {
    id: 'ch1',
    width: PAGE_W,
    height: PAGE_H,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
    colors: COLOR_SET,
    styles: [{ name: 'H1', type: 'paragraph', textStyle: { fontSize: 6, fontWeight: 700 } }],
    stories: [headingStory('s-ch1', '제1장', 'tf-ch1-head')],
    crossReferenceFormats: [xrefFormat],
    crossReferences: [
      {
        id: 'xref-1',
        destinationType: 'paragraph',
        targetDocumentId: 'ch2',
        targetStoryId: 's-ch2',
        targetParagraphIndex: 0,
        formatId: 'fmt-page',
        lastResolvedText: 'REF',
      },
    ],
    pages: [
      makePage('ch1-p0', [
        textFrame('f-ch1-head', 'tf-ch1-head', ''),
        textFrame('f-ch1-ref', 'tf-ch1-ref', [
          '참조 ',
          { content: 'REF', crossReferenceId: 'xref-1' },
        ]),
      ]),
      makePage('ch1-p1', []),
      makePage('ch1-p2', []),
    ],
  };

  const ch2: DocumentData = {
    id: 'ch2',
    width: PAGE_W,
    height: PAGE_H,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
    colors: COLOR_SET,
    styles: [{ name: 'H1', type: 'paragraph', textStyle: { fontSize: 6, fontWeight: 700 } }],
    stories: [headingStory('s-ch2', '제2장', 'tf-ch2-head')],
    pages: [
      makePage('ch2-p0', [textFrame('f-ch2-head', 'tf-ch2-head', '')]),
      makePage('ch2-p1', []),
      makePage('ch2-p2', []),
    ],
  };

  const book: BookData = {
    id: 'book-1',
    name: '테스트 북',
    documents: [
      {
        id: 'preface',
        title: '서문',
        sourceRef: 'preface',
        numbering: { pageMode: 'start-at', startPageNumber: 1, pageNumberFormat: 'lower-roman' },
      },
      { id: 'ch1', title: '제1장', sourceRef: 'ch1', numbering: { pageMode: 'start-at', startPageNumber: 1 } },
      { id: 'ch2', title: '제2장', sourceRef: 'ch2' },
    ],
    styleSourceDocumentId: 'ch1',
    numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
  };

  const docs = new Map<string, DocumentData>([
    ['preface', preface],
    ['ch1', ch1],
    ['ch2', ch2],
  ]);

  const tocGenerated = generateOrUpdateBookToc(book, docs, 'toc-book', 'preface', 'tf-toc');
  if (tocGenerated === null) throw new Error('book toc generation failed');
  for (const [id, doc] of tocGenerated.documents) docs.set(id, doc);

  const xrefRefreshed = refreshBookCrossReferences(book, docs);
  for (const [id, doc] of xrefRefreshed) docs.set(id, doc);

  return { book, docs };
};

const createProvider = (): PdfResourceProvider => ({
  loadFonts: async () => [FONT_ENTRY],
  loadColors: async () => COLOR_SET,
  resolveWorkImage: async () => null,
  resolveOriginalImage: async () => null,
});

type PdfLinkPair = { source: number; target: number };

const readPdfLinks = async (filePath: string): Promise<{ pageCount: number; links: PdfLinkPair[]; outlines: { title: string; page: number }[] }> => {
  const pdfDoc = await PDFDocument.load(fs.readFileSync(filePath));
  const pageRefs = pdfDoc.getPages().map((p) => p.ref);
  const pageIndexOf = (ref: unknown): number => pageRefs.findIndex((r) => r === ref);
  const links: PdfLinkPair[] = [];
  for (let i = 0; i < pdfDoc.getPageCount(); i++) {
    const annots = pdfDoc.getPage(i).node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let a = 0; a < annots.size(); a++) {
      const annot = pdfDoc.context.lookup(annots.get(a), PDFDict);
      const action = annot.lookup(PDFName.of('A'), PDFDict);
      if (action.get(PDFName.of('S')) !== PDFName.of('GoTo')) continue;
      const dest = action.lookup(PDFName.of('D'), PDFArray);
      links.push({ source: i, target: pageIndexOf(dest.get(0)) });
    }
  }
  const outlines: { title: string; page: number }[] = [];
  const outlinesRef = pdfDoc.catalog.get(PDFName.of('Outlines'));
  if (outlinesRef !== undefined) {
    const outlinesDict = pdfDoc.context.lookup(outlinesRef, PDFDict);
    let itemRef = outlinesDict.get(PDFName.of('First'));
    while (itemRef !== undefined) {
      const item = pdfDoc.context.lookup(itemRef, PDFDict);
      const title = (item.get(PDFName.of('Title')) as PDFHexString).decodeText();
      const dest = item.lookup(PDFName.of('Dest'), PDFArray);
      outlines.push({ title, page: pageIndexOf(dest.get(0)) });
      itemRef = item.get(PDFName.of('Next'));
    }
  }
  return { pageCount: pdfDoc.getPageCount(), links, outlines };
};

const readPdfPageWidthsMm = async (filePath: string): Promise<number[]> => {
  const pdfDoc = await PDFDocument.load(fs.readFileSync(filePath));
  return pdfDoc.getPages().map((page) => page.getMediaBox().width / (72 / 25.4));
};

const makeSpreadDoc = (id: string, pageCount: number, spreadPages: number): DocumentData => ({
  id,
  width: PAGE_W,
  height: PAGE_H,
  columns: 1,
  gap: 0,
  outputMode: 'spreads',
  spreadPages,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  pages: Array.from({ length: pageCount }, (_, i) => makePage(`${id}-p${i}`, [])),
});

const runSpreadBook = async (
  docSpecs: Array<{
    id: string;
    pages: number;
    spreadPages: number;
    numbering?: BookData['documents'][number]['numbering'];
  }>,
  numberingOptions: BookData['numberingOptions'],
): Promise<{ totalPdfPages: number; pageCount: number; widthsMm: number[] }> => {
  const docs = new Map<string, DocumentData>();
  for (const spec of docSpecs) {
    docs.set(spec.id, makeSpreadDoc(spec.id, spec.pages, spec.spreadPages));
  }
  const book: BookData = {
    id: 'book-spread-test',
    name: '스프레드 북',
    documents: docSpecs.map((spec) => ({
      id: spec.id,
      title: spec.id.toUpperCase(),
      sourceRef: spec.id,
      ...(spec.numbering !== undefined && { numbering: spec.numbering }),
    })),
    ...(numberingOptions !== undefined && { numberingOptions }),
  };
  const dataSource: BookDataSourceAdapter = {
    loadBook: async () => book,
    loadDocument: async (entry) => docs.get(entry.id) ?? null,
  };
  const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
  const parsed = await readPdfLinks(result.pdfPath);
  const widthsMm = await readPdfPageWidthsMm(result.pdfPath);
  return { totalPdfPages: result.totalPdfPages, pageCount: parsed.pageCount, widthsMm };
};

const tmpDirs: string[] = [];
const createTmpDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'book-pdf-test-'));
  tmpDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('generateBookPdf — 북 통합 PDF', () => {
  it('3문서 북(서문 로마자 + 1장 + 2장, odd+blank)을 단일 PDF로 생성하고 링크·아웃라인을 보존한다', async () => {
    const { book, docs } = buildBookDocs();
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    const progress: number[] = [];

    const result = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      onProgress: (p) => progress.push(p.percent),
    });

    // 빈 페이지 포함: preface 2 + ch1 3 + blank 1 + ch2 3 = 9
    expect(result.totalPdfPages).toBe(9);
    expect(result.bytes).toBeGreaterThan(0);
    expect(progress.at(-1)).toBe(100);

    const parsed = await readPdfLinks(result.pdfPath);
    expect(parsed.pageCount).toBe(9);

    // 문서 1(preface p0) → 문서 3(ch2 p6) TOC 링크 + 문서 2(ch1 p2) → 문서 3(ch2 p6) 외부 상호참조 링크
    expect(parsed.links).toEqual(
      expect.arrayContaining([
        { source: 0, target: 0 },
        { source: 0, target: 2 },
        { source: 0, target: 6 },
        { source: 2, target: 6 },
      ]),
    );
    expect(parsed.links).toHaveLength(4);
    expect(parsed.outlines).toEqual([
      { title: '서문', page: 0 },
      { title: '제1장', page: 2 },
      { title: '제2장', page: 6 },
    ]);
  });

  it('저장소 중립 교차 테스트: LocalFileBookDataSourceAdapter(.pubxbook)가 동일한 페이지 수·링크·아웃라인을 산출한다', async () => {
    const { book, docs } = buildBookDocs();
    const memoryAdapter: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    const memoryResult = await generateBookPdf({ dataSource: memoryAdapter, resourceProvider: createProvider() });
    const memoryParsed = await readPdfLinks(memoryResult.pdfPath);

    const dir = createTmpDir();
    const bookDir = path.join(dir, 'my-book');
    fs.mkdirSync(path.join(bookDir, 'chapters'), { recursive: true });
    const fileBook: BookData = {
      ...book,
      documents: book.documents.map((d) => ({
        ...d,
        sourceRef: `chapters/${d.id}.json`,
      })),
    };
    for (const [id, doc] of docs) {
      fs.writeFileSync(path.join(bookDir, 'chapters', `${id}.json`), JSON.stringify(doc), 'utf-8');
    }
    const manifestPath = path.join(bookDir, 'my-book.pubxbook');
    fs.writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, book: fileBook }), 'utf-8');

    const fileAdapter = createLocalFileBookDataSourceAdapter(manifestPath);
    const fileResult = await generateBookPdf({ dataSource: fileAdapter, resourceProvider: createProvider() });
    const fileParsed = await readPdfLinks(fileResult.pdfPath);

    expect(fileResult.totalPdfPages).toBe(memoryResult.totalPdfPages);
    expect(fileParsed.pageCount).toBe(memoryParsed.pageCount);
    expect(fileParsed.links).toEqual(memoryParsed.links);
    expect(fileParsed.outlines).toEqual(memoryParsed.outlines);
  });

  it('수동 편집된 TOC 스토리를 그대로 렌더링하고 아웃라인에 반영한다 — PDF-gen은 문서를 처리하지 않는다', async () => {
    const { book, docs } = buildBookDocs();
    const editedDocs = new Map<string, DocumentData>();
    for (const [id, doc] of docs) {
      if (id === 'preface') {
        const editedStories = (doc.stories ?? []).map((story) =>
          story.role === 'toc'
            ? { ...story, content: '목차\nEDITED-1\t1\nEDITED-2\t2\nEDITED-3\t3' }
            : story,
        );
        editedDocs.set(id, { ...doc, stories: editedStories });
      } else {
        editedDocs.set(id, doc);
      }
    }
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => editedDocs.get(entry.id) ?? null,
    };
    const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
    const parsed = await readPdfLinks(result.pdfPath);
    expect(parsed.pageCount).toBe(9);
    expect(parsed.outlines.map((entry) => entry.title)).toEqual([
      'EDITED-1',
      'EDITED-2',
      'EDITED-3',
    ]);
    expect(parsed.links).toHaveLength(4);
  });

  it('resolveSafeRelativePath는 안전한 상대경로만 허용한다', async () => {
    const { resolveSafeRelativePath } = await import('@publix/core');
    expect(resolveSafeRelativePath('chapters/01.pubx')).toBe('chapters/01.pubx');
    expect(() => resolveSafeRelativePath('../secret.json')).toThrow();
    expect(() => resolveSafeRelativePath('/etc/passwd')).toThrow();
    expect(() => resolveSafeRelativePath('C:\\a.pubx')).toThrow();
  });

  it('spreads 모드: next-odd 자동 빈 페이지는 독립 행이 아니라 다음 문서 첫 스프레드에 병합된다', async () => {
    const spreadDoc = (id: string, pageCount: number): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      outputMode: 'spreads',
      spreadPages: 2,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: COLOR_SET,
      pages: Array.from({ length: pageCount }, (_, i) => makePage(`${id}-p${i}`, [])),
    });
    const docs = new Map<string, DocumentData>([
      ['a', spreadDoc('a', 3)],
      ['b', spreadDoc('b', 3)],
    ]);
    const book: BookData = {
      id: 'book-spreads',
      name: '스프레드 북',
      documents: [
        { id: 'a', title: 'A', sourceRef: 'a' },
        { id: 'b', title: 'B', sourceRef: 'b' },
      ],
      numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
    const parsed = await readPdfLinks(result.pdfPath);

    // 문서 A(3면) = 2행, 문서 B(3면) = 2행. 빈 페이지(짝수 verso)는 B의 첫 행에
    // 병합되므로 독립 행(별도 PDF 페이지)이 생기지 않는다 → 총 4행.
    expect(result.totalPdfPages).toBe(4);
    expect(parsed.pageCount).toBe(4);
  });

  it('spreads 모드: next-even 자동 빈 페이지는 이전 문서 마지막 스프레드 오른쪽 슬롯에 병합된다', async () => {
    const spreadDoc = (id: string, pageCount: number): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      outputMode: 'spreads',
      spreadPages: 2,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: COLOR_SET,
      pages: Array.from({ length: pageCount }, (_, i) => makePage(`${id}-p${i}`, [])),
    });
    const docs = new Map<string, DocumentData>([
      ['a', spreadDoc('a', 4)],
      ['b', spreadDoc('b', 4)],
    ]);
    const book: BookData = {
      id: 'book-spreads-even',
      name: '스프레드 북(짝수)',
      documents: [
        { id: 'a', title: 'A', sourceRef: 'a' },
        { id: 'b', title: 'B', sourceRef: 'b' },
      ],
      numberingOptions: { pageOrder: 'continue-on-next-even', insertBlankPage: true },
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
    const parsed = await readPdfLinks(result.pdfPath);

    // 문서 A [1..4] = 3행([_|1],[2|3],[4|_]). 빈 페이지 5(홀수 recto)는 A의 마지막 행
    // 오른쪽 슬롯에 병합([4|5]). 문서 B는 전역 [6..9] — 짝수(6, verso) 시작이라
    // [6|7],[8|9]의 2행(전역 홀짝 주입). 총 5행.
    expect(result.totalPdfPages).toBe(5);
    expect(parsed.pageCount).toBe(5);
  });

  it('spreads 모드: continue-from-previous 북에서 전역 짝수(verso) 시작 문서는 좌측 슬롯부터 행을 채운다', async () => {
    const spreadDoc = (id: string, pageCount: number): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      outputMode: 'spreads',
      spreadPages: 2,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: COLOR_SET,
      pages: Array.from({ length: pageCount }, (_, i) => makePage(`${id}-p${i}`, [])),
    });
    const docs = new Map<string, DocumentData>([
      ['a', spreadDoc('a', 3)],
      ['b', spreadDoc('b', 2)],
    ]);
    const book: BookData = {
      id: 'book-spreads-continue',
      name: '스프레드 북(연속)',
      documents: [
        { id: 'a', title: 'A', sourceRef: 'a' },
        { id: 'b', title: 'B', sourceRef: 'b' },
      ],
      numberingOptions: { pageOrder: 'continue-from-previous' },
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
    const parsed = await readPdfLinks(result.pdfPath);

    // 문서 A [1..3] = 2행([_|1],[2|3]). 문서 B는 전역 [4,5] — 짝수(4, verso) 시작이라
    // 첫 행이 [4|5]로 완전히 차서 1행. 지역 번호(1,2)였다면 [_|1],[2|_]의 2행이 되어
    // 총 4행이 된다 → 3행이 전역 홀짝 단일 소스의 증거다.
    expect(result.totalPdfPages).toBe(3);
    expect(parsed.pageCount).toBe(3);
  });

  it('spreads 모드: continue-from-previous에서 문서 경계가 같은 전역 행을 공유하면 하나의 스프레드로 병합된다', async () => {
    const run = await runSpreadBook(
      [
        { id: 'a', pages: 2, spreadPages: 2 },
        { id: 'b', pages: 2, spreadPages: 2 },
      ],
      { pageOrder: 'continue-from-previous' },
    );

    // A=[1,2], B=[3,4] → [_|1], [2|3](문서 경계 공유 행), [_|4] = 3행.
    expect(run.totalPdfPages).toBe(3);
    expect(run.pageCount).toBe(3);
    expect(run.widthsMm.map((w) => Math.round(w))).toEqual([200, 200, 100]);
  });

  it('spreads 모드: spreadPages 3에서 빈 페이지가 이전·다음 문서 경계 행의 빈 슬롯에 병합된다', async () => {
    const run = await runSpreadBook(
      [
        { id: 'a', pages: 2, spreadPages: 3 },
        { id: 'b', pages: 3, spreadPages: 3 },
      ],
      { pageOrder: 'continue-on-next-even', insertBlankPage: true },
    );

    // A=[1,2], 빈=3, B=[4,5,6] → [_|_|1], [2|blank3|4], [5|6|_] = 3행.
    expect(run.totalPdfPages).toBe(3);
    expect(run.pageCount).toBe(3);
    expect(run.widthsMm.map((w) => Math.round(w))).toEqual([300, 300, 200]);
  });

  it('spreads 모드: spreadPages 4에서 빈 페이지가 공유 행에 병합되고 행 폭이 4면 폭을 유지한다', async () => {
    const run = await runSpreadBook(
      [
        { id: 'a', pages: 3, spreadPages: 4 },
        { id: 'b', pages: 5, spreadPages: 4 },
      ],
      { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
    );

    // A=[1,2,3], 빈=4, B=[5,6,7,8,9] → [_|_|_|1], [2|3|blank4|5], [6|7|8|9] = 3행.
    expect(run.totalPdfPages).toBe(3);
    expect(run.pageCount).toBe(3);
    expect(run.widthsMm.map((w) => Math.round(w))).toEqual([400, 400, 400]);
  });

  it('spreads 모드: spreadPages 1에서는 자동 빈 페이지가 독립 행이 된다', async () => {
    const run = await runSpreadBook(
      [
        { id: 'a', pages: 3, spreadPages: 1 },
        { id: 'b', pages: 2, spreadPages: 1 },
      ],
      { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
    );

    // A=[1,2,3], 빈=4, B=[5,6] → 6개 단면 행(빈 페이지 포함).
    expect(run.totalPdfPages).toBe(6);
    expect(run.pageCount).toBe(6);
    expect(run.widthsMm.map((w) => Math.round(w))).toEqual([100, 100, 100, 100, 100, 100]);
  });

  it('spreads 모드: start-at으로 번호가 재시작되는 문서 경계에서는 행을 병합하지 않는다', async () => {
    const run = await runSpreadBook(
      [
        { id: 'a', pages: 2, spreadPages: 2 },
        {
          id: 'b',
          pages: 1,
          spreadPages: 2,
          numbering: { pageMode: 'start-at', startPageNumber: 2 },
        },
      ],
      { pageOrder: 'continue-from-previous' },
    );

    // A=[1,2] → [_|1],[2|_]; B=[2](재시작) → [_|2] = 3행(경계 병합 없음).
    expect(run.totalPdfPages).toBe(3);
    expect(run.pageCount).toBe(3);
    expect(run.widthsMm.map((w) => Math.round(w))).toEqual([200, 100, 100]);
  });

  it('spreads 모드: 북 TOC·상호참조 링크와 아웃라인이 전역 스프레드 레코드(빈 페이지 병합 행 포함)로 리매핑된다', async () => {
    const { book, docs } = buildBookDocs();
    const spreadDocs = new Map<string, DocumentData>();
    for (const [id, doc] of docs) {
      spreadDocs.set(id, { ...doc, outputMode: 'spreads', spreadPages: 2 });
    }
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => spreadDocs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({ dataSource, resourceProvider: createProvider() });
    const parsed = await readPdfLinks(result.pdfPath);

    // 행: preface [p1],[p2] / ch1 [p1'],[p2'|p3'] / [blank4|ch2 p5] / ch2 [p6'|p7'] = 6행.
    expect(result.totalPdfPages).toBe(6);
    expect(parsed.pageCount).toBe(6);
    expect(parsed.links).toEqual(
      expect.arrayContaining([
        { source: 0, target: 0 },
        { source: 0, target: 2 },
        { source: 0, target: 4 },
        { source: 2, target: 4 },
      ]),
    );
    expect(parsed.links).toHaveLength(4);
    expect(parsed.outlines).toEqual([
      { title: '서문', page: 0 },
      { title: '제1장', page: 2 },
      { title: '제2장', page: 4 },
    ]);
  });

  it('renders a document subset while preserving full-book folio and filtering excluded links and outlines', async () => {
    const { book, docs } = buildBookDocs();
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    const ch1Only = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['ch1'],
    });
    // ch1 has 3 pages + 1 automatic blank page.
    expect(ch1Only.totalPdfPages).toBe(4);
    const parsedCh1 = await readPdfLinks(ch1Only.pdfPath);
    expect(parsedCh1.pageCount).toBe(4);
    expect(parsedCh1.links).toHaveLength(0);
    expect(parsedCh1.outlines).toHaveLength(0);

    const prefaceAndCh2 = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['preface', 'ch2'],
    });
    expect(prefaceAndCh2.totalPdfPages).toBe(5);
    const parsedCh2 = await readPdfLinks(prefaceAndCh2.pdfPath);
    expect(parsedCh2.outlines).toEqual([
      { title: '서문', page: 0 },
      { title: '제2장', page: 2 },
    ]);
    expect(parsedCh2.links).toEqual(
      expect.arrayContaining([
        { source: 0, target: 0 },
        { source: 0, target: 2 },
      ]),
    );
    expect(parsedCh2.links).toHaveLength(2);
  });

  it('keeps full-book page folio and footnote seeds for a subset that skips earlier documents', async () => {
    const pageNumberDoc = (id: string, footnoteIds: string[]): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: COLOR_SET,
      footnoteOptions: {
        numberingStyle: 'arabic',
        startAt: 1,
        restartEvery: 'none',
        showPrefixSuffixIn: 'none',
        referencePosition: 'superscript',
        hangingIndent: false,
        separator: '\uE000',
        spanFootnotesAcrossColumns: true,
        minGapBeforeFirstFootnoteMm: 2,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        ruleAbove: {
          enabled: true,
          weightMm: 0.25,
          style: 'solid',
          color: 'black',
          widthMm: 30,
          leftIndentMm: 0,
          offsetMm: 1,
        },
        continuationRuleAbove: {
          enabled: true,
          weightMm: 0.25,
          style: 'solid',
          color: 'black',
          widthMm: 60,
          leftIndentMm: 0,
          offsetMm: 1,
        },
        continueAcrossBook: true,
      },
      footnotes: footnoteIds.map((footnoteId) => ({ id: footnoteId, content: `${footnoteId}-body` })),
      pages: [
        makePage(`${id}-p0`, [
          {
            id: `f-${id}`,
            type: 'frame',
            position: 'absolute',
            left: 10,
            top: 10,
            width: 80,
            height: 20,
            children: {
              type: 'text-frame',
              id: `tf-${id}`,
              content: [{ content: '#', variable: 'pageNumber' }, 'P'],
            },
          },
          {
            id: `f-fn-${id}`,
            type: 'frame',
            position: 'absolute',
            left: 10,
            top: 40,
            width: 80,
            height: 40,
            children: {
              type: 'text-frame',
              id: `tf-fn-${id}`,
              content: footnoteIds.flatMap((footnoteId) => [
                'X',
                { content: 'x', footnoteId },
              ]),
            },
          },
        ]),
      ],
    });
    const docs = new Map<string, DocumentData>([
      ['d1', pageNumberDoc('d1', ['fn1', 'fn2'])],
      ['d2', pageNumberDoc('d2', ['fn3'])],
      ['d3', pageNumberDoc('d3', ['fn4'])],
    ]);
    const book: BookData = {
      id: 'book-subset-seed',
      name: '서브셋 북',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
        { id: 'd3', title: 'D3', sourceRef: 'd3' },
      ],
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    const result = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['d3'],
    });
    expect(result.totalPdfPages).toBe(1);
    const text = await extractTextViaGhostscript(result.pdfPath);
    // Full-book folio for d3 is 3; footnote continues from d1(2) + d2(1) = 4.
    expect(text).toContain('3P');
    expect(text).toContain('X4fn4-body');
  });

  it('continues footnote numbering across documents with continueAcrossBook in the rendered PDF text', async () => {
    const makeFootnoteDoc = (id: string, footnoteIds: string[]): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: COLOR_SET,
      footnoteOptions: {
        numberingStyle: 'arabic',
        startAt: 1,
        restartEvery: 'none',
        showPrefixSuffixIn: 'none',
        referencePosition: 'superscript',
        hangingIndent: false,
        separator: '\uE000',
        spanFootnotesAcrossColumns: true,
        minGapBeforeFirstFootnoteMm: 2,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        ruleAbove: {
          enabled: true,
          weightMm: 0.25,
          style: 'solid',
          color: 'black',
          widthMm: 30,
          leftIndentMm: 0,
          offsetMm: 1,
        },
        continuationRuleAbove: {
          enabled: true,
          weightMm: 0.25,
          style: 'solid',
          color: 'black',
          widthMm: 60,
          leftIndentMm: 0,
          offsetMm: 1,
        },
        continueAcrossBook: true,
      },
      footnotes: footnoteIds.map((footnoteId) => ({
        id: footnoteId,
        content: `${footnoteId}-body`,
      })),
      pages: [
        makePage(`${id}-p0`, [
          {
            id: `f-${id}`,
            type: 'frame',
            position: 'absolute',
            left: 10,
            top: 10,
            width: 80,
            height: 60,
            children: {
              type: 'text-frame',
              id: `tf-${id}`,
              content: footnoteIds.flatMap((footnoteId, index) => [
                String.fromCharCode(65 + index),
                { content: 'x', footnoteId },
              ]),
            },
          },
        ]),
      ],
    });
    const docs = new Map<string, DocumentData>([
      ['fa', makeFootnoteDoc('fa', ['fn-a1', 'fn-a2'])],
      ['fb', makeFootnoteDoc('fb', ['fn-b1', 'fn-b2'])],
    ]);
    const book: BookData = {
      id: 'book-notes',
      name: '각주 북',
      documents: [
        { id: 'fa', title: 'FA', sourceRef: 'fa' },
        { id: 'fb', title: 'FB', sourceRef: 'fb' },
      ],
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    const result = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
    });
    expect(result.totalPdfPages).toBe(2);
    const text = await extractTextViaGhostscript(result.pdfPath);
    expect(text).toContain('12AB1fn-a1-body2fn-a2-body');
    expect(text).toContain('34AB3fn-b1-body4fn-b2-body');
  });

  it('WU-XP-16: 부분집합 출력 시 제외된 문서의 bookInkManager(aliasTo)도 병합해 적용한다', async () => {
    const spotA = {
      kind: 'base' as const,
      colorType: 'spot' as const,
      colorModel: 'cmyk' as const,
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'SpotA',
    };
    const makeDoc = (id: string): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: id === 'd2' ? { SpotA: spotA } : COLOR_SET,
      pages: [
        makePage(`${id}-p0`, id === 'd2'
          ? [{
              id: 'spot-frame',
              type: 'frame',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 80,
              backgroundColor: 'SpotA',
            }]
          : []),
      ],
    });
    const d1 = makeDoc('d1');
    d1.inkManager = { inks: { SpotA: { aliasTo: 'SpotB' } } };
    const docs = new Map<string, DocumentData>([
      ['d1', d1],
      ['d2', makeDoc('d2')],
    ]);
    const book: BookData = {
      id: 'book-subset-ink-manager',
      name: '서브셋 잉크매니저 북',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['d2'],
    });
    expect(result.totalPdfPages).toBe(1);
    const pdfText = fs.readFileSync(result.pdfPath).toString('latin1');
    expect(pdfText).toContain('/Separation');
    expect(pdfText).toContain('/SpotB');
    expect(pdfText).not.toContain('/SpotA');
  });

  it('WU-XP3-10: 스타일 소스 문서와 input InkManager의 병합 우선순위를 지킨다', async () => {
    const spotA = {
      kind: 'base' as const,
      colorType: 'spot' as const,
      colorModel: 'cmyk' as const,
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'SpotA',
    };
    const spotD = {
      kind: 'base' as const,
      colorType: 'spot' as const,
      colorModel: 'cmyk' as const,
      cmyk: { c: 255, m: 0, y: 0, k: 0 },
      spotName: 'SpotD',
    };
    const makeDoc = (id: string): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: id === 'd2' ? { SpotA: spotA, SpotD: spotD } : COLOR_SET,
      pages: [
        makePage(
          `${id}-p0`,
          id === 'd2'
            ? [
                {
                  id: 'spot-a-frame',
                  type: 'frame',
                  position: 'absolute',
                  left: 10,
                  top: 10,
                  width: 35,
                  height: 35,
                  backgroundColor: 'SpotA',
                },
                {
                  id: 'spot-d-frame',
                  type: 'frame',
                  position: 'absolute',
                  left: 55,
                  top: 10,
                  width: 35,
                  height: 35,
                  backgroundColor: 'SpotD',
                },
              ]
            : [],
        ),
      ],
    });
    const d1 = makeDoc('d1');
    d1.inkManager = { inks: { SpotA: { aliasTo: 'SpotB' } } };
    const d2 = makeDoc('d2');
    d2.inkManager = { inks: { SpotA: { aliasTo: 'SpotC' } } };
    const docs = new Map<string, DocumentData>([
      ['d1', d1],
      ['d2', d2],
    ]);
    const book: BookData = {
      id: 'book-ink-precedence',
      name: '잉크매니저 우선순위 북',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const styleResult = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['d2'],
    });
    const styleText = fs.readFileSync(styleResult.pdfPath).toString('latin1');
    expect(styleText).toContain('/SpotB');
    expect(styleText).toContain('/SpotD');
    expect(styleText).not.toContain('/SpotA');
    expect(styleText).not.toContain('/SpotC');

    const inputResult = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['d2'],
      inkManager: { inks: { SpotA: { aliasTo: 'SpotInput' } } },
    });
    const inputText = fs.readFileSync(inputResult.pdfPath).toString('latin1');
    expect(inputText).toContain('/SpotInput');
    expect(inputText).toContain('/SpotD');
    expect(inputText).not.toContain('/SpotA');
    expect(inputText).not.toContain('/SpotB');
    expect(inputText).not.toContain('/SpotC');
  });

  it('WU-XP4-14: 렌더링 목록에서 제외된 일반 문서의 inkManager를 병합하지 않는다', async () => {
    const spotA = {
      kind: 'base' as const,
      colorType: 'spot' as const,
      colorModel: 'cmyk' as const,
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
      spotName: 'SpotA',
    };
    const makeDoc = (id: string): DocumentData => ({
      id,
      width: PAGE_W,
      height: PAGE_H,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: { SpotA: spotA },
      pages: [
        makePage(`${id}-p0`, [{
          id: `${id}-spot-frame`,
          type: 'frame',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 60,
          height: 60,
          backgroundColor: 'SpotA',
        }]),
      ],
    });
    const d1 = makeDoc('d1');
    const d2 = makeDoc('d2');
    d2.inkManager = {
      allSpotsToProcess: true,
      inks: {
        SpotA: { aliasTo: 'SpotB' },
        SpotB: { aliasTo: 'SpotA' },
      },
    };
    const docs = new Map<string, DocumentData>([
      ['d1', d1],
      ['d2', d2],
    ]);
    const book: BookData = {
      id: 'book-excluded-ink-manager',
      name: '제외 문서 잉크매니저 북',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };

    const result = await generateBookPdf({
      dataSource,
      resourceProvider: createProvider(),
      documentUids: ['d1'],
    });
    expect(result.totalPdfPages).toBe(1);
    const pdfText = fs.readFileSync(result.pdfPath).toString('latin1');
    expect(pdfText).toContain('/Separation');
    expect(pdfText).toContain('/SpotA');
    expect(pdfText).not.toContain('/SpotB');
  });
});

describe('generateBookPdf — Ink Manager merge before extraction', () => {
  const makeOverprintBookDoc = (id: string): DocumentData => ({
    id,
    width: PAGE_W,
    height: PAGE_H,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
    colors: COLOR_SET,
    pages: [makePage(`${id}-p0`, [textFrame(`${id}-f`, `${id}-tf`, 'K')])],
  });
  const makeInkBook = (d1: DocumentData, d2: DocumentData) => {
    const docs = new Map<string, DocumentData>([
      ['d1', d1],
      ['d2', d2],
    ]);
    const book: BookData = {
      id: 'book-overprint-merge',
      name: 'overprint merge book',
      documents: [
        { id: 'd1', title: 'D1', sourceRef: 'd1' },
        { id: 'd2', title: 'D2', sourceRef: 'd2' },
      ],
      styleSourceDocumentId: 'd1',
    };
    const dataSource: BookDataSourceAdapter = {
      loadBook: async () => book,
      loadDocument: async (entry) => docs.get(entry.id) ?? null,
    };
    return dataSource;
  };

  it('applies style source overprintBlack100=false to chapter extraction', async () => {
    const baseline = await generateBookPdf({
      dataSource: makeInkBook(makeOverprintBookDoc('d1'), makeOverprintBookDoc('d2')),
      resourceProvider: createProvider(),
      documentUids: ['d2'],
    });
    expect(fs.readFileSync(baseline.pdfPath).toString('latin1')).toContain('/op true');

    const d1 = makeOverprintBookDoc('d1');
    d1.inkManager = { overprintBlack100: false };
    const disabled = await generateBookPdf({
      dataSource: makeInkBook(d1, makeOverprintBookDoc('d2')),
      resourceProvider: createProvider(),
      documentUids: ['d2'],
    });
    expect(fs.readFileSync(disabled.pdfPath).toString('latin1')).not.toContain('/op true');
  });

  it('applies input defaultOverprintMode=0 to chapter extraction', async () => {
    const result = await generateBookPdf({
      dataSource: makeInkBook(makeOverprintBookDoc('d1'), makeOverprintBookDoc('d2')),
      resourceProvider: createProvider(),
      documentUids: ['d2'],
      inkManager: { defaultOverprintMode: 0 },
    });
    expect(fs.readFileSync(result.pdfPath).toString('latin1')).toContain('/OPM 0');
  });
});

describe('generateBookPdf — pdfx/pdfx1a mutual exclusivity (WU-P8-16)', () => {
  it('rejects specifying both pdfx and pdfx1a before loading the book', async () => {
    const input = {
      dataSource: {},
      resourceProvider: {},
      pdfx: {},
      pdfx1a: {},
    } as unknown as Parameters<typeof generateBookPdf>[0];
    await expect(generateBookPdf(input)).rejects.toThrow(
      'Cannot specify both pdfx and pdfx1a options',
    );
  });
});
