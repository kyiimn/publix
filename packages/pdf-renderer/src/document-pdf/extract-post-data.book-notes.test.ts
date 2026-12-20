import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type DocumentData,
  type FrameData,
  type PageData,
  type PrintPostData,
} from 'layout-element/engine';
import { extractPostData, type PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

const makeFootnoteOptions = (continueAcrossBook: boolean) => ({
  numberingStyle: 'arabic' as const,
  startAt: 1,
  restartEvery: 'none' as const,
  showPrefixSuffixIn: 'none' as const,
  referencePosition: 'superscript' as const,
  hangingIndent: false,
  separator: '\uE000',
  spanFootnotesAcrossColumns: true,
  minGapBeforeFirstFootnoteMm: 2,
  spaceBetweenFootnotesMm: 1,
  placeEndOfStoryAtBottom: false,
  allowSplitFootnotes: true,
  continuationRuleAbove: {
    enabled: true,
    weightMm: 0.25,
    style: 'solid' as const,
    color: 'black',
    widthMm: 60,
    leftIndentMm: 0,
    offsetMm: 1,
  },
  ruleAbove: {
    enabled: true,
    weightMm: 0.25,
    style: 'solid' as const,
    color: 'black',
    widthMm: 30,
    leftIndentMm: 0,
    offsetMm: 1,
  },
  continueAcrossBook,
});

const FONT_TTF_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const makePage = (id: string, frames: FrameData[]): PageData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  children: frames,
});

const footnoteFrame = (frameId: string, textFrameId: string, footnoteIds: string[]): FrameData => ({
  id: frameId,
  type: 'frame',
  position: 'absolute',
  left: 10,
  top: 10,
  width: 80,
  height: 60,
  children: {
    type: 'text-frame',
    id: textFrameId,
    content: footnoteIds.flatMap((footnoteId, index) => [
      String.fromCharCode(65 + index),
      { content: 'x', footnoteId },
    ]),
    column: [80],
    gap: [],
  },
});

const makeFootnoteDoc = (
  id: string,
  continueAcrossBook: boolean,
  footnoteIds: string[],
): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  footnoteOptions: makeFootnoteOptions(continueAcrossBook),
  footnotes: footnoteIds.map((footnoteId) => ({
    id: footnoteId,
    content: `${footnoteId}-body`,
  })),
  pages: [makePage(`${id}-p0`, [footnoteFrame(`f-${id}`, `tf-${id}`, footnoteIds)])],
});

const flattenText = (postData: PrintPostData[]): string =>
  postData
    .filter((d) => d.data.type === 'text-frame' && Array.isArray(d.chars))
    .flatMap((d) => (d.chars ?? []).map((c) => c.char))
    .join('');

describe('extractPostData — continueAcrossBook 각주 인쇄 연속성', () => {
  it('문서 A의 각주 최종 시드를 문서 B에 주입하면 인쇄 번호가 이어진다', async () => {
    const docA = makeFootnoteDoc('doc-a', true, ['fn-a1', 'fn-a2']);
    const docB = makeFootnoteDoc('doc-b', true, ['fn-b1', 'fn-b2']);

    const resultA = await extractPostData({
      documentData: docA,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      bookContext: {
        documentId: 'doc-a',
        formattedPageNumbers: ['1'],
        effectivePageNumbers: [1],
        pageCountText: '2',
        chapterNumberText: '1',
      },
    });
    expect(resultA.finalNoteSeeds?.footnote).toBe(3);
    const aText: string[] = [];
    for await (const page of resultA.pages) {
      if ('kind' in page) continue;
      aText.push(flattenText((page as PagePostData).postData));
    }
    expect(aText.join('')).toContain('A1B2');

    const resultB = await extractPostData({
      documentData: docB,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
      bookContext: {
        documentId: 'doc-b',
        formattedPageNumbers: ['2'],
        effectivePageNumbers: [2],
        pageCountText: '2',
        chapterNumberText: '2',
        ...(resultA.finalNoteSeeds !== undefined && { initialNoteSeeds: resultA.finalNoteSeeds }),
      },
    });
    expect(resultB.finalNoteSeeds?.footnote).toBe(5);
    const bText: string[] = [];
    for await (const page of resultB.pages) {
      if ('kind' in page) continue;
      bText.push(flattenText((page as PagePostData).postData));
    }
    expect(bText.join('')).toContain('A3B4');
  });

  it('문서에 각주가 없고 시드도 없으면 finalNoteSeeds를 방출하지 않는다', async () => {
    const plainDoc: DocumentData = {
      id: 'plain',
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
      pages: [makePage('plain-p0', [])],
    };
    const result = await extractPostData({
      documentData: plainDoc,
      fonts: [FONT_ENTRY],
      colorSet: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    expect(result.finalNoteSeeds).toBeUndefined();
  });
});
