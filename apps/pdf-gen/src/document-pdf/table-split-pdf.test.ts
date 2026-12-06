import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFStream, type PDFPage } from 'pdf-lib';
import type { DocumentData, TableData, TableBorders, BorderFace } from 'layout-element';
import { extractPostData, type PagePostData } from './extract-post-data.js';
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

const solidFace = (width = 0.3): BorderFace => ({ width, color: 'black', style: 'solid' });

const makeTextCell = (id: string, content: string, bg?: string) => ({
  type: 'td' as const,
  id: `td-${id}`,
  ...(bg !== undefined ? { backgroundColor: bg } : {}),
  children: [
    {
      type: 'frame' as const,
      id: `cf-${id}`,
      position: 'static' as const,
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      children: {
        type: 'text-frame' as const,
        id: `tf-${id}`,
        content,
        column: 1,
        gap: 0,
      },
    },
  ],
});

describe('Table auto-grow & multi-page split — PDF rendering parity', () => {
  it('renders split table fragments with repeated headers and borders across 2 PDF pages', async () => {
    const borders: TableBorders = {
      h: Array.from({ length: 5 }, () => [solidFace(0.3), solidFace(0.3)]),
      v: Array.from({ length: 4 }, () => [solidFace(0.3), solidFace(0.3), solidFace(0.3)]),
    };

    const masterTable: TableData = {
      type: 'table',
      id: 'pdf-tbl',
      colWidths: [50, 50],
      headerRowCount: 1,
      borders,
      children: [
        { type: 'tr', id: 'hdr', height: 10, children: [makeTextCell('h1', 'Header', 'gray'), makeTextCell('h2', 'Value', 'gray')] },
        { type: 'tr', id: 'r1', height: 10, heightMode: 'at-least', children: [makeTextCell('r1a', '1\n2\n3\n4'), makeTextCell('r1b', 'A')] },
        { type: 'tr', id: 'r2', height: 10, children: [makeTextCell('r2a', 'Row2'), makeTextCell('r2b', 'B')] },
        { type: 'tr', id: 'r3', height: 10, children: [makeTextCell('r3a', 'Row3'), makeTextCell('r3b', 'C')] },
      ],
    };

    // r1 expands to 19mm -> Page 1 (35mm): hdr(10) + r1(19) = 29mm (r2 doesn't fit)
    // Page 2 (35mm): hdr(10) + r2(10) + r3(10) = 30mm
    const docData: DocumentData = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
          children: [
            { type: 'frame', id: 'f1', position: 'absolute', left: 10, top: 10, width: 100, height: 35, children: masterTable },
          ],
        },
        {
          id: 'p2',
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.25 },
          textStyle: { fontFamily: FONT_FAMILY, fontSize: 4 },
          children: [
            { type: 'frame', id: 'f2', position: 'absolute', left: 10, top: 10, width: 100, height: 35, children: [] },
          ],
        },
      ],
      tableStories: [
        { id: 'ts-pdf', frameIds: ['f1', 'f2'], table: masterTable },
      ],
    };

    const { pages: postPageStream } = await extractPostData({
      documentData: docData,
      fonts: [FONT_ENTRY],
      colorSet: {
        black: { c: 0, m: 0, y: 0, k: 255 },
        gray: { c: 0, m: 0, y: 0, k: 40 },
      },
    });

    const postPages: PagePostData[] = [];
    for await (const page of postPageStream) {
      if (!('kind' in page)) {
        postPages.push(page);
      }
    }

    expect(postPages).toHaveLength(2);
    // Page 1 has table(1) + 4 tds (hdr 2 + r1 2), Page 2 has table(1) + 6 tds (hdr 2 + r2 2 + r3 2)
    const p1Tds = postPages[0]!.postData.filter((i) => i.data.type === 'td');
    const p2Tds = postPages[1]!.postData.filter((i) => i.data.type === 'td');
    expect(p1Tds).toHaveLength(4);
    expect(p2Tds).toHaveLength(6);
    const p1Texts = postPages[0]!.postData.filter((i) => i.data.type === 'text-frame');
    const p2Texts = postPages[1]!.postData.filter((i) => i.data.type === 'text-frame');
    expect(p1Texts.length).toBeGreaterThan(0);
    expect(p1Texts.some((t) => (t.chars?.length ?? 0) > 0)).toBe(true);
    expect(p2Texts.some((t) => (t.chars?.length ?? 0) > 0)).toBe(true);

    await mkdir(TEMP_BASE, { recursive: true });
    const dir = await mkdtemp(join(TEMP_BASE, 'table-split-pdf-'));
    outputDirs.push(dir);

    async function* toAsyncPages(items: PagePostData[]): AsyncGenerator<PagePostData> {
      for (const item of items) yield item;
    }

    const { finalPdfPath } = await renderPdf({
      pages: toAsyncPages(postPages),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: dir,
    });

    const pdfBytes = await readFile(finalPdfPath);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(2);

    // Both pages contain vector border strokes ('S' or 'f') and text operators ('Tj' or 'TJ')
    const s1 = extractPageContentStream(pdfDoc.getPage(0));
    const s2 = extractPageContentStream(pdfDoc.getPage(1));
    expect(s1).toMatch(/\bS\b/);
    expect(s2).toMatch(/\bS\b/);
    expect(s1).toMatch(/\bTj\b|\bTJ\b/);
    expect(s2).toMatch(/\bTj\b|\bTJ\b/);
  });
});
