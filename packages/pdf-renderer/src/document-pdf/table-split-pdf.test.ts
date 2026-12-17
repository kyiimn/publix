import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
const TEMP_BASE = join(tmpdir(), 'publix-pdf-test');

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

async function* toAsyncPages(items: PagePostData[]): AsyncGenerator<PagePostData> {
  for (const item of items) yield item;
}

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
    const extractText = (items: typeof p1Texts): string =>
      items.map((t) => (t.chars ?? []).map((c) => c.char).join('')).join('|');
    const p1Joined = extractText(p1Texts);
    const p2Joined = extractText(p2Texts);
    expect(p1Joined).toContain('Header');
    expect(p1Joined).toContain('1234');
    expect(p1Joined).not.toContain('Row2');
    expect(p1Joined).not.toContain('Row3');
    expect(p2Joined).toContain('Header');
    expect(p2Joined).toContain('Row2');
    expect(p2Joined).toContain('Row3');
    expect(p2Joined).not.toContain('1234');

    await mkdir(TEMP_BASE, { recursive: true });
    const dir = await mkdtemp(join(TEMP_BASE, 'table-split-pdf-'));
    outputDirs.push(dir);

    const { finalPdfPath } = await renderPdf({
      pages: toAsyncPages(postPages),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: dir,
    });

    const pdfBytes = await readFile(finalPdfPath);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(2);

    // Both pages contain vector border strokes ('S'), background fills ('f'), and text operators ('Tj' or 'TJ')
    const s1 = extractPageContentStream(pdfDoc.getPage(0));
    const s2 = extractPageContentStream(pdfDoc.getPage(1));
    expect(s1).toMatch(/\bS\b/);
    expect(s2).toMatch(/\bS\b/);
    expect(s1).toMatch(/\bf\b/);
    expect(s2).toMatch(/\bf\b/);
    expect(s1).toMatch(/\bTj\b|\bTJ\b/);
    expect(s2).toMatch(/\bTj\b|\bTJ\b/);
    // Non-overset fragments must not emit clip operators for table items
    expect(postPages[0]!.postData.every((i) => i.clipRect === undefined)).toBe(true);
  });

  it('emits clipRect and PDF clip operator W when a natural table oversets its container frame', async () => {
    const oversetTable: TableData = {
      type: 'table',
      id: 't-overset',
      colWidths: [100],
      children: [
        { type: 'tr', id: 'r1', height: 10, heightMode: 'at-least', children: [makeTextCell('o1', 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5')] },
        { type: 'tr', id: 'r2', height: 12, heightMode: 'at-least', children: [makeTextCell('o2', 'Row 2')] },
      ],
    };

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
            { type: 'frame', id: 'f-over', position: 'absolute', left: 10, top: 10, width: 100, height: 15, children: oversetTable },
          ],
        },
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
      if (!('kind' in page)) postPages.push(page);
    }

    expect(postPages).toHaveLength(1);
    const tablePost = postPages[0]!.postData.find((i) => i.data.type === 'table');
    expect(tablePost?.clipRect).toEqual({ x: 10, y: 10, width: 100, height: 15 });

    await mkdir(TEMP_BASE, { recursive: true });
    const dir = await mkdtemp(join(TEMP_BASE, 'table-overset-clip-'));
    outputDirs.push(dir);

    const { finalPdfPath } = await renderPdf({
      pages: toAsyncPages(postPages),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: dir,
    });

    const pdfDoc = await PDFDocument.load(await readFile(finalPdfPath));
    const stream = extractPageContentStream(pdfDoc.getPage(0));
    expect(stream).toMatch(/\bW\b/);
  });

  it('applies rotation transform to clipRect when overset table frame is rotated', async () => {
    const oversetTable: TableData = {
      type: 'table',
      id: 'tbl-overset-rot',
      rowSizing: 'natural',
      colWidths: [50, 50],
      borders: {
        h: [
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
        ],
        v: [
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
          [{ width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }, { width: 0.3, color: 'black', style: 'solid' }],
        ],
      },
      children: [
        {
          type: 'tr',
          id: 'r1',
          height: 12,
          children: [
            {
              ...makeTextCell('c1a', 'R1A'),
              backgroundColor: 'gray',
              diagonals: ['tl-br'],
              diagonalColor: 'black',
              diagonalWidth: 0.2,
            },
            makeTextCell('c1b', 'R1B'),
          ],
        },
        { type: 'tr', id: 'r2', height: 12, children: [makeTextCell('c2a', 'R2A'), makeTextCell('c2b', 'R2B')] },
        { type: 'tr', id: 'r3', height: 12, children: [makeTextCell('c3a', 'R3A'), makeTextCell('c3b', 'R3B')] },
      ],
    };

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
            { type: 'frame', id: 'f-over-rot', position: 'absolute', left: 30, top: 30, width: 100, height: 15, rotation: 30, children: oversetTable },
          ],
        },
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
      if (!('kind' in page)) postPages.push(page);
    }

    expect(postPages).toHaveLength(1);
    const tablePost = postPages[0]!.postData.find((i) => i.data.type === 'table');
    expect(tablePost?.clipRect).toBeDefined();
    expect(tablePost?.rotation).toBeCloseTo(30, 6);
    const tdPost = postPages[0]!.postData.find((i) => i.data.type === 'td' && i.backgroundColor !== undefined);
    expect(tdPost?.rotation).toBeCloseTo(30, 6);
    expect(tdPost?.clipRect).toBeDefined();
    expect(tdPost?.diagonals?.length).toBe(1);

    await mkdir(TEMP_BASE, { recursive: true });
    const dir = await mkdtemp(join(TEMP_BASE, 'table-overset-rot-clip-'));
    outputDirs.push(dir);

    const { finalPdfPath } = await renderPdf({
      pages: toAsyncPages(postPages),
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: dir,
    });

    const pdfDoc = await PDFDocument.load(await readFile(finalPdfPath));
    const stream = extractPageContentStream(pdfDoc.getPage(0));
    expect(stream).toMatch(/\bW\b/);
    // Clip polygon is emitted in page-space (4 vertices m/l/l/l h W n) with NO cm before W,
    // so inner draw helpers do not get double-transformed.
    const clipBlocks = [...stream.matchAll(/q\s+([\d.-]+\s+[\d.-]+\s+m\s+[\d.-]+\s+[\d.-]+\s+l\s+[\d.-]+\s+[\d.-]+\s+l\s+[\d.-]+\s+[\d.-]+\s+l\s+h\s+W\s+n[\s\S]*?)Q/g)];
    expect(clipBlocks.length).toBeGreaterThan(0);
    const firstBlock = clipBlocks[0]![1]!;
    // No cm operator before W n
    const beforeClip = firstBlock.split(/\bW\s+n\b/)[0]!;
    expect(beforeClip).not.toMatch(/\bcm\b/);
    // Inside the clipped block, rotation matrix appears at most once (not double-rotated)
    const rotMatches = firstBlock.match(/0\.866\d*\s+-0\.(?:5|49\d*)\s+0\.(?:5|49\d*)\s+0\.866\d*\s+0\s+0\s+cm/g) ?? [];
    expect(rotMatches.length).toBeLessThanOrEqual(1);
  });
});
