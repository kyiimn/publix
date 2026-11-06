import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMP_BASE = '/tmp/opencode';
const FONT_FAMILY = 'Myoungjo';
const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(
    resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf'),
  ).toString('base64'),
};
const MM_TO_PT = 72 / 25.4;

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/**
 * 2면 걸침 텍스트 프레임을 가진 문서를 만든다.
 *
 * @returns DocumentData (page1 소유, page2 로 destWidth 2단)
 */
const buildSpanDocument = (): DocumentData => {
  const pageStyle = {
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
  };
  return {
    width: 150,
    height: 180,
    columns: 5,
    gap: 4,
    pageStart: 'left',
    spreadPages: 2,
    ...pageStyle,
    pages: [
      {
        id: 'p1',
        pageNumber: 1,
        width: 150,
        height: 180,
        columns: 5,
        gap: 4,
        ...pageStyle,
        children: [{
          type: 'frame',
          id: 'span-frame',
          position: 'static',
          left: 3,
          top: 0,
          width: 2,
          height: 10,
          zIndex: 1,
          crossPage: { direction: 'next', destCount: 1, destWidth: 2 },
          borderColor: 'black',
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderLeftWidth: 1,
          borderRightWidth: 1,
          children: {
            id: 'span-text',
            type: 'text-frame',
            content: '가나다라마바사아자차카타파하'.repeat(80),
            paragraphStyle: {},
            textStyle: {},
          },
        }],
      },
      {
        id: 'p2',
        pageNumber: 2,
        width: 150,
        height: 180,
        columns: 5,
        gap: 4,
        ...pageStyle,
        children: [],
      },
    ],
  } as DocumentData;
};

describe('cross-page span print (P6)', () => {
  it('스팬 프레임은 페이지 emit에서 제외되고 spans로 전달된다', async () => {
    const { pages, pageNumbers, spans } = await extractPostData({
      documentData: buildSpanDocument(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });

    expect(spans).toHaveLength(1);
    expect(spans[0]!.frameId).toBe('span-frame');
    expect(spans[0]!.pageNumbers).toEqual([1, 2]);
    expect(spans[0]!.postData.some((item) => item.data.type === 'text-frame')).toBe(true);
    expect(spans[0]!.widthMm).toBeGreaterThan(100);

    const collected: number[] = [];
    const pagePostData: { pageNumber: number; ids: string[] }[] = [];
    let index = 0;
    for await (const page of pages) {
      collected.push(pageNumbers[index] ?? index + 1);
      pagePostData.push({
        pageNumber: pageNumbers[index] ?? index + 1,
        ids: page.postData.map((item) => (item.data as { id?: string }).id ?? ''),
      });
      index++;
    }
    expect(collected).toEqual([1, 2]);
    expect(pagePostData[0]!.ids).not.toContain('span-frame');
    expect(pagePostData.every((p) => !p.ids.includes('span-frame'))).toBe(true);
  });

  it('회전 스팬 — 스니펫 회전 배치로 PDF를 생성한다', async () => {
    const doc = buildSpanDocument();
    const page1 = doc.pages![0]!;
    const frame = page1.children![0] as { rotation?: number; top: number; crossPage?: unknown };
    frame.rotation = 30;
    frame.top = 8;
    delete frame.crossPage;

    const outputDir = await mkdtemp(join(TEMP_BASE, 'span-rot-print-test-'));
    outputDirs.push(outputDir);

    const { pages, pageNumbers, spans } = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    expect(spans).toHaveLength(1);
    expect(spans[0]!.rotationDeg).toBe(30);

    const result = await renderPdf({
      pages,
      pageNumbers,
      spans,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir,
    });
    const loaded = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(loaded.getPageCount()).toBe(2);
  });

  it('스니펫을 면별로 embed+clip해 PDF를 생성한다', async () => {
    const outputDir = await mkdtemp(join(TEMP_BASE, 'span-print-test-'));
    outputDirs.push(outputDir);

    const { pages, pageNumbers, spans } = await extractPostData({
      documentData: buildSpanDocument(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const result = await renderPdf({
      pages,
      pageNumbers,
      spans,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir,
    });

    const bytes = await readFile(result.finalPdfPath);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(2);
    for (let index = 0; index < 2; index++) {
      const size = loaded.getPage(index).getSize();
      expect(size.width).toBeCloseTo(150 * MM_TO_PT, 3);
      expect(size.height).toBeCloseTo(180 * MM_TO_PT, 3);
    }
  });
});
