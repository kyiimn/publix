import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentData, PageData } from 'layout-element/engine';

type MasterPageData = NonNullable<DocumentData['masters']>[number];
import { extractPostData, type ExtractedSpreadRecord, type PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

const FONT_TTF_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const FONT_FAMILY = 'Myoungjo';

const loadFonts = (): FontEntry[] => {
  const base64Data = readFileSync(FONT_TTF_PATH).toString('base64');
  return [{ family: FONT_FAMILY, base64Data }];
};

const makePage = (id: string, extra: Partial<PageData> = {}): PageData => ({
  id,
  width: 210,
  height: 297,
  columns: 2,
  gap: 5,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
  children: [],
  ...extra,
});

const makeMasterDoc = (outputMode: 'pages' | 'spreads'): DocumentData => {
  const master: MasterPageData = {
    id: 'm1',
    prefix: 'A',
    name: '인쇄 마스터',
    pages: [
      makePage('ms-left', {
        children: [
          {
            id: 'm-folio-l',
            type: 'frame',
            position: 'absolute',
            left: 10,
            top: 270,
            width: 190,
            height: 15,
            masterLayer: 'overlay',
            children: {
              type: 'text-frame',
              id: 'm-tf-l',
              content: [
                { content: '§', variable: 'sectionName' },
                ' ',
                { content: '#', variable: 'pageNumber' },
                '/',
                { content: '##', variable: 'pageCount' },
              ],
              column: [190],
              gap: [],
              paragraphStyle: {},
              textStyle: {},
            },
          },
        ],
      }),
      makePage('ms-right', {
        children: [
          {
            id: 'm-folio-r',
            type: 'frame',
            position: 'absolute',
            left: 10,
            top: 270,
            width: 190,
            height: 15,
            masterLayer: 'overlay',
            children: {
              type: 'text-frame',
              id: 'm-tf-r',
              content: [
                { content: '§', variable: 'sectionName' },
                ' ',
                { content: '#', variable: 'pageNumber' },
                '/',
                { content: '##', variable: 'pageCount' },
              ],
              column: [190],
              gap: [],
              paragraphStyle: {},
              textStyle: {},
            },
          },
        ],
      }),
    ],
  };

  return {
    width: 210,
    height: 297,
    columns: 2,
    gap: 5,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
    spreadPages: 2,
    pageStart: 'right',
    outputMode,
    masters: [master],
    pages: [
      makePage('p1', { masterId: 'm1', sectionName: '제1장' }),
      makePage('p2', { masterId: 'm1' }),
      makePage('p3', { masterId: 'm1', sectionName: '제2장' }),
    ],
  };
};

const extractChars = (postData: PagePostData['postData']): string =>
  postData
    .filter((d) => d.data.type === 'text-frame' && Array.isArray(d.chars))
    .flatMap((d) => d.chars!.map((c) => c.char))
    .join('');

describe('extractPostData — Master Page & Dynamic Variables', () => {
  it('pages 모드에서 마스터 페이지 및 동적 변수(pageNumber, pageCount, sectionName)가 치환되어 추출된다', async () => {
    const fonts = loadFonts();
    const { pages } = await extractPostData({
      documentData: makeMasterDoc('pages'),
      fonts,
      colorSet: {},
    });

    const collected: PagePostData[] = [];
    for await (const p of pages) {
      collected.push(p as PagePostData);
    }

    expect(collected).toHaveLength(3);
    expect(extractChars(collected[0]!.postData)).toContain('제1장 1/3');
    expect(extractChars(collected[1]!.postData)).toContain('제1장 2/3');
    expect(extractChars(collected[2]!.postData)).toContain('제2장 3/3');
  });

  it('spreads 모드에서 마스터 페이지 및 동적 변수가 행 단위로 추출된다', async () => {
    const fonts = loadFonts();
    const { pages } = await extractPostData({
      documentData: makeMasterDoc('spreads'),
      fonts,
      colorSet: {},
    });

    const collected: ExtractedSpreadRecord[] = [];
    for await (const rec of pages) {
      collected.push(rec as ExtractedSpreadRecord);
    }

    expect(collected).toHaveLength(2);
    expect(extractChars(collected[0]!.pages[0]!.postData)).toContain('제1장 1/3');
    expect(extractChars(collected[1]!.pages[0]!.postData)).toContain('제1장 2/3');
    expect(extractChars(collected[1]!.pages[1]!.postData)).toContain('제2장 3/3');
  });
});
