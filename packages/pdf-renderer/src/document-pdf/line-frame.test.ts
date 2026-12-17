import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFStream } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const extractAllPageOpsText = async (pdfBytes: Uint8Array): Promise<string> => {
  const doc = await PDFDocument.load(pdfBytes);
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  if (!contents) return '';
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  const parts: string[] = [];
  for (const ref of refs) {
    const looked = page.node.context.lookup(ref);
    if (looked instanceof PDFContentStream) {
      parts.push(looked.getContentsString());
    } else if (looked instanceof PDFStream) {
      parts.push(inflateSync(looked.getContents()).toString('utf8'));
    }
  }
  return parts.join('\n');
};

describe('line-frame PDF E2E', () => {
  it('renders horizontal, diagonal rotated, dashed+arrow, and double lines to CMYK PDF', async () => {
    const dir = await mkdtemp('/tmp/publix-line-pdf-');
    outputDirs.push(dir);

    const docData: DocumentData = {
      width: 210,
      height: 297,
      columns: 3,
      gap: 5,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          paddingTop: 10,
          paddingRight: 10,
          paddingBottom: 10,
          paddingLeft: 10,
          columns: 3,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              id: 'l-dashed-arrow',
              type: 'frame',
              shape: 'line',
              position: 'absolute',
              left: 10,
              top: 20,
              width: 60,
              height: 0.8,
              lineStyle: {
                strokeWidth: 0.8,
                strokeColor: 'red',
                strokeStyle: 'dashed',
                lineCap: 'round',
                endArrow: 'triangle',
              },
            },
            {
              id: 'l-double-rot',
              type: 'frame',
              shape: 'line',
              position: 'absolute',
              left: 30,
              top: 60,
              width: 50,
              height: 1.2,
              rotation: 45,
              lineStyle: {
                strokeWidth: 1.2,
                strokeColor: 'black',
                strokeStyle: 'double',
                startArrow: 'circle-open',
                endArrow: 'stealth',
              },
            },
          ],
        },
      ],
    };

    const extracted = await extractPostData({
      documentData: docData,
      fonts: [FONT_ENTRY],
      colorSet: {
        black: { c: 0, m: 0, y: 0, k: 255 },
        red: { c: 0, m: 255, y: 255, k: 0 },
      },
    });

    const result = await renderPdf({
      pages: extracted.pages,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir: dir,
    });

    const bytes = await readFile(result.finalPdfPath);
    const opsText = await extractAllPageOpsText(bytes);
    expect(opsText).toContain('0 1 1 0 K'); // red stroke
    expect(opsText).toContain('1 J'); // round cap
    expect(opsText).toContain('[] 0 d'); // dash reset before arrowhead
    expect(opsText).toContain('0 0 0 1 k'); // filled stealth arrowhead
    expect(opsText).toContain('f');
    expect(opsText).toContain('S');
  });

  it('maintains deterministic output for non-line documents without line operators', async () => {
    const docData: DocumentData = {
      width: 210,
      height: 297,
      columns: 3,
      gap: 5,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          paddingTop: 10,
          paddingRight: 10,
          paddingBottom: 10,
          paddingLeft: 10,
          columns: 3,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              id: 'rect-plain',
              type: 'frame',
              position: 'absolute',
              left: 10,
              top: 20,
              width: 40,
              height: 30,
              backgroundColor: 'black',
              borderTopWidth: 0.5,
              borderColor: 'red',
            },
          ],
        },
      ],
    };

    const runOnce = async () => {
      const dir = await mkdtemp('/tmp/publix-nonline-pdf-');
      outputDirs.push(dir);
      const extracted = await extractPostData({
        documentData: docData,
        fonts: [FONT_ENTRY],
        colorSet: {
          black: { c: 0, m: 0, y: 0, k: 255 },
          red: { c: 0, m: 255, y: 255, k: 0 },
        },
      });
      const result = await renderPdf({
        pages: extracted.pages,
        fonts: [FONT_ENTRY],
        realImages: new Map(),
        outputDir: dir,
      });
      return {
        opsText: await extractAllPageOpsText(await readFile(result.finalPdfPath)),
      };
    };

    const first = await runOnce();
    const second = await runOnce();
    expect(first.opsText).toBe(second.opsText);
    expect(first.opsText).toContain('0 0 0 1 k');
    expect(first.opsText).toContain('0 1 1 0 K');
  });
});
