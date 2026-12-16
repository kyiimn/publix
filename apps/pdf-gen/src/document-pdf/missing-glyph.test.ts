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
const FONT_SIZE_MM = 4;
/** KMIBMyoungjo에 cmap 미등록인 한글 음절 (구 '가' 폴백 대상). */
const MISSING_HANGUL = '핳';

const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(
    resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf'),
  ).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeDoc = (content: string): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: FONT_SIZE_MM, fontFamily: FONT_FAMILY },
  pages: [
    {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: FONT_SIZE_MM, fontFamily: FONT_FAMILY },
      children: [
        {
          type: 'frame',
          id: 'f-missing',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 100,
          height: 50,
          children: { type: 'text-frame', id: 'tf-missing', content },
        },
      ],
    },
  ],
});

describe('미등록 글리프 — PDF 변환 회귀', () => {
  it('cmap 미등록 문자를 포함해도 예외 없이 변환되고, 글자 폭은 .notdef 기준이다', async () => {
    const post = await extractPostData({
      documentData: makeDoc(`가${MISSING_HANGUL}나`),
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const pages = [];
    for await (const p of post.pages) {
      if ('postData' in p) pages.push(p);
    }
    const chars = pages[0]!.postData.flatMap((p) => p.chars ?? []);
    expect(chars.map((c) => c.char).join('')).toBe(`가${MISSING_HANGUL}나`);

    // 원문 문자·폰트가 유지되고(치환 없음) 전진 폭만 .notdef 기준이다 — 미등록 글자가 '가'로 대체되면
    // 전진 폭이 '가'와 같아진다(정확한 .notdef 폭 값은 verify-missing-glyph에서 단정).
    const missing = chars.find((c) => c.char === MISSING_HANGUL)!;
    expect(missing.fontFamily).toBe(FONT_FAMILY);
    const [first, hat, last] = chars;
    const mappedAdvance = hat!.rect.x - first!.rect.x;
    const missingAdvance = last!.rect.x - hat!.rect.x;
    expect(missingAdvance).toBeGreaterThan(0);
    expect(missingAdvance).toBeLessThan(mappedAdvance);

    const outputDir = await mkdtemp(join(TEMP_BASE, 'pdf-missing-glyph-'));
    outputDirs.push(outputDir);
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        for (const p of pages) yield p;
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(pdf.getPageCount()).toBe(1);
  });
});
