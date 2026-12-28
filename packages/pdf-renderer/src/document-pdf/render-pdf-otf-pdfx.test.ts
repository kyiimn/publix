import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  cmyk,
  decodePDFRawStream,
} from 'pdf-lib';
import type { PrintPostData, TextFrameData } from 'layout-element/engine';
import type { PagePostData } from './extract-post-data.js';
import type { FontEntry } from './types.js';
import { pdfLibFontkit } from './fontkit-adapter.js';
import { normalizeEmbeddedCidType0Fonts } from './normalize-cid-type0-fonts.js';
import { buildMinimalCidKeyedOtf } from './__test__/otf-fixture.js';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId } from './pdfx4/xmp-metadata.js';
import { stampPdfx4 } from './pdfx4/stamp-pdfx4.js';
import { validatePdfx4 } from './pdfx4/validate-pdfx4.js';
import { validatePdfx1a } from './pdfx1a/validate-pdfx1a.js';
import { renderPdf } from './render-pdf.js';
import { parseCffFont } from './pdfx4/cff-parser.js';
import { extractCffGlyphWidths } from './pdfx4/font-widths.js';
import { validateEmbeddedFontProgramHeader } from './pdfx4/rules.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const TEST_OTF_FONT_PATH = process.env.TEST_OTF_FONT_PATH;

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  outputDirs.push(dir);
  return dir;
};

const makeIntent = async () => loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

const makeFontEntry = (otfBytes: Uint8Array, family = 'TestCidOtf'): FontEntry => ({
  family,
  base64Data: Buffer.from(otfBytes).toString('base64'),
});

type TextChar = NonNullable<PrintPostData<TextFrameData>['chars']>[number];

const makeChar = (char: string, x: number, fontFamily: string): TextChar => ({
  char,
  fontFamily,
  fontSize: 8,
  fontWeight: 400,
  fontStyle: 'normal',
  widthRatio: 1,
  letterSpacing: 0,
  spaceRatio: 1,
  outline: 0,
  outlineColor: { c: 0, m: 0, y: 0, k: 255 },
  color: { c: 0, m: 0, y: 0, k: 255 },
  rect: { x, y: 10, width: 10, height: 10 },
});

const makePages = (
  text: string,
  fontFamily = 'TestCidOtf',
): () => AsyncGenerator<PagePostData> => async function* () {
  const postData: PrintPostData<TextFrameData>[] = [{
    rect: { x: 0, y: 0, width: 100, height: 50 },
    data: { type: 'text-frame', id: 'tf-otf' },
    chars: [...text].map((char, index) => makeChar(char, 10 + index * 8, fontFamily)),
  }];
  yield {
    widthMm: 100,
    heightMm: 50,
    bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
    postData,
  };
};

const findCidFontType0 = (doc: PDFDocument): PDFDict => {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (obj.lookup(PDFName.of('Type')) !== PDFName.of('Font')) continue;
    if (obj.lookup(PDFName.of('Subtype')) !== PDFName.of('CIDFontType0')) continue;
    return obj;
  }
  throw new Error('CIDFontType0 dictionary not found');
};

const getFontFile3Stream = (doc: PDFDocument): PDFRawStream => {
  const font = findCidFontType0(doc);
  const descriptor = font.lookup(PDFName.of('FontDescriptor'), PDFDict);
  if (descriptor === undefined) throw new Error('FontDescriptor missing');
  const fontFile3 = descriptor.lookup(PDFName.of('FontFile3'));
  if (!(fontFile3 instanceof PDFRawStream)) throw new Error('FontFile3 PDFRawStream missing');
  return fontFile3;
};

const decodeStreamBytes = (stream: PDFRawStream): Uint8Array =>
  decodePDFRawStream(stream).decode();

const assertValidCffHeader = (bytes: Uint8Array): void => {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(4);
  expect(bytes[0]).toBe(1);
  const hdrSize = bytes[2] ?? 0;
  const offSize = bytes[3] ?? 0;
  expect(hdrSize).toBeGreaterThanOrEqual(4);
  expect(offSize).toBeGreaterThanOrEqual(1);
  expect(offSize).toBeLessThanOrEqual(4);
};

const collectStream = (stream: Readable): Promise<Uint8Array> => new Promise((resolve, reject) => {
  const parts: Buffer[] = [];
  stream.on('data', (chunk: Buffer | Uint8Array) => parts.push(Buffer.from(chunk)));
  stream.on('end', () => resolve(Buffer.concat(parts)));
  stream.on('error', reject);
});

type FixtureFont = {
  layout: (text: string) => { glyphs: Array<{ id: number; advanceWidth: number }> };
  createSubset: () => {
    includeGlyph: (glyph: { id: number }) => number;
    encode: () => Uint8Array;
    encodeStream?: () => Readable;
  };
};

describe('WU-OTF-06: synthetic CID-keyed OTF fixture', () => {
  it('self-check: fontkit layout GIDs/widths and subset output pass PDF font validators', async () => {
    const otf = buildMinimalCidKeyedOtf();
    const font = pdfLibFontkit.create(otf) as unknown as FixtureFont;
    const run = font.layout('A가');
    expect(run.glyphs.map((glyph) => glyph.id)).toEqual([1, 2]);
    expect(run.glyphs.map((glyph) => glyph.advanceWidth)).toEqual([600, 1000]);

    const subset = font.createSubset();
    for (const glyph of run.glyphs) subset.includeGlyph(glyph);
    const stream = subset.encodeStream?.();
    expect(stream).toBeInstanceOf(Readable);
    if (stream === undefined) throw new Error('expected encodeStream()');
    const bytes = await collectStream(stream);
    expect(validateEmbeddedFontProgramHeader('FontFile3', bytes, 'CIDFontType0C')).toBeUndefined();
    const parsed = parseCffFont(bytes);
    expect(parsed?.isCidKeyed).toBe(true);
    expect(parsed?.nGlyphs).toBe(3);
    expect(extractCffGlyphWidths(bytes)).toEqual([1000, 600, 1000]);
  });
});

describe('WU-OTF-06: renderPdf OTF (CFF) PDF/X-4 · PDF/X-1a E2E', () => {
  it('PDF/X-4 E2E: subset CID-keyed OTF renders and validates with CIDFontType0C CFF', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf();
    const outputDir = await makeOutputDir('render-otf-x4-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(otf)],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'otf-x4', documentKey: 'otf-x4@1' },
      pages: makePages('A가')(),
    });
    expect(result.pageCount).toBe(1);
    const report = await validatePdfx4(result.finalPdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const doc = await PDFDocument.load(await readFile(result.finalPdfPath), { updateMetadata: false });
    const cidFont = findCidFontType0(doc);
    expect(cidFont.has(PDFName.of('CIDToGIDMap'))).toBe(false);
    const fontFile3 = getFontFile3Stream(doc);
    expect(fontFile3.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('CIDFontType0C'));
    const bytes = decodeStreamBytes(fontFile3);
    assertValidCffHeader(bytes);
  });

  it('PDF/X-1a:2001 and PDF/X-1a:2003 E2E: CID-keyed OTF renders and validates', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf();
    for (const version of ['2001', '2003'] as const) {
      const outputDir = await makeOutputDir(`render-otf-x1a-${version}-`);
      const result = await renderPdf({
        outputDir,
        fonts: [makeFontEntry(otf)],
        realImages: new Map(),
        pdfx1a: {
          outputIntent: intent,
          documentTitle: `otf-x1a-${version}`,
          documentKey: `otf-x1a-${version}@1`,
          version,
          flatten: { dpi: 150, quality: 100 },
        },
        pages: makePages('A가')(),
      });
      expect(result.pageCount).toBe(1);
      const report = await validatePdfx1a(result.finalPdfPath, { version });
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);
    }
  });

  it('non-subset OTF is normalized after flush and validates as PDF/X-4', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf();
    const doc = await PDFDocument.create();
    doc.registerFontkit(pdfLibFontkit);
    const page = doc.addPage([200, 100]);
    page.setTrimBox(0, 0, 200, 100);
    const font = await doc.embedFont(otf, { subset: false, customName: 'TestCidOtf' });
    page.drawRectangle({ x: 5, y: 5, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    page.drawText('A가', { x: 10, y: 50, size: 12, color: cmyk(0, 0, 0, 1), font });

    await doc.flush();
    const summary = normalizeEmbeddedCidType0Fonts(doc);
    expect(summary).toEqual({ strippedCidToGidMaps: 1, extractedCffStreams: 1 });

    const outputDir = await makeOutputDir('render-otf-nonsubset-');
    const inputPath = join(outputDir, 'input.pdf');
    const outputPath = join(outputDir, 'stamped.pdf');
    await writeFile(inputPath, await doc.save({ useObjectStreams: false }));

    const stampedAt = new Date('2026-12-24T03:04:05Z');
    const producer = 'publix-test';
    const xmpMetadata = buildPdfx4XmpMetadata({
      title: 'job-uid',
      producer,
      creatorTool: 'publix-test',
      documentId: createPdfx4DocumentId('job-uid@1'),
      createdAt: stampedAt,
    });
    await stampPdfx4({
      inputPath,
      outputPath,
      xmpMetadata,
      outputIntent: intent,
      producer,
      stampedAt,
    });
    const report = await validatePdfx4(outputPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('preserves GID 1 (FD 0) and GID 2 (FD 1) widths across the FD boundary in rendered CFF', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf();
    const outputDir = await makeOutputDir('render-otf-x4-fd-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(otf)],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'otf-x4-fd', documentKey: 'otf-x4-fd@1' },
      pages: makePages('A가')(),
    });
    const doc = await PDFDocument.load(await readFile(result.finalPdfPath), { updateMetadata: false });
    const cffBytes = decodeStreamBytes(getFontFile3Stream(doc));
    const parsed = parseCffFont(cffBytes);
    expect(parsed?.isCidKeyed).toBe(true);
    expect(parsed?.nGlyphs).toBe(3);
    const widths = extractCffGlyphWidths(cffBytes);
    expect(widths).toEqual([1000, 600, 1000]);
    expect(widths?.[1]).toBe(600);
    expect(widths?.[2]).toBe(1000);
  });

  it('variable OTF (withFvar) renderPdf non-subset path normalizes CIDFontType0 and validates as PDF/X-4', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf({ withFvar: true });
    const outputDir = await makeOutputDir('render-otf-x4-fvar-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(otf)],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'otf-x4-fvar', documentKey: 'otf-x4-fvar@1' },
      pages: makePages('A가')(),
    });
    expect(result.pageCount).toBe(1);
    const report = await validatePdfx4(result.finalPdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
    const doc = await PDFDocument.load(await readFile(result.finalPdfPath), { updateMetadata: false });
    expect(findCidFontType0(doc).has(PDFName.of('CIDToGIDMap'))).toBe(false);
    const bytes = decodeStreamBytes(getFontFile3Stream(doc));
    assertValidCffHeader(bytes);
  });

  it('rejects TrueType/OpenType font collections (.ttc/.otc) with a clear error', async () => {
    const intent = await makeIntent();
    const outputDir = await makeOutputDir('render-otf-ttc-');
    const ttcBytes = Buffer.from('ttcf\x00\x01\x00\x00\x00\x00\x00\x01', 'latin1');
    await expect(renderPdf({
      outputDir,
      fonts: [makeFontEntry(ttcBytes, 'TestCollection')],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'ttc-reject' },
      pages: makePages('A', 'TestCollection')(),
    })).rejects.toThrow(/Unsupported font collection \(\.ttc\/\.otc\) for family "TestCollection"/);
  });

  it('renders multiple OTF fonts when one registered OTF is unused in PDF/X-4', async () => {
    const intent = await makeIntent();
    const usedOtf = buildMinimalCidKeyedOtf();
    const unusedOtf = buildMinimalCidKeyedOtf();
    const outputDir = await makeOutputDir('render-otf-x4-unused-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(usedOtf, 'UsedOtf'), makeFontEntry(unusedOtf, 'UnusedOtf')],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'otf-unused', documentKey: 'otf-unused@1' },
      pages: makePages('A가', 'UsedOtf')(),
    });
    expect(result.pageCount).toBe(1);
    const report = await validatePdfx4(result.finalPdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('renders PDF/X-4 when missingGlyphPolicy skip removes every glyph from an OTF page', async () => {
    const intent = await makeIntent();
    const otf = buildMinimalCidKeyedOtf();
    const outputDir = await makeOutputDir('render-otf-x4-skipall-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(otf)],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'otf-skip-all',
        documentKey: 'otf-skip-all@1',
        missingGlyphPolicy: 'skip',
      },
      pages: makePages('XYZ')(),
    });
    expect(result.pageCount).toBe(1);
    const report = await validatePdfx4(result.finalPdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  const realFontTest = TEST_OTF_FONT_PATH !== undefined && TEST_OTF_FONT_PATH.trim().length > 0
    ? it
    : it.skip;
  realFontTest('real OTF smoke (TEST_OTF_FONT_PATH): renders Korean/Latin/symbols and validates as PDF/X-4', async () => {
    const fontPath = TEST_OTF_FONT_PATH?.trim();
    if (fontPath === undefined || fontPath.length === 0) throw new Error('TEST_OTF_FONT_PATH is required');
    const fontBytes = readFileSync(fontPath);
    const intent = await makeIntent();
    const outputDir = await makeOutputDir('render-otf-real-');
    const result = await renderPdf({
      outputDir,
      fonts: [makeFontEntry(fontBytes, 'TestRealOtf')],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'otf-real-smoke',
        documentKey: 'otf-real@1',
        missingGlyphPolicy: 'skip',
      },
      pages: makePages('가나다 ABC 0123 ・ー', 'TestRealOtf')(),
    });
    expect(result.pageCount).toBe(1);
    const report = await validatePdfx4(result.finalPdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });
});
