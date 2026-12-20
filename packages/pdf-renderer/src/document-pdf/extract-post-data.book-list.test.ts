import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DocumentData, FrameData, PageData, PrintPostData } from 'layout-element/engine';
import { extractPostData, type PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';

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

/** 명명 목록 문단 하나를 갖는 텍스트 프레임. */
const listFrame = (
  frameId: string,
  textFrameId: string,
  lines: { text: string; listName: string }[],
): FrameData => ({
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
    content: lines.map((l) => l.text).join('\n'),
    paragraphs: lines.map((l) => ({
      paragraphStyle: {
        listStyle: { type: 'decimal' as const, listName: l.listName, format: '그림 {n}.' },
      },
    })),
    column: [80],
    gap: [],
  },
});

const makeListDoc = (
  id: string,
  listNames: NonNullable<DocumentData['lists']>,
  lines: { text: string; listName: string }[],
): DocumentData => ({
  id,
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  lists: listNames,
  pages: [makePage(`${id}-p0`, [listFrame(`f-${id}`, `tf-${id}`, lines)])],
});

const flattenText = (postData: PrintPostData[]): string =>
  postData
    .filter((d) => d.data.type === 'text-frame' && Array.isArray(d.chars))
    .flatMap((d) => (d.chars ?? []).map((c) => c.char))
    .join('');

describe('extractPostData — continueAcrossBook 명명 목록 인쇄 연속성', () => {
  it('문서 A의 최종 카운터를 문서 B에 시드로 주입하면 인쇄 텍스트가 그림 3부터 이어진다', async () => {
    const docA = makeListDoc(
      'doc-a',
      [{ name: 'figure', continueAcrossBook: true }],
      [
        { text: '그림 A1', listName: 'figure' },
        { text: '그림 A2', listName: 'figure' },
      ],
    );
    const docB = makeListDoc(
      'doc-b',
      [{ name: 'figure', continueAcrossBook: true }],
      [{ text: '그림 B1', listName: 'figure' }],
    );

    // 문서 A: 목록 시드 없이 추출 — finalNamedListStates를 산출한다.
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
    const seeds = resultA.finalNamedListStates;
    expect(seeds?.has('figure')).toBe(true);

    const aText: string[] = [];
    for await (const page of resultA.pages) {
      if ('kind' in page) continue;
      aText.push(flattenText((page as PagePostData).postData));
    }
    // 문서 A는 그림 1, 그림 2로 시작한다. (인쇄 chars에서 마커 내 공백은 위치
    // advance로만 반영되고 글리프로 방출되지 않으므로 "그림1."로 나타난다.)
    expect(aText.join('')).toContain('그림1.');
    expect(aText.join('')).toContain('그림2.');

    // 문서 B: 문서 A의 최종 상태를 initialNamedListSeeds로 승계.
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
        ...(seeds !== undefined && { initialNamedListSeeds: seeds }),
      },
    });

    const bText: string[] = [];
    for await (const page of resultB.pages) {
      if ('kind' in page) continue;
      bText.push(flattenText((page as PagePostData).postData));
    }
    // 문서 B는 연속 번호 '그림3.'으로 이어진다 (리셋 없음).
    expect(bText.join('')).toContain('그림3.');
    expect(bText.join('')).not.toContain('그림1.');
  });
});
