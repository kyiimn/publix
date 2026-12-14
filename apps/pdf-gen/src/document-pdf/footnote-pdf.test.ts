import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream } from 'pdf-lib';
import { type DocumentData } from 'layout-element/engine';
import type { FrameData, TableData } from 'layout-element';
import { extractPostData, type ExtractPostDataOptions, type PagePostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';

const FONT_TTF_PATH = path.resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY: ExtractPostDataOptions['fonts'][number] = {
  family: 'Myoungjo',
  base64Data: fs.readFileSync(FONT_TTF_PATH).toString('base64'),
};

describe('footnote-pdf', () => {
  it('emits CMYK stroke operators for footnoteRules at exact coordinates', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-pdf-test-'));
    const pages: PagePostData[] = [
      {
        widthMm: 100,
        heightMm: 100,
        bleedMm: { top: 0, right: 0, bottom: 0, left: 0 },
        postData: [
          {
            data: { type: 'text-frame', id: 'tf1', content: 'Body' },
            rect: { x: 10, y: 10, width: 80, height: 80 },
            chars: [],
            decorations: [],
            footnoteRules: [
              {
                x: 10,
                x2: 40,
                y1: 75,
                y2: 75,
                width: 0.25,
                color: { c: 0, m: 0, y: 0, k: 255 },
                style: 'solid',
              },
            ],
          },
        ],
      },
    ];

    async function* stream() {
      for (const p of pages) yield p;
    }

    const res = await renderPdf({
      pages: stream(),
      fonts: [],
      realImages: new Map(),
      outputDir: tmpDir,
    });

    const bytes = fs.readFileSync(res.finalPdfPath);
    const pdfDoc = await PDFDocument.load(bytes);
    expect(pdfDoc.getPageCount()).toBe(1);

    const page = pdfDoc.getPage(0);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFRawStream
      ? [contents]
      : (contents as unknown as { asArray: () => unknown[] }).asArray().map((ref) => pdfDoc.context.lookup(ref as never) as PDFRawStream);
    const decoded = streams.map((s) => zlib.inflateSync(s.contents).toString('latin1')).join('\n');

    expect(decoded).toContain('0 0 0 1 K');
    expect(decoded).toContain('28.34645669291339 70.86614173228344 m');
    expect(decoded).toContain('113.38582677165356 70.86614173228344 l');
    expect(decoded).toContain('\nS');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('extracts and renders PDF /Link /GoTo annotations and /Outlines bookmarks end-to-end', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'longdoc-pdf-test-'));
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      textAnchors: [{ id: 'anc-1', name: 'Target' }],
      crossReferences: [
        {
          id: 'xr-1',
          destinationType: 'textAnchor',
          targetAnchorId: 'anc-1',
          formatId: 'preset-page-num',
          lastResolvedText: '2',
        },
      ],
      tocStyles: [
        {
          id: 'toc-s1',
          name: 'TOC',
          title: '목차',
          entries: [{ sourceStyleName: 'H1', level: 1, pageNumberPosition: 'after' }],
          createPdfBookmarks: true,
        },
      ],
      tocInstances: [
        {
          id: 'toc-i1',
          tocStyleId: 'toc-s1',
          storyId: 's-toc',
          sourceHash: '',
        },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['참조: ', { content: '\uFFFC', crossReferenceId: 'xr-1' }],
              },
            },
          ],
        },
        {
          id: 'p2',
          pageNumber: 2,
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: 'frame',
              id: 'f2',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf2',
                styleName: 'H1',
                content: [{ content: '\uFFFC', textAnchorId: 'anc-1' }, '목표 제목'],
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    expect(extracted.linkAnnotations?.length).toBeGreaterThanOrEqual(1);
    expect(extracted.outlines?.length).toBeGreaterThanOrEqual(1);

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
    const outlinesRef = pdfDoc.catalog.get(PDFName.of('Outlines'));
    expect(outlinesRef).toBeDefined();
    if (outlinesRef === undefined) throw new Error('Outlines missing');
    const outlinesDict = pdfDoc.context.lookup(outlinesRef, PDFDict);
    const firstItem = pdfDoc.context.lookup(outlinesDict.get(PDFName.of('First')), PDFDict);
    const titleObj = firstItem.get(PDFName.of('Title'));
    expect(titleObj).toBeInstanceOf(PDFHexString);
    expect((titleObj as PDFHexString).decodeText()).toBe('목표 제목');
    expect(pdfDoc.getPage(0).node.get(PDFName.of('Annots'))).toBeDefined();

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('derives footnote rules and glyph positions from the TextFrameEngine output', async () => {
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      footnoteOptions: {
        numberingStyle: 'arabic' as const,
        startAt: 1,
        restartEvery: 'none' as const,
        separator: '\t',
        spanFootnotesAcrossColumns: false,
        minGapBeforeFirstFootnoteMm: 1,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid' as const, color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid' as const, color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        referencePosition: 'superscript' as const,
        showPrefixSuffixIn: 'none' as const,
      },
      footnotes: [{ id: 'fn-engine', content: ['엔진 기반 각주 본문'] }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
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
              width: 80,
              height: 30,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['본문 ', { content: '1', footnoteId: 'fn-engine' }],
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } } });
    let fnRuleY: number | undefined;
    let fnRuleX: number | undefined;
    let fnGlyphTexts: string | undefined;
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        if (!('footnoteRules' in item) || !item.footnoteRules) continue;
        const rule = item.footnoteRules[0];
        if (rule === undefined) continue;
        fnRuleY = rule.y1;
        fnRuleX = rule.x;
        fnGlyphTexts = (item.chars ?? []).map((c) => c.char).join('');
      }
    }
    expect(fnRuleY).toBeDefined();
    expect(fnRuleX).toBeGreaterThan(10 - 1e-6);
    expect(fnRuleY).toBeGreaterThan(10 - 1e-6);
    expect(fnGlyphTexts).toContain('엔진 기반 각주 본문');
  });
  it('two footnotes are numbered 1 and 2 in the printed note area glyphs (screen parity)', async () => {
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      footnoteOptions: {
        numberingStyle: 'arabic' as const,
        startAt: 1,
        restartEvery: 'none' as const,
        separator: '\t',
        spanFootnotesAcrossColumns: false,
        minGapBeforeFirstFootnoteMm: 1,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid' as const, color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid' as const, color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        referencePosition: 'superscript' as const,
        showPrefixSuffixIn: 'none' as const,
      },
      footnotes: [
        { id: 'fn-1', content: ['각주본문하나'] },
        { id: 'fn-2', content: ['각주본문둘'] },
      ],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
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
              width: 80,
              height: 34,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['A ', { content: '1', footnoteId: 'fn-1' }, ' B', { content: '2', footnoteId: 'fn-2' }, ' C'],
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } } });
    let fnGlyphTexts: string | undefined;
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        if (!('footnoteRules' in item) || !item.footnoteRules) continue;
        fnGlyphTexts = (item.chars ?? []).map((c) => c.char).join('').replace(/\t/g, '');
      }
    }
    expect(fnGlyphTexts).toContain('1각주본문하나');
    expect(fnGlyphTexts).toContain('2각주본문둘');
    const texts = fnGlyphTexts ?? '';
    expect(texts.indexOf('1각주본문하나')).toBeLessThan(texts.indexOf('2각주본문둘'));
  });

  it('extractPostData renders a table story fragment footnote stream as a fn-stream text-frame entry (rule + chars)', async () => {
    const tableWithNote: TableData = {
      type: 'table',
      id: 'tbl-stream',
      colWidths: [40, 40],
      children: [
        {
          type: 'tr',
          id: 'tr-stream',
          height: 6,
          heightMode: 'at-least',
          children: [
            {
              type: 'td',
              id: 'td-stream-1',
              children: [
                {
                  type: 'frame',
                  id: 'cf-stream-1',
                  position: 'static',
                  left: 0,
                  top: 0,
                  width: 1,
                  height: 1,
                  children: {
                    type: 'text-frame',
                    id: 'tf-stream-1',
                    content: ['본문 ', { content: '1', footnoteId: 'fn-stream-note' }],
                    column: 1,
                    gap: 0,
                  },
                },
              ],
            },
            { type: 'td', id: 'td-stream-2', children: [] },
          ],
        },
      ],
    };
    const makeDoc = (withNote: boolean): DocumentData => ({
      id: 'doc-fn-stream',
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      pages: [1, 2].map((i) => ({
        id: `p${i}`,
        pageNumber: i,
        width: 100,
        height: 150,
        columns: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.25 },
        textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
        children: [
          {
            type: 'frame',
            id: `f-tbl-stream-${i}`,
            position: 'absolute',
            left: 10,
            top: 10,
            width: 80,
            height: 40,
            children: i === 1 ? tableWithNote : ([] as FrameData[]),
          },
        ],
      })),
      tableStories: [{ id: 'ts-stream', frameIds: ['f-tbl-stream-1', 'f-tbl-stream-2'], table: tableWithNote }],
      ...(withNote && {
        footnotes: [{ id: 'fn-stream-note', content: ['각주 스트림 본문'] }],
        footnoteOptions: {
          numberingStyle: 'arabic',
          startAt: 1,
          restartEvery: 'none',
          showPrefixSuffixIn: 'none',
          referencePosition: 'superscript',
          separator: '\t',
          spanFootnotesAcrossColumns: true,
          minGapBeforeFirstFootnoteMm: 2,
          spaceBetweenFootnotesMm: 1,
          placeEndOfStoryAtBottom: false,
          allowSplitFootnotes: true,
          ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'black', widthMm: 30, leftIndentMm: 0, offsetMm: 1 },
          continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'black', widthMm: 60, leftIndentMm: 0, offsetMm: 1 },
        },
      }),
    } as DocumentData);

    const extractStreamEntry = async (doc: DocumentData) => {
      const extracted = await extractPostData({
        documentData: doc,
        fonts: [FONT_ENTRY],
        colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      });
      for await (const page of extracted.pages) {
        if ('kind' in page) continue;
        for (const item of page.postData) {
          if (!(item.data.type === 'text-frame' && item.data.id?.startsWith('fn-stream-'))) continue;
          return item;
        }
      }
      return undefined;
    };

    const streamEntry = await extractStreamEntry(makeDoc(true));
    expect(streamEntry).toBeDefined();
    expect(streamEntry?.footnoteRules?.length).toBe(1);
    const streamChars = (streamEntry?.chars ?? []).map((c) => c.char).join('');
    expect(streamChars).toContain('각주 스트림 본문');

    // 각주가 없는 동일 문서(G4) — 스트림 엔트리는 방출되지 않는다(omit-when-empty).
    const plainEntry = await extractStreamEntry(makeDoc(false));
    expect(plainEntry).toBeUndefined();
  });

  it('extractPostData renders footnotes with default NORMAL_TAB_CHAR separator', async () => {
    const extracted = await extractPostData({
      documentData: {
        id: 'doc-fn-default-sep',
        width: 120,
        height: 150,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: { fontFamily: 'TestFont', fontSize: 10 },
        footnotes: [{ id: 'fn-def-1', content: '기본 구분자 각주' }],
        pages: [
          {
            id: 'p1',
            pageNumber: 1,
            width: 120,
            height: 150,
            columns: 1,
            gap: 0,
            paragraphStyle: {},
            textStyle: {},
            children: [
              {
                type: 'frame',
                id: 'f1',
                position: 'absolute',
                left: 10,
                top: 10,
                width: 100,
                height: 120,
                children: {
                  type: 'text-frame',
                  id: 'tf1',
                  content: ['본문', { content: '1', footnoteId: 'fn-def-1' }],
                },
              },
            ],
          },
        ],
      },
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const allChars: string[] = [];
    const fnGlyphXs: number[] = [];
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        const chars = item.chars ?? [];
        allChars.push(...chars.map((c) => c.char));
        if ('footnoteRules' in item && item.footnoteRules && item.footnoteRules.length > 0) {
          fnGlyphXs.push(...chars.map((c) => c.rect.x));
        }
      }
    }
    const joined = allChars.join('');
    expect(joined).toContain('기본 구분자 각주');
    // NORMAL_TAB_CHAR(U+E000)은 고정폭 공백으로 조판되며 RIGHT_INDENT_TAB_CHAR('\t')처럼
    // 좌우 끝으로 밀어내지 않는다 — fnGlyphXs 전체가 본문 컬럼 폭 안에 수렴해야 한다.
    expect(joined).not.toContain('\t');
    expect(fnGlyphXs.length).toBeGreaterThan(0);
    // frame left=10mm, width=100mm (mm 단위). RIGHT_INDENT_TAB_CHAR면 본문 글자가 우측 끝(~95-110mm)으로 밀린다.
    const maxFnX = Math.max(...fnGlyphXs);
    expect(maxFnX).toBeLessThan(60);
  });
  it('extractPostData keeps a feature-free CTS document identity-clean (no new keys)', async () => {
    const plainDoc: DocumentData = {
      id: 'cts-pdf-1',
      width: 257,
      height: 370,
      columns: 6,
      gap: 3,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 3.5 },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 257,
          height: 370,
          columns: 6,
          gap: 3,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 3.5 },
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'static',
              left: 0,
              top: 0,
              width: 100,
              height: 50,
              children: { type: 'text-frame', id: 'tf1', content: ['일반 기사 본문입니다.'] },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: plainDoc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    expect(extracted.linkAnnotations).toBeUndefined();
    expect(extracted.outlines).toBeUndefined();
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        expect('footnoteRules' in item).toBe(false);
      }
    }
  });

  it('maxAreaPercent caps footnote band height in pdf-gen output (parity with engine)', async () => {
    const longNote = '각주본문이길어서여러줄로래핑됩니다'.repeat(4);
    const makeFnDoc = (maxAreaPercent: number): DocumentData => ({
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      footnoteOptions: {
        numberingStyle: 'arabic',
        startAt: 1,
        restartEvery: 'none',
        separator: ' ',
        spanFootnotesAcrossColumns: false,
        minGapBeforeFirstFootnoteMm: 1,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: true,
        allowSplitFootnotes: true,
        maxAreaPercent,
        ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        referencePosition: 'superscript',
        showPrefixSuffixIn: 'none',
      },
      footnotes: [{ id: 'fn-1', content: [longNote] }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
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
              height: 50,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['본문', { content: '1', footnoteId: 'fn-1' }],
              },
            },
          ],
        },
      ],
    });

    const collectFnChars = async (maxAreaPercent: number): Promise<number> => {
      const extracted = await extractPostData({
        documentData: makeFnDoc(maxAreaPercent),
        fonts: [FONT_ENTRY],
        colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      });
      let count = 0;
      for await (const page of extracted.pages) {
        if ('kind' in page) continue;
        for (const item of page.postData) {
          if ('footnoteRules' in item && item.footnoteRules) count += (item.chars ?? []).length;
        }
      }
      return count;
    };

    const fullCount = await collectFnChars(100);
    const cappedCount = await collectFnChars(25);
    expect(fullCount).toBeGreaterThan(cappedCount);
    expect(cappedCount).toBeGreaterThan(0);
  });

  it('hangingIndent aligns wrapped footnote continuation lines with marker width in pdf-gen', async () => {
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      footnoteOptions: {
        numberingStyle: 'arabic',
        startAt: 1,
        restartEvery: 'none',
        separator: ' ',
        spanFootnotesAcrossColumns: false,
        minGapBeforeFirstFootnoteMm: 1,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        hangingIndent: true,
        ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        referencePosition: 'superscript',
        showPrefixSuffixIn: 'none',
      },
      footnotes: [{ id: 'fn-1', content: ['첫째줄이라길어서다음줄로래핑됩니다'] }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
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
              width: 32,
              height: 45,
              children: {
                type: 'text-frame',
                id: 'tf1',
                content: ['본문', { content: '1', footnoteId: 'fn-1' }],
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const fnChars: { char: string; x: number; y: number }[] = [];
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        if ('footnoteRules' in item && item.footnoteRules) {
          for (const c of item.chars ?? []) fnChars.push({ char: c.char, x: c.rect.x, y: c.rect.y });
        }
      }
    }
    const bodyFirstChar = fnChars.find((c) => c.char === '첫');
    expect(bodyFirstChar).toBeDefined();
    if (!bodyFirstChar) throw new Error('footnote body char missing');
    const wrappedLineChars = fnChars.filter((c) => c.y > bodyFirstChar.y + 0.5);
    expect(wrappedLineChars.length).toBeGreaterThan(0);
    // hangingIndent: true이면 래핑된 2번째 줄이 프레임 좌측(10mm)이 아니라 본문 첫 글자('첫') x좌표에 정렬된다.
    expect(wrappedLineChars[0]?.x ?? 0).toBeCloseTo(bodyFirstChar.x, 1);
  });

  it('spanFootnotesAcrossColumns spans footnote band across all columns in pdf-gen', async () => {
    const doc: DocumentData = {
      width: 120,
      height: 100,
      columns: 2,
      gap: 4,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      footnoteOptions: {
        numberingStyle: 'arabic',
        startAt: 1,
        restartEvery: 'none',
        separator: ' ',
        spanFootnotesAcrossColumns: true,
        minGapBeforeFirstFootnoteMm: 1,
        spaceBetweenFootnotesMm: 1,
        placeEndOfStoryAtBottom: false,
        allowSplitFootnotes: true,
        ruleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        continuationRuleAbove: { enabled: true, weightMm: 0.25, style: 'solid', color: 'K100', widthMm: 40, leftIndentMm: 0, offsetMm: 1 },
        referencePosition: 'superscript',
        showPrefixSuffixIn: 'none',
      },
      footnotes: [{ id: 'fn-1', content: ['다단스팬각주본문테스트입니다'.repeat(2)] }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 120,
          height: 100,
          columns: 2,
          gap: 4,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 100,
              height: 50,
              children: {
                type: 'text-frame',
                id: 'tf1',
                column: [48, 48],
                gap: [4],
                content: ['본문', { content: '1', footnoteId: 'fn-1' }],
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const fnXs: number[] = [];
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      for (const item of page.postData) {
        if ('footnoteRules' in item && item.footnoteRules) {
          for (const c of item.chars ?? []) fnXs.push(c.rect.x);
        }
      }
    }
    expect(fnXs.length).toBeGreaterThan(0);
    // 1컬럼 끝(10 + 48 = 58mm)을 넘어 2컬럼 영역까지 스팬되어야 한다.
    expect(Math.max(...fnXs)).toBeGreaterThan(58);
  });

  it('endnotes와 role: endnote 스토리 문서를 extractPostData + renderPdf로 정상 출력한다', async () => {
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.4 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
      endnotes: [
        { id: 'en-1', content: '미주 본문 첫째' },
      ],
      stories: [
        { id: 'story-endnotes', role: 'endnote', textFrameIds: ['tf-endnote'], content: '1\t미주 본문 첫째' },
      ],
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.4 },
          textStyle: { fontFamily: 'Myoungjo', fontSize: 4 },
          children: [
            {
              type: 'frame',
              id: 'f1',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf-body',
                content: ['본문', { content: '1', endnoteId: 'en-1' }],
              },
            },
            {
              type: 'frame',
              id: 'f2',
              position: 'absolute',
              left: 10,
              top: 55,
              width: 80,
              height: 35,
              children: {
                type: 'text-frame',
                id: 'tf-endnote',
                content: '1\t미주 본문 첫째',
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });

    const collectedPages: PagePostData[] = [];
    let endnoteText = '';
    for await (const page of extracted.pages) {
      if ('kind' in page) continue;
      collectedPages.push(page);
      for (const item of page.postData) {
        if ('chars' in item && item.chars) {
          endnoteText += item.chars.map((c) => c.char).join('');
        }
      }
    }
    expect(endnoteText).toContain('미주');
    expect(endnoteText).toContain('1');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'en-pdf-test-'));
    try {
      async function* replayPages() {
        for (const p of collectedPages) yield p;
      }
      const res = await renderPdf({
        pages: replayPages(),
        fonts: [FONT_ENTRY],
        realImages: new Map(),
        outputDir: tmpDir,
      });
      const bytes = fs.readFileSync(res.finalPdfPath);
      expect(bytes.byteLength).toBeGreaterThan(0);
      expect(Buffer.from(bytes.subarray(0, 5)).toString('ascii')).toBe('%PDF-');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

});