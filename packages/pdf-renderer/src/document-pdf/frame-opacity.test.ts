import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFDict, PDFName, PDFStream, type PDFPage } from 'pdf-lib';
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

/**
 * Returns `true` when any `/ExtGState` on the page carries an opacity entry
 * (`/ca` or `/CA`). This isolates opacity from the unrelated overprint `gs`
 * (`/op`) that pure K100 text emits via `[Black]` auto-overprint.
 */
const pageHasOpacityExtGState = (page: PDFPage): boolean => {
  const extGStates = page.node.Resources()?.lookup(PDFName.of('ExtGState'), PDFDict);
  if (extGStates === undefined) return false;
  for (const [, dict] of extGStates.entries()) {
    if (dict instanceof PDFDict && (dict.has(PDFName.of('ca')) || dict.has(PDFName.of('CA')))) {
      return true;
    }
  }
  return false;
};

const buildDoc = (opacity?: number): DocumentData => ({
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
          id: 'f-op',
          position: 'absolute',
          left: 20,
          top: 20,
          width: 80,
          height: 40,
          backgroundColor: 'black',
          borderColor: 'black',
          borderTopWidth: 0.5,
          borderRightWidth: 0.5,
          borderBottomWidth: 0.5,
          borderLeftWidth: 0.5,
          ...(opacity !== undefined ? { opacity } : {}),
          children: { type: 'text-frame', id: 'tf-op', content: '가나다', column: 1, gap: 0 },
        },
      ],
    },
  ],
});

describe('FrameData.opacity — PDF ExtGState output', () => {
  it('emits ExtGState (/ca /CA) when opacity < 1 and omits ExtGState when opaque', async () => {
    const opaqueDir = await mkdtemp(join(TEMP_BASE, 'pdf-opacity-opaque-'));
    outputDirs.push(opaqueDir);
    const opaqueDoc = buildDoc(undefined);
    const { pages: opaquePages } = await extractPostData({
      documentData: opaqueDoc,
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const opaqueResult = await renderPdf({
      outputDir: opaqueDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: opaquePages,
    });
    const opaquePdf = await PDFDocument.load(await readFile(opaqueResult.finalPdfPath));
    expect(pageHasOpacityExtGState(opaquePdf.getPages()[0]!)).toBe(false);

    const alphaDir = await mkdtemp(join(TEMP_BASE, 'pdf-opacity-alpha-'));
    outputDirs.push(alphaDir);
    const alphaDoc = buildDoc(0.5);
    const { pages: alphaPages } = await extractPostData({
      documentData: alphaDoc,
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const alphaResult = await renderPdf({
      outputDir: alphaDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: alphaPages,
    });
    const alphaPdf = await PDFDocument.load(await readFile(alphaResult.finalPdfPath));
    const alphaPage = alphaPdf.getPages()[0]!;
    const alphaStream = extractPageContentStream(alphaPage);
    expect(alphaStream).toMatch(/\/GS-\d+\s+gs/);
    expect(pageHasOpacityExtGState(alphaPage)).toBe(true);
  });
});
