import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib';
import { generateOrUpdateToc, type DocumentData } from 'layout-element/engine';
import { extractPostData, type ExtractPostDataOptions } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';

const MM_TO_PT = 72 / 25.4;

const FONT_TTF_PATH = path.resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY: ExtractPostDataOptions['fonts'][number] = {
  family: 'Myoungjo',
  base64Data: fs.readFileSync(FONT_TTF_PATH).toString('base64'),
};
const COLOR_SET = { K100: { c: 0, m: 0, y: 0, k: 255 } };

const TOC_FRAME_MM = { left: 10, top: 60, width: 80, height: 80 };
const PAGE_WIDTH_MM = 100;
const PAGE_HEIGHT_MM = 200;
const RIGHT_INDENT_TAB = '\t';

const buildTocDoc = (createPdfBookmarks?: boolean): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  colors: COLOR_SET,
  styles: [
    { name: 'H1', type: 'paragraph', textStyle: { fontSize: 6, fontWeight: 700 } },
    { name: 'H2', type: 'paragraph', textStyle: { fontSize: 5, fontWeight: 600 } },
  ],
  tocStyles: [
    {
      id: 'toc-s1',
      name: 'TOC',
      title: '목차',
      titleStyleName: 'H1',
      ...(createPdfBookmarks !== undefined && { createPdfBookmarks }),
      entries: [
        { sourceStyleName: 'H1', level: 1, pageNumberPosition: 'after', betweenEntryAndNumber: RIGHT_INDENT_TAB },
        { sourceStyleName: 'H2', level: 2, pageNumberPosition: 'after', betweenEntryAndNumber: RIGHT_INDENT_TAB },
      ],
    },
  ],
  pages: [
    {
      id: 'p1',
      pageNumber: 1,
      width: PAGE_WIDTH_MM,
      height: PAGE_HEIGHT_MM,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      children: [
        {
          type: 'frame',
          id: 'f1',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 40,
          height: 15,
          children: { type: 'text-frame', id: 'tf1', styleName: 'H1', content: '서론' },
        },
        {
          type: 'frame',
          id: 'f-toc',
          position: 'absolute',
          ...TOC_FRAME_MM,
          children: { type: 'text-frame', id: 'tf-toc', content: '' },
        },
      ],
    },
    {
      id: 'p2',
      pageNumber: 2,
      width: PAGE_WIDTH_MM,
      height: PAGE_HEIGHT_MM,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      children: [
        {
          type: 'frame',
          id: 'f2',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 40,
          height: 15,
          children: { type: 'text-frame', id: 'tf2', styleName: 'H2', content: '세부' },
        },
      ],
    },
  ],
});

const tmpDirs: string[] = [];
const createTmpDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-pdf-test-'));
  tmpDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('toc-pdf', () => {
  it('renders snapshot outlines hierarchy and /Link /GoTo annotations for generated TOC entries', async () => {
    const gen = generateOrUpdateToc(buildTocDoc(true), 'toc-s1', 'tf-toc');
    expect(gen).not.toBeNull();
    if (gen === null) throw new Error('gen is null');
    expect(gen.tocInstance.bookmarks).not.toBe(false);

    const extracted = await extractPostData({
      documentData: gen.doc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });

    // 스냅샷 기반 아웃라인 — 레벨 계층 (H1 루트 + H2 자식).
    expect(extracted.outlines).toHaveLength(1);
    const rootOutline = extracted.outlines?.[0];
    expect(rootOutline?.title).toBe('서론');
    expect(rootOutline?.pageIndex).toBe(0);
    expect(rootOutline?.children).toHaveLength(1);
    expect(rootOutline?.children?.[0]?.title).toBe('세부');
    expect(rootOutline?.children?.[0]?.pageIndex).toBe(1);

    // 링크 어노테이션 — 항목별 source(목차 페이지)/target(원본 제목 페이지) 정확.
    expect(extracted.linkAnnotations).toHaveLength(2);
    expect(
      extracted.linkAnnotations?.map((l) => ({
        source: l.sourcePageIndex,
        target: l.targetPageIndex,
      })),
    ).toEqual([
      { source: 0, target: 0 },
      { source: 0, target: 1 },
    ]);

    const tmpDir = createTmpDir();
    const res = await renderPdf({
      pages: extracted.pages,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: tmpDir,
      ...(extracted.linkAnnotations !== undefined && { linkAnnotations: extracted.linkAnnotations }),
      ...(extracted.outlines !== undefined && { outlines: extracted.outlines }),
    });

    const bytes = fs.readFileSync(res.finalPdfPath);
    const pdfDoc = await PDFDocument.load(bytes);
    expect(pdfDoc.getPageCount()).toBe(2);

    // /Outlines 계층 및 ref/Dest 검증.
    const outlinesRef = pdfDoc.catalog.get(PDFName.of('Outlines'));
    expect(outlinesRef).toBeDefined();
    if (outlinesRef === undefined) throw new Error('Outlines missing');
    const outlinesDict = pdfDoc.context.lookup(outlinesRef, PDFDict);
    expect((outlinesDict.get(PDFName.of('Count')) as PDFNumber).asNumber()).toBe(2);

    const firstRef = outlinesDict.get(PDFName.of('First'));
    expect(firstRef).toBeDefined();
    if (firstRef === undefined) throw new Error('First missing');
    const firstItem = pdfDoc.context.lookup(firstRef, PDFDict);
    expect((firstItem.get(PDFName.of('Title')) as PDFHexString).decodeText()).toBe('서론');
    expect(firstItem.get(PDFName.of('Parent'))).toBe(outlinesRef);
    expect((firstItem.get(PDFName.of('Count')) as PDFNumber).asNumber()).toBe(1);
    const firstDest = firstItem.lookup(PDFName.of('Dest'), PDFArray);
    expect(firstDest.get(0)).toBe(pdfDoc.getPage(0).ref);

    const childRef = firstItem.get(PDFName.of('First'));
    expect(childRef).toBeDefined();
    if (childRef === undefined) throw new Error('Child missing');
    const childItem = pdfDoc.context.lookup(childRef, PDFDict);
    expect((childItem.get(PDFName.of('Title')) as PDFHexString).decodeText()).toBe('세부');
    expect(childItem.get(PDFName.of('Parent'))).toBe(firstRef);
    const childDest = childItem.lookup(PDFName.of('Dest'), PDFArray);
    expect(childDest.get(0)).toBe(pdfDoc.getPage(1).ref);

    // 목차 페이지(0)의 /Annots /Link /GoTo 어노테이션 검증.
    const page0 = pdfDoc.getPage(0);
    const page1 = pdfDoc.getPage(1);
    const annots = page0.node.lookup(PDFName.of('Annots'), PDFArray);
    expect(annots).toBeInstanceOf(PDFArray);
    expect(annots.size()).toBe(2);

    const pageLeftPt = TOC_FRAME_MM.left * MM_TO_PT;
    const pageRightPt = (TOC_FRAME_MM.left + TOC_FRAME_MM.width) * MM_TO_PT;
    const pageTopPt = (PAGE_HEIGHT_MM - TOC_FRAME_MM.top) * MM_TO_PT;
    const pageBottomPt = (PAGE_HEIGHT_MM - (TOC_FRAME_MM.top + TOC_FRAME_MM.height)) * MM_TO_PT;

    const pairs: { source: number; target: number }[] = [];
    const rects: { x1: number; y1: number; x2: number; y2: number }[] = [];

    for (let i = 0; i < annots.size(); i++) {
      const annot = pdfDoc.context.lookup(annots.get(i), PDFDict);
      expect(annot.get(PDFName.of('Subtype'))).toBe(PDFName.of('Link'));

      const action = annot.lookup(PDFName.of('A'), PDFDict);
      expect(action.get(PDFName.of('S'))).toBe(PDFName.of('GoTo'));
      const dest = action.lookup(PDFName.of('D'), PDFArray);
      const targetRef = dest.get(0);
      const targetIndex = targetRef === page0.ref ? 0 : targetRef === page1.ref ? 1 : -1;
      expect(targetIndex).toBeGreaterThanOrEqual(0);
      expect(targetRef).toBe(pdfDoc.getPage(targetIndex).ref);
      pairs.push({ source: 0, target: targetIndex });

      const rectArr = annot.lookup(PDFName.of('Rect'), PDFArray);
      const x1 = (rectArr.get(0) as PDFNumber).asNumber();
      const y1 = (rectArr.get(1) as PDFNumber).asNumber();
      const x2 = (rectArr.get(2) as PDFNumber).asNumber();
      const y2 = (rectArr.get(3) as PDFNumber).asNumber();
      expect(x1).toBeGreaterThan(0);
      expect(y1).toBeGreaterThan(0);
      expect(x2).toBeGreaterThan(x1);
      expect(y2).toBeGreaterThan(y1);
      expect(x1).toBeGreaterThanOrEqual(pageLeftPt - 0.1);
      expect(x2).toBeLessThanOrEqual(pageRightPt + 0.1);
      expect(y1).toBeGreaterThanOrEqual(pageBottomPt - 0.1);
      expect(y2).toBeLessThanOrEqual(pageTopPt + 0.1);
      expect(y2 - y1).toBeLessThan(TOC_FRAME_MM.height * MM_TO_PT);
      rects.push({ x1, y1, x2, y2 });
    }

    expect(pairs).toEqual([
      { source: 0, target: 0 },
      { source: 0, target: 1 },
    ]);
    expect(rects[0]?.y1).not.toBe(rects[1]?.y1);
    expect(rects[0]?.y2).not.toBe(rects[1]?.y2);
  });

  it('createPdfBookmarks=false suppresses outlines and /Annots end-to-end via generateOrUpdateToc', async () => {
    const gen = generateOrUpdateToc(buildTocDoc(false), 'toc-s1', 'tf-toc');
    expect(gen).not.toBeNull();
    if (gen === null) throw new Error('gen is null');
    expect(gen.tocInstance.bookmarks).toBe(false);

    const extracted = await extractPostData({
      documentData: gen.doc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });
    expect(extracted.outlines).toBeUndefined();
    expect(extracted.linkAnnotations).toBeUndefined();

    const tmpDir = createTmpDir();
    const res = await renderPdf({
      pages: extracted.pages,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: tmpDir,
      ...(extracted.linkAnnotations !== undefined && { linkAnnotations: extracted.linkAnnotations }),
      ...(extracted.outlines !== undefined && { outlines: extracted.outlines }),
    });

    const bytes = fs.readFileSync(res.finalPdfPath);
    const pdfDoc = await PDFDocument.load(bytes);
    expect(pdfDoc.catalog.get(PDFName.of('Outlines'))).toBeUndefined();
    const annots0 = pdfDoc.getPage(0).node.lookup(PDFName.of('Annots'));
    expect(annots0 instanceof PDFArray ? annots0.size() : 0).toBe(0);
    const annots1 = pdfDoc.getPage(1).node.lookup(PDFName.of('Annots'));
    expect(annots1 instanceof PDFArray ? annots1.size() : 0).toBe(0);
  });

  it('handles legacy instances (with/without createPdfBookmarks) and deleted style with snapshot (U-3)', async () => {
    // 레거시(스냅샷 없음) + createPdfBookmarks true → 아웃라인 재수집 폴백, 링크는 없음.
    const legacyDoc = buildTocDoc(true);
    legacyDoc.tocInstances = [{ id: 'toc-i1', tocStyleId: 'toc-s1', storyId: 's-toc', sourceHash: '' }];
    const extractedLegacy = await extractPostData({
      documentData: legacyDoc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });
    expect(extractedLegacy.outlines).toHaveLength(1);
    expect(extractedLegacy.outlines?.[0]?.title).toBe('서론');
    expect(extractedLegacy.outlines?.[0]?.children?.[0]?.title).toBe('세부');
    expect(extractedLegacy.linkAnnotations).toBeUndefined();

    // 레거시 + createPdfBookmarks: false → outlines/linkAnnotations 없음.
    const legacyDisabledDoc = buildTocDoc(false);
    legacyDisabledDoc.tocInstances = [{ id: 'toc-i1', tocStyleId: 'toc-s1', storyId: 's-toc', sourceHash: '' }];
    const extractedLegacyDisabled = await extractPostData({
      documentData: legacyDisabledDoc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });
    expect(extractedLegacyDisabled.outlines).toBeUndefined();
    expect(extractedLegacyDisabled.linkAnnotations).toBeUndefined();

    // 레거시 + createPdfBookmarks 생략(undefined) → outlines/linkAnnotations 없음.
    const legacyOmittedDoc = buildTocDoc(undefined);
    legacyOmittedDoc.tocInstances = [{ id: 'toc-i1', tocStyleId: 'toc-s1', storyId: 's-toc', sourceHash: '' }];
    const extractedLegacyOmitted = await extractPostData({
      documentData: legacyOmittedDoc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });
    expect(extractedLegacyOmitted.outlines).toBeUndefined();
    expect(extractedLegacyOmitted.linkAnnotations).toBeUndefined();

    // 스타일 삭제 후에도 인스턴스 스냅샷 기반 아웃라인은 유지된다 (U-3).
    const gen = generateOrUpdateToc(buildTocDoc(true), 'toc-s1', 'tf-toc');
    expect(gen).not.toBeNull();
    if (gen === null) throw new Error('gen is null');
    const deletedStyleDoc: DocumentData = {
      ...gen.doc,
      tocStyles: [],
    };
    const extractedDeletedStyle = await extractPostData({
      documentData: deletedStyleDoc,
      fonts: [FONT_ENTRY],
      colorSet: COLOR_SET,
    });
    expect(extractedDeletedStyle.outlines).toHaveLength(1);
    expect(extractedDeletedStyle.outlines?.[0]?.title).toBe('서론');
    expect(extractedDeletedStyle.outlines?.[0]?.children).toHaveLength(1);
    expect(extractedDeletedStyle.outlines?.[0]?.children?.[0]?.title).toBe('세부');
  });
});
