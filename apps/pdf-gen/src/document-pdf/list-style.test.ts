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

describe('ParagraphStyle.listStyle — PDF rendering', () => {
  it('emits list markers into PDF text operators and preserves baseline when listStyle is omitted', async () => {
    const makeDoc = (withList: boolean): DocumentData => ({
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
      pages: [
        {
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
          children: [
            {
              type: 'frame',
              id: 'f-list',
              position: 'absolute',
              left: 10,
              top: 10,
              width: 80,
              height: 50,
              children: {
                type: 'text-frame',
                id: 'tf-list',
                content: '가나\n다라',
                ...(withList
                  ? {
                      paragraphs: [
                        { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', level: 0, hierarchical: true } } },
                        { paragraphStyle: { textAlign: 'left', listStyle: { type: 'decimal', level: 1, hierarchical: true } } },
                      ],
                    }
                  : {}),
              },
            },
          ],
        },
      ],
    });

    const dirPlain = await mkdtemp(join(TEMP_BASE, 'pdf-list-plain-'));
    const dirList = await mkdtemp(join(TEMP_BASE, 'pdf-list-on-'));
    outputDirs.push(dirPlain, dirList);

    const postPlain = await extractPostData({
      documentData: makeDoc(false),
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const postList = await extractPostData({
      documentData: makeDoc(true),
      fonts: [FONT_ENTRY],
      colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
    });

    const plainPages = [];
    for await (const p of postPlain.pages) {
      if ('postData' in p) plainPages.push(p);
    }
    const listPages = [];
    for await (const p of postList.pages) {
      if ('postData' in p) listPages.push(p);
    }

    const plainText = plainPages[0]!.postData.flatMap((p) => p.chars ?? []).map((c) => c.char).join('');
    const listText = listPages[0]!.postData.flatMap((p) => p.chars ?? []).map((c) => c.char).join('');
    expect(plainText).toBe('가나다라');
    expect(listText).toBe('1.가나1.1.다라');

    const resPlain = await renderPdf({
      outputDir: dirPlain,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        for (const p of plainPages) yield p;
      })(),
    });
    const resList = await renderPdf({
      outputDir: dirList,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        for (const p of listPages) yield p;
      })(),
    });
    const plainStream = extractPageContentStream((await PDFDocument.load(await readFile(resPlain.finalPdfPath))).getPages()[0]!);
    const listStream = extractPageContentStream((await PDFDocument.load(await readFile(resList.finalPdfPath))).getPages()[0]!);
    expect(listStream).toMatch(/\b(Tj|TJ)\b/);
    const plainBtCount = (plainStream.match(/\bBT\b/g) ?? []).length;
    const listBtCount = (listStream.match(/\bBT\b/g) ?? []).length;
    // "1.가나1.1.다라"(10글자) - "가나다라"(4글자) = 6개 마커 글리프 추가
    expect(listBtCount - plainBtCount).toBe(6);
  });
});
