import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFStream, type PDFPage } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMP_BASE = '/tmp/opencode';

const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_FAMILY = 'Myoungjo';

const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const extractPageContentStream = (page: PDFPage): string => {
  const contents = page.node.Contents();
  if (!contents) return '';
  const decodeStream = (stream: PDFStream): string => {
    const raw = stream instanceof PDFContentStream ? stream.getContents() : stream.getContents();
    try {
      return inflateSync(Buffer.from(raw)).toString('latin1');
    } catch {
      return Buffer.from(raw).toString('latin1');
    }
  };
  if (contents instanceof PDFArray) {
    let out = '';
    for (let i = 0; i < contents.size(); i++) {
      const obj = page.doc.context.lookup(contents.get(i));
      if (obj instanceof PDFStream) out += decodeStream(obj) + '\n';
    }
    return out;
  }
  if (contents instanceof PDFStream) return decodeStream(contents);
  return '';
};

describe('TextFrameData.columnRule — PDF rendering & cross-page span', () => {
  it('emits identical content stream for 1-column frame with columnRule vs without', async () => {
    const baseDoc = (withRule: boolean): DocumentData => ({
      width: 210,
      height: 297,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        {
          width: 210,
          height: 297,
          columns: 4,
          gap: 4,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
          children: [
            {
              type: 'frame',
              id: 'f-1col',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 50,
              height: 40,
              children: {
                type: 'text-frame',
                id: 'tf-1col',
                content: '가나다',
                column: [50],
                gap: [],
                ...(withRule ? { columnRule: { width: 0.5, color: 'black' } } : {}),
              },
            },
          ],
        },
      ],
    });

    const dirWithout = await mkdtemp(join(TEMP_BASE, 'pdf-colrule-off-'));
    const dirWith = await mkdtemp(join(TEMP_BASE, 'pdf-colrule-on-'));
    outputDirs.push(dirWithout, dirWith);

    const postWithout = await extractPostData({
      documentData: baseDoc(false),
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const resWithout = await renderPdf({
      outputDir: dirWithout,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: postWithout.pages,
    });

    const postWith = await extractPostData({
      documentData: baseDoc(true),
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const resWith = await renderPdf({
      outputDir: dirWith,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: postWith.pages,
    });

    const pdfWithout = await PDFDocument.load(await readFile(resWithout.finalPdfPath));
    const pdfWith = await PDFDocument.load(await readFile(resWith.finalPdfPath));
    expect(extractPageContentStream(pdfWith.getPages()[0]!)).toBe(
      extractPageContentStream(pdfWithout.getPages()[0]!),
    );
  });

  it('draws 3-column dashed rules and rotated rules in PDF stream', async () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 4,
      gap: 4,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        {
          width: 210,
          height: 297,
          columns: 4,
          gap: 4,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
          children: [
            {
              type: 'frame',
              id: 'f-3col',
              position: 'absolute',
              left: 10,
              top: 20,
              width: 98,
              height: 50,
              rotation: 15,
              children: {
                type: 'text-frame',
                id: 'tf-3col',
                content: '가나다',
                column: [30, 30, 30],
                gap: [4, 4],
                columnRule: {
                  width: 0.4,
                  color: 'red',
                  style: 'dashed',
                  insetTop: 2,
                  insetBottom: 3,
                },
              },
            },
          ],
        },
      ],
    };

    const dir = await mkdtemp(join(TEMP_BASE, 'pdf-colrule-3col-'));
    outputDirs.push(dir);
    const { pages } = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { red: { c: 0, m: 255, y: 255, k: 0 } },
    });
    const res = await renderPdf({
      outputDir: dir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages,
    });

    const pdf = await PDFDocument.load(await readFile(res.finalPdfPath));
    const stream = extractPageContentStream(pdf.getPages()[0]!);
    // Dashed pattern [thickness*3, thickness*1.5] + CMYK stroke color (0 1 1 0 K) + stroke (S)
    expect(stream).toContain('0 1 1 0 K');
    expect(stream).toMatch(/\[\s*[\d.]+\s+[\d.]+\s*\]\s*0\s+d/);
    expect(stream).toMatch(/\bS\b/);
  });

  it('draws column rules across both pages of a cross-page spanned frame', async () => {
    const doc: DocumentData = {
      width: 100,
      height: 100,
      columns: 2,
      gap: 4,
      spreadPages: 2,
      slotMode: 'positional',
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
          columns: 2,
          gap: 4,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
          children: [
            {
              type: 'frame',
              id: 'f-span',
              position: 'absolute',
              left: 50,
              top: 10,
              width: 50,
              height: 40,
              crossPage: { direction: 'next', destCount: 1, destWidthMm: 50 },
              children: {
                type: 'text-frame',
                id: 'tf-span',
                content: '가나다',
                column: [48, 48],
                gap: [4],
                columnRule: { width: 0.5, color: 'black' },
              },
            },
          ],
        },
        {
          id: 'p2',
          pageNumber: 2,
          width: 100,
          height: 100,
          columns: 2,
          gap: 4,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
          children: [],
        },
      ],
    };

    const dir = await mkdtemp(join(TEMP_BASE, 'pdf-colrule-span-'));
    outputDirs.push(dir);
    const { pages } = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const res = await renderPdf({
      outputDir: dir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages,
    });

    const pdf = await PDFDocument.load(await readFile(res.finalPdfPath));
    expect(pdf.getPages()).toHaveLength(2);
    const p1Stream = extractPageContentStream(pdf.getPages()[0]!);
    const p2Stream = extractPageContentStream(pdf.getPages()[1]!);
    expect(p1Stream).toContain('0 0 0 1 K');
    expect(p2Stream).toContain('0 0 0 1 K');
    expect(p2Stream).toMatch(/\bW\s+n\b/);
  });
});
