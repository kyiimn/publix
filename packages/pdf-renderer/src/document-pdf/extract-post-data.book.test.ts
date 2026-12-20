import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentData, FrameData, PageData, PrintPostData } from 'layout-element/engine';
import { extractPostData, type ExtractedSpreadRecord, type PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

const FONT_TTF_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_FAMILY = 'Myoungjo';
const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const makePage = (id: string, content: (string | { content: string; variable: 'pageNumber' | 'pageCount' | 'chapterNumber' })[]): PageData => {
  const frame: FrameData = {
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
      content,
    },
  };
  return {
    id,
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
    children: [frame],
  };
};

const variableContent = (): (string | { content: string; variable: 'pageNumber' | 'pageCount' | 'chapterNumber' })[] => [
  '쪽 ',
  { content: '#', variable: 'pageNumber' },
  '/',
  { content: '##', variable: 'pageCount' },
  ' 장 ',
  { content: '¶', variable: 'chapterNumber' },
];

const makeDoc = (): DocumentData => ({
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
  pages: [makePage('p0', variableContent()), makePage('p1', variableContent())],
});

const flattenPagePost = (postData: PrintPostData[]): string =>
  postData
    .filter((d) => d.data.type === 'text-frame' && Array.isArray(d.chars))
    .flatMap((d) => (d.chars ?? []).map((c) => c.char))
    .join('');

describe('extractPostData — bookContext', () => {
  it('bookContext 주입 시 pageNumber/pageCount/chapterNumber가 북 계산값과 일치한다', async () => {
    const result = await extractPostData({
      documentData: makeDoc(),
      fonts: [FONT_ENTRY],
      colorSet: {},
      bookContext: {
        documentId: 'doc-b',
        formattedPageNumbers: ['4', '5'],
        effectivePageNumbers: [4, 5],
        pageCountText: '12',
        chapterNumberText: '2',
      },
    });

    const texts: string[] = [];
    for await (const page of result.pages) {
      if ('kind' in page && (page as ExtractedSpreadRecord).kind === 'spread') continue;
      texts.push(flattenPagePost((page as PagePostData).postData));
    }
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('쪽 4/12 장 2');
    expect(texts[1]).toContain('쪽 5/12 장 2');
    expect(result.emittedPageCount).toBe(2);
  });

  it('bookContext 미주입 시 단일 문서 기본 번호(1..N, chapter 1)로 출력한다', async () => {
    const result = await extractPostData({
      documentData: makeDoc(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const texts: string[] = [];
    for await (const page of result.pages) {
      if ('kind' in page && (page as ExtractedSpreadRecord).kind === 'spread') continue;
      texts.push(flattenPagePost((page as PagePostData).postData));
    }
    expect(texts[0]).toContain('쪽 1/2 장 1');
    expect(texts[1]).toContain('쪽 2/2 장 1');
    expect(result.emittedPageCount).toBe(2);
  });
});
