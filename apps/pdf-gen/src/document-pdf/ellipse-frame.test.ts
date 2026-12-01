import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFStream, type PDFPage } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import { overlayImageOnPdf } from '../lib/overlay-image.js';
import { storage } from '../lib/storage.js';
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
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const buildEllipseFrameDocument = (): DocumentData => ({
  width: 257,
  height: 370,
  columns: 6,
  gap: 3,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
  pages: [{
    width: 257,
    height: 370,
    columns: 6,
    gap: 3,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
    children: [{
      type: 'frame',
      id: 'ellipse-frame',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 120,
      height: 60,
      zIndex: 1,
      shape: 'ellipse',
      backgroundColor: 'black',
      borderColor: 'black',
      borderTopWidth: 1,
      borderRightWidth: 2,
      borderBottomWidth: 1,
      borderLeftWidth: 1,
    }],
  }],
});

const renderDocument = async (doc: DocumentData): Promise<string> => {
  const outputDir = await mkdtemp(join(TEMP_BASE, 'ellipse-render-test-'));
  outputDirs.push(outputDir);
  const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
  const result = await renderPdf({ pages, fonts: [FONT_ENTRY], realImages: new Map(), outputDir });
  return result.finalPdfPath;
};

const decodeRawContent = (raw: Uint8Array): string => {
  try {
    return Buffer.from(inflateSync(raw)).toString('utf8');
  } catch {
    return Buffer.from(raw).toString('utf8');
  }
};

const readContentTokens = (page: PDFPage): string[] => {
  const contents = page.node.Contents();
  if (!contents) return [];
  const streams: PDFStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const el = contents.lookup(i);
      if (el instanceof PDFStream) streams.push(el);
    }
  } else if (contents instanceof PDFStream) {
    streams.push(contents);
  }
  return streams
    .flatMap((s) => {
      const text = s instanceof PDFContentStream ? s.getContentsString() : decodeRawContent(s.getContents());
      return text.split(/\s+/);
    })
    .filter(Boolean);
};

const PIXEL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('renderPdf — 타원 프레임', () => {
  it('타원 프레임(배경+테두리)은 Cubic Bézier(c)·fill(f)·stroke(S)를 생성하고 직선(l)을 만들지 않는다', async () => {
    const finalPdfPath = await renderDocument(buildEllipseFrameDocument());
    const loaded = await PDFDocument.load(await readFile(finalPdfPath));
    const tokens = readContentTokens(loaded.getPage(0));
    expect(tokens).toContain('c');
    expect(tokens).toContain('f');
    expect(tokens).toContain('S');
    expect(tokens).not.toContain('l');
  });

  it('타원 이미지 클리핑(clipShape): clip(W)+endPath(n) 연산자가 포함된다', async () => {
    const dir = await mkdtemp(join(TEMP_BASE, 'ellipse-clip-test-'));
    outputDirs.push(dir);
    const pngPath = join(dir, 'pixel.png');
    writeFileSync(pngPath, Buffer.from(PIXEL_PNG_BASE64, 'base64'));

    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: pngPath,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      image: { x: 0, y: 0, width: 50, height: 30 },
      clipShape: 'ellipse',
      skipPathExtraction: true,
    });
    const tokens = readContentTokens(page);
    expect(tokens).toContain('c');
    expect(tokens).not.toContain('l');
    expect(tokens).toContain('W');
    expect(tokens).toContain('n');
  });

  it('renderPdf 통합: 타원 프레임 + 이미지(realImages) 문서에서 타원 클리핑이 적용된다', async () => {
    const dir = await mkdtemp(join(TEMP_BASE, 'ellipse-img-render-'));
    outputDirs.push(dir);
    const pngPath = join(dir, 'pixel.png');
    writeFileSync(pngPath, Buffer.from(PIXEL_PNG_BASE64, 'base64'));

    const doc: DocumentData = {
      width: 257,
      height: 370,
      columns: 6,
      gap: 3,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [{
        width: 257,
        height: 370,
        columns: 6,
        gap: 3,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
        children: [{
          type: 'frame',
          id: 'ellipse-img-frame',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 80,
          height: 80,
          zIndex: 1,
          shape: 'ellipse',
          children: {
            type: 'image',
            id: 'img-1',
            url: 'pixel.png',
            dpi: 72,
            objectFit: 'fill',
            x: 0,
            y: 0,
            width: 80,
            height: 80,
          },
        }],
      }],
    };

    const outputDir = await mkdtemp(join(TEMP_BASE, 'ellipse-img-out-'));
    outputDirs.push(outputDir);
    vi.spyOn(storage, 'getPath').mockReturnValue(pngPath);
    const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
    const realImages = new Map([
      ['img-1', { uid: 'img-1', type: 'image' as const, storagePath: 'pixel.png', skipPathExtraction: true }],
    ]);
    const result = await renderPdf({ pages, fonts: [FONT_ENTRY], realImages, outputDir });

    const loaded = await PDFDocument.load(await readFile(result.finalPdfPath));
    const tokens = readContentTokens(loaded.getPage(0));
    expect(tokens).toContain('c');
    expect(tokens).not.toContain('l');
    expect(tokens).toContain('W');
    expect(tokens).toContain('n');
  });

  it('shape 없는 사각형 프레임은 타원 베지어(c)를 생성하지 않는다 (byte-identity 게이트)', async () => {
    const rectDoc: DocumentData = {
      width: 257,
      height: 370,
      columns: 6,
      gap: 3,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [{
        width: 257,
        height: 370,
        columns: 6,
        gap: 3,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
        children: [{
          type: 'frame',
          id: 'rect-frame',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 120,
          height: 60,
          zIndex: 1,
          backgroundColor: 'black',
          borderColor: 'black',
          borderTopWidth: 1,
          borderRightWidth: 2,
          borderBottomWidth: 1,
          borderLeftWidth: 1,
        }],
      }],
    };
    const finalPdfPath = await renderDocument(rectDoc);
    const loaded = await PDFDocument.load(await readFile(finalPdfPath));
    const tokens = readContentTokens(loaded.getPage(0));
    expect(tokens).not.toContain('c');
  });
});
