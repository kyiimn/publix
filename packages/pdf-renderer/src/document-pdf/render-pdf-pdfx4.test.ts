import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, cmyk, decodePDFRawStream } from 'pdf-lib';
import { detectGsVersionSync, getIccProfileId, inspectIccProfile, isGsVersionAtLeast, MIN_PDFX_GS_VERSION, resolveGsBin } from '@publix/imaging';
import type { DocumentData, ImageData, PrintPostData, TextFrameData } from 'layout-element/engine';
import { extractPostData, type ExtractedSpreadRecord, type PagePostData } from './extract-post-data.js';
import { renderPdf, type RenderPdfOptions } from './render-pdf.js';
import { MM_TO_PT, PRINT_MARK_MARGIN_PT } from './print-marks.js';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { makeMinimalIcc } from './__test__/icc-fixture.js';
import { readContentOperations } from './pdf-content-reader.js';
import { readPageContentText } from './__test__/stream-text.js';
import type { FontEntry, RealImageInfo } from './types.js';
import type { Pdfx4Options } from './pdfx4/types.js';

const validateMock = vi.hoisted(() => ({
  forceFailure: null as null | string,
}));

const snippetMock = vi.hoisted(() => ({
  handler: null as null | ((inputPath: string) => Promise<string>),
  calls: [] as Array<{ inputPath: string; options: unknown }>,
}));

const dedupMock = vi.hoisted(() => ({
  record: null as null | { preCountByProfileId: Map<string, number>; removedDuplicates: number },
  targetProfileId: null as null | string,
}));

const convertMock = vi.hoisted(() => ({
  writer: null as null | ((outputPath: string) => Promise<void>),
}));

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    convertImageToPdf: async (
      inputPath: string,
      outputPath: string,
      originalDpi: number,
      options?: Parameters<typeof actual.convertImageToPdf>[3],
    ) => {
      if (convertMock.writer !== null) {
        await convertMock.writer(outputPath);
        return;
      }
      return actual.convertImageToPdf(inputPath, outputPath, originalDpi, options);
    },
  };
});

vi.mock('./image-to-pdf-snippet.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./image-to-pdf-snippet.js')>();
  return {
    ...actual,
    imageToPdfSnippet: async (...args: Parameters<typeof actual.imageToPdfSnippet>) => {
      snippetMock.calls.push({ inputPath: args[0], options: args[2] });
      if (snippetMock.handler !== null) return snippetMock.handler(args[0]);
      return actual.imageToPdfSnippet(...args);
    },
  };
});

const collectIccBasedRefs = (doc: PDFDocument): Set<string> => {
  const refs = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node instanceof PDFArray) {
      if (node.size() >= 2 && node.lookup(0) === PDFName.of('ICCBased')) {
        const ref = node.get(1);
        if (ref instanceof PDFRef) refs.add(ref.toString());
      }
      for (let i = 0; i < node.size(); i++) visit(node.get(i));
      return;
    }
    if (node instanceof PDFDict) {
      for (const key of node.keys()) visit(node.get(key));
      return;
    }
    if (node instanceof PDFStream) visit(node.dict);
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    visit(obj);
  }
  return refs;
};

vi.mock('./pdfx4/deduplicate-icc-streams.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pdfx4/deduplicate-icc-streams.js')>();
  return {
    ...actual,
    deduplicateIccStreams: async (...args: Parameters<typeof actual.deduplicateIccStreams>) => {
      if (dedupMock.targetProfileId !== null) {
        const preDoc = await PDFDocument.load(await readFile(args[0].inputPath), { updateMetadata: false });
        const iccRefs = collectIccBasedRefs(preDoc);
        const preCountByProfileId = new Map<string, number>();
        for (const [ref, obj] of preDoc.context.enumerateIndirectObjects()) {
          if (!iccRefs.has(ref.toString())) continue;
          if (obj instanceof PDFRawStream && obj.dict.lookup(PDFName.of('N'))?.toString() === '4') {
            const decoded = obj.dict.lookup(PDFName.of('Filter')) !== undefined
              ? decodePDFRawStream(obj).decode()
              : obj.contents;
            const id = getIccProfileId(decoded).toLowerCase();
            preCountByProfileId.set(id, (preCountByProfileId.get(id) ?? 0) + 1);
          }
        }
        const res = await actual.deduplicateIccStreams(...args);
        dedupMock.record = { preCountByProfileId, removedDuplicates: res.removedDuplicates };
        return res;
      }
      return actual.deduplicateIccStreams(...args);
    },
  };
});

vi.mock('./pdfx4/validate-pdfx4.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pdfx4/validate-pdfx4.js')>();
  return {
    ...actual,
    validatePdfx4: async (...args: Parameters<typeof actual.validatePdfx4>) => {
      if (validateMock.forceFailure !== null) {
        return {
          passed: false,
          violations: [{ ruleId: 'R-TEST-FAIL', message: validateMock.forceFailure }],
        };
      }
      return actual.validatePdfx4(...args);
    },
  };
});

const { validatePdfx4 } = await import('./pdfx4/validate-pdfx4.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const gsSupportsPdfxIcc = (() => {
  const version = detectGsVersionSync(resolveGsBin());
  return version !== null && isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION);
})();
const FONT_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT2_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/PretendardVariable.ttf');
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');

const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_PATH).toString('base64'),
};
const FONT2_ENTRY: FontEntry = {
  family: 'Pretendard',
  base64Data: readFileSync(FONT2_PATH).toString('base64'),
};
/** KMIBMyoungjo에 없는 글자. */
const MISSING_HANGUL = '핳';

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  outputDirs.push(dir);
  return dir;
};

const makeDoc = (
  content: string,
  options: { pages?: number; pageWidth?: number; pageHeight?: number; fontFamily?: string } = {},
): DocumentData => {
  const pageCount = options.pages ?? 1;
  const width = options.pageWidth ?? 210;
  const height = options.pageHeight ?? 297;
  const fontFamily = options.fontFamily ?? 'Myoungjo';
  return {
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily },
    pages: Array.from({ length: pageCount }, (_, index) => ({
      width,
      height,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily },
      children: [{
        type: 'frame',
        id: `f-${index}`,
        position: 'absolute',
        left: 10,
        top: 10,
        width: width - 20,
        height: 60,
        children: { type: 'text-frame', id: `tf-${index}`, content: `${content}${index + 1}` },
      }],
    })),
  };
};

const makeTwoFontDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
  pages: [{
    width: 210,
    height: 297,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
    children: [
      {
        type: 'frame', id: 'f1', position: 'absolute', left: 10, top: 10, width: 180, height: 40,
        children: { type: 'text-frame', id: 'tf1', content: '가나다라', textStyle: { fontFamily: 'Myoungjo' } },
      },
      {
        type: 'frame', id: 'f2', position: 'absolute', left: 10, top: 60, width: 180, height: 40,
        children: { type: 'text-frame', id: 'tf2', content: '마바사아', textStyle: { fontFamily: 'Pretendard' } },
      },
    ],
  }],
});

const extractPages = async (doc: DocumentData, fonts: FontEntry[]): Promise<PagePostData[]> => {
  const extracted = await extractPostData({
    documentData: doc,
    fonts,
    colorSet: { black: { c: 0, m: 0, y: 0, k: 255 } },
  });
  const pages: PagePostData[] = [];
  for await (const page of extracted.pages) {
    if ('postData' in page) pages.push(page);
  }
  return pages;
};

const renderDoc = async (
  doc: DocumentData,
  options: Partial<RenderPdfOptions> & { fonts?: FontEntry[] } = {},
): Promise<{ pdfPath: string; outputDir: string; pdf: PDFDocument; bytes: Uint8Array; pageCount: number }> => {
  const outputDir = options.outputDir ?? await makeOutputDir('render-pdfx4-');
  const fonts = options.fonts ?? [FONT_ENTRY];
  const pages = await extractPages(doc, fonts);
  const result = await renderPdf({
    outputDir,
    fonts,
    realImages: new Map(),
    pages: (async function* () { for (const page of pages) yield page; })(),
    ...options,
  });
  const bytes = new Uint8Array(await readFile(result.finalPdfPath));
  return {
    pdfPath: result.finalPdfPath,
    outputDir,
    pdf: await PDFDocument.load(bytes),
    bytes,
    pageCount: result.pageCount,
  };
};

const makeSpotPdf = async (dir: string): Promise<string> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const resources = PDFDict.withContext(doc.context);
  resources.set(
    PDFName.of('ColorSpace'),
    doc.context.obj({
      CS1: [
        PDFName.of('Separation'),
        PDFName.of('SpotCMYK'),
        PDFName.of('DeviceCMYK'),
        doc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0, 0, 1], N: 1 }),
      ],
    }),
  );
  page.node.set(PDFName.of('Resources'), resources);
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(doc.context.stream(Buffer.from('/CS1 cs 0.5 scn 0 0 10 10 re f', 'latin1'))),
  );
  const filePath = join(dir, 'spot.pdf');
  await writeFile(filePath, await doc.save({ useObjectStreams: false }));
  return filePath;
};

describe('renderPdf — PDF/X-4 모드', () => {
  it('bleed 0 문서: X-4는 모든 면에 TrimBox 4좌표가 정확하고 X-4 없으면 TrimBox가 없다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'japan-color-2001-coated', iccDir: ICC_DIR });
    const pdfx: Pdfx4Options = { outputIntent: intent, documentTitle: 'title', documentKey: 'doc@1' };
    const x4 = await renderDoc(makeDoc('가나', { pages: 2 }), { pdfx });
    expect(x4.pageCount).toBe(2);
    expect(x4.pdf.getPageCount()).toBe(2);
    const expectedW = 210 * MM_TO_PT;
    const expectedH = 297 * MM_TO_PT;
    for (let i = 0; i < 2; i++) {
      const trim = x4.pdf.getPage(i).node.TrimBox();
      expect(trim).toBeDefined();
      expect(Number(trim?.lookup(0)?.toString())).toBeCloseTo(0, 4);
      expect(Number(trim?.lookup(1)?.toString())).toBeCloseTo(0, 4);
      expect(Number(trim?.lookup(2)?.toString())).toBeCloseTo(expectedW, 4);
      expect(Number(trim?.lookup(3)?.toString())).toBeCloseTo(expectedH, 4);
    }
    const report = await validatePdfx4(x4.pdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const plain = await renderDoc(makeDoc('가나', { pages: 2 }));
    expect(plain.pageCount).toBe(2);
    for (let i = 0; i < 2; i++) {
      expect(plain.pdf.getPage(i).node.TrimBox()).toBeUndefined();
    }
  });

  it('EX-09/EX-11: Gray·RGB OutputIntent은 벡터 CMYK ICC 변환 미구현 시 Fail-Closed한다', async () => {
    for (const presetId of ['wan-ifra-newspaper26v5-gray', 'srgb-iec61966-2-1'] as const) {
      let iccDir = ICC_DIR;
      if (presetId === 'srgb-iec61966-2-1') {
        iccDir = await makeOutputDir('render-pdfx4-srgb-icc-');
        await writeFile(join(iccDir, 'sRGB_IEC61966-2-1.icc'), Buffer.from(makeMinimalIcc('prtr', 'RGB ')));
      }
      const intent = await loadPdfx4OutputIntent({ presetId, iccDir });
      const doc: DocumentData = {
        width: 100,
        height: 50,
        columns: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
        pages: [{
          width: 100,
          height: 50,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
          children: [{
            type: 'frame',
            id: `f-${presetId}`,
            position: 'absolute',
            left: 10,
            top: 10,
            width: 80,
            height: 30,
            backgroundColor: 'black',
            borderColor: 'black',
            borderTopWidth: 0.5,
            borderRightWidth: 0.5,
            borderBottomWidth: 0.5,
            borderLeftWidth: 0.5,
            opacity: 0.5,
            children: { type: 'text-frame', id: `tf-${presetId}`, content: '가나' },
          }],
        }],
      };
      await expect(renderDoc(doc, {
        pdfx: { outputIntent: intent, documentTitle: `intent-${presetId}` },
        printMarks: { cropMarks: true },
      })).rejects.toThrow(/ICC conversion from DeviceCMYK vector colours to (Gray|RGB) OutputIntent is not implemented/);
    }
  });

  it('EX-12/EX-13: conformance PDF/X-4p로 렌더링하면 /DestOutputProfileRef와 Info/XMP PDF/X-4p를 쓰고 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const info = inspectIccProfile(intent.iccProfile);
    const rendered = await renderDoc(makeDoc('가나'), {
      pdfx: {
        outputIntent: intent,
        documentTitle: 'pdfx4p-render',
        conformance: 'PDF/X-4p',
        externalProfileRef: {
          profileName: 'ISO Coated v2 (ECI)',
          profileCs: 'CMYK',
          checkSumHex: info.md5Hex,
          iccVersionHex: Buffer.from(info.iccVersionBytes).toString('hex'),
          urls: ['https://example.com/ISOcoated_v2_eci.icc'],
        },
      },
    });
    const report = await validatePdfx4(rendered.pdfPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
    const text = Buffer.from(rendered.bytes).toString('latin1');
    expect(text).toContain('/DestOutputProfileRef');
    expect(text).toContain('/GTS_PDFXVersion (PDF/X-4p)');
    expect(text).toContain('<pdfxid:GTS_PDFXVersion>PDF/X-4p</pdfxid:GTS_PDFXVersion>');
  });

  it('bleed > 0 + printMarks 문서에서 TrimBox/BleedBox가 정확하고 X-4 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-bleed-');
    const bleed = { left: 3, top: 3, right: 3, bottom: 3 };
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      printMarks: { cropMarks: true, bleedMarks: true },
      pdfx: { outputIntent: intent, documentTitle: 'bleed-doc', documentKey: 'bleed@1' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 100, bleedMm: bleed, postData: [] };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(result.pageCount).toBe(1);
    const trim = pdf.getPage(0).node.TrimBox();
    expect(Number(trim?.lookup(0)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(1)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(2)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 103 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(3)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 103 * MM_TO_PT, 3);
    const bleedBox = pdf.getPage(0).node.BleedBox();
    expect(bleedBox).toBeDefined();
    expect(Number(bleedBox?.lookup(0)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(Number(bleedBox?.lookup(1)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(Number(bleedBox?.lookup(2)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 106 * MM_TO_PT, 3);
    expect(Number(bleedBox?.lookup(3)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 106 * MM_TO_PT, 3);
    expect((await validatePdfx4(result.finalPdfPath)).passed).toBe(true);
  });

  it('음수 또는 NaN bleed를 거부한다', async () => {
    const outputDir = await makeOutputDir('render-pdfx4-badbleed-');
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(renderPdf({
        outputDir,
        fonts: [FONT_ENTRY],
        realImages: new Map(),
        pages: (async function* () {
          yield {
            widthMm: 100,
            heightMm: 100,
            bleedMm: { left: bad, top: 0, right: 0, bottom: 0 },
            postData: [],
          };
        })(),
      })).rejects.toThrow('Invalid bleed value');
    }
  });

  it('빈 documentTitle과 잘못된 OutputIntent를 거부한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-badinput-');
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: '   ' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 100, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData: [] };
      })(),
    })).rejects.toThrow('documentTitle must not be empty');

    const badIntent = { ...intent, iccProfile: new Uint8Array(132) };
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: badIntent, documentTitle: 'ok' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 100, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData: [] };
      })(),
    })).rejects.toThrow();
  });

  it('동일 outputDir에서 동시 다중 청크 renderPdf가 청크 파일 충돌 없이 성공한다', async () => {
    const sharedDir = await makeOutputDir('render-pdfx4-concurrent-');
    const [a, b] = await Promise.all([
      renderDoc(makeDoc('가나', { pages: 3 }), { outputDir: sharedDir, chunkPages: 1 }),
      renderDoc(makeDoc('다라', { pages: 3 }), { outputDir: sharedDir, chunkPages: 1 }),
    ]);
    expect(a.pageCount).toBe(3);
    expect(b.pageCount).toBe(3);
    expect(a.pdf.getPageCount()).toBe(3);
    expect(b.pdf.getPageCount()).toBe(3);
    expect(a.pdfPath).not.toBe(b.pdfPath);
  });

  it('링크 주석은 X-4에서 생략되고 목차(Outlines)는 보존되며 다중 청크에서도 유지된다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const pdfx: Pdfx4Options = { outputIntent: intent, documentTitle: 'title', documentKey: 'doc@2' };
    const result = await renderDoc(makeDoc('가나', { pages: 2 }), {
      chunkPages: 1,
      pdfx,
      linkAnnotations: [{ sourcePageIndex: 0, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 1 }],
      outlines: [{ title: '목차', pageIndex: 0 }],
    });
    expect(result.pageCount).toBe(2);
    expect(result.pdf.getPage(0).node.Annots()).toBeUndefined();
    expect(result.pdf.catalog.get(PDFName.of('Outlines'))).toBeDefined();
    expect((await validatePdfx4(result.pdfPath)).passed).toBe(true);

    const plain = await renderDoc(makeDoc('가나'), {
      linkAnnotations: [{ sourcePageIndex: 0, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 0 }],
    });
    expect(plain.pageCount).toBe(1);
    expect(plain.pdf.getPage(0).node.Annots()).toBeDefined();

    // Multi-chunk link-resave path (non-X-4) reports accurate pageCount.
    const multiPlain = await renderDoc(makeDoc('가나', { pages: 3 }), {
      chunkPages: 1,
      linkAnnotations: [{ sourcePageIndex: 0, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 2 }],
    });
    expect(multiPlain.pageCount).toBe(3);
    expect(multiPlain.pdf.getPageCount()).toBe(3);
    expect(multiPlain.pdf.getPage(0).node.Annots()).toBeDefined();
  });

  it('링크 주석만(목차 없음) 있는 다중 청크 X-4에서 모든 페이지에 /Annots가 없다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const result = await renderDoc(makeDoc('가나', { pages: 3 }), {
      chunkPages: 1,
      pdfx: { outputIntent: intent, documentTitle: 'links-only', documentKey: 'doc@links' },
      linkAnnotations: [
        { sourcePageIndex: 0, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 1 },
        { sourcePageIndex: 1, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 2 },
        { sourcePageIndex: 2, rectMm: { x: 10, y: 10, width: 20, height: 10 }, targetPageIndex: 0 },
      ],
    });
    expect(result.pageCount).toBe(3);
    for (let i = 0; i < 3; i++) {
      expect(result.pdf.getPage(i).node.Annots()).toBeUndefined();
    }
    expect(result.pdf.catalog.get(PDFName.of('Outlines'))).toBeUndefined();
    expect((await validatePdfx4(result.pdfPath)).passed).toBe(true);
  });

  it('폰트에 없는 글자는 error 정책에서 실패하고 보이지 않는 문자는 error 정책에서도 건너뛴다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    await expect(renderDoc(makeDoc(`가${MISSING_HANGUL}나`), {
      pdfx: { outputIntent: intent, documentTitle: 'title' },
    })).rejects.toThrow('Pdfx4: glyph missing in font "Myoungjo"');

    // Invisible glyph (U+200B zero-width space) must be skipped even under 'error'.
    const invisible = await renderDoc(makeDoc('가\u200B나'), {
      pdfx: { outputIntent: intent, documentTitle: 'title', missingGlyphPolicy: 'error' },
    });
    expect((await validatePdfx4(invisible.pdfPath)).passed).toBe(true);

    const skipped = await renderDoc(makeDoc(`가${MISSING_HANGUL}나`), {
      pdfx: { outputIntent: intent, documentTitle: 'title', missingGlyphPolicy: 'skip' },
    });
    expect((await validatePdfx4(skipped.pdfPath)).passed).toBe(true);
    const skippedWithRef = await renderDoc(makeDoc('가나'), {
      pdfx: { outputIntent: intent, documentTitle: 'title', missingGlyphPolicy: 'skip' },
    });
    const skippedTjCount = (readPageContentText(skipped.pdf, 0).match(/\bTj\b/g) ?? []).length;
    const refTjCount = (readPageContentText(skippedWithRef.pdf, 0).match(/\bTj\b/g) ?? []).length;
    expect(skippedTjCount).toBe(refTjCount);
  });

  it('폴백 폰트에서 글리프가 없으면 요청 폰트와 해석된 폰트 이름을 함께 알린다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-fallback-');
    const postData: PrintPostData<TextFrameData>[] = [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-fb' },
      chars: [{
        char: MISSING_HANGUL,
        fontFamily: 'UnknownFont',
        fontSize: 4,
        fontWeight: 400,
        fontStyle: 'normal',
        widthRatio: 1,
        letterSpacing: 0,
        spaceRatio: 1,
        outline: 0,
        outlineColor: { c: 0, m: 0, y: 0, k: 255 },
        color: { c: 0, m: 0, y: 0, k: 255 },
        rect: { x: 10, y: 10, width: 4, height: 4 },
      }],
    }];
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'fallback' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    })).rejects.toThrow(/UnknownFont \(resolved:/);
  });

  it('스타일(회전·볼드·외곽선·이탤릭·불투명도) 글리프가 X-4에서 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-styled-');
    const makeChar = (x: number, overrides: Partial<NonNullable<PrintPostData<TextFrameData>['chars']>[number]>) => ({
      char: '가',
      fontFamily: 'Myoungjo',
      fontSize: 5,
      fontWeight: 400,
      fontStyle: 'normal' as const,
      widthRatio: 1,
      letterSpacing: 0,
      spaceRatio: 1,
      outline: 0,
      outlineColor: { c: 0, m: 0, y: 0, k: 255 },
      color: { c: 0, m: 0, y: 0, k: 255 },
      rect: { x, y: 15, width: 5, height: 5 },
      ...overrides,
    });
    const postData: PrintPostData<TextFrameData>[] = [
      {
        rect: { x: 0, y: 0, width: 100, height: 50 },
        rotation: 15,
        opacity: 0.7,
        data: { type: 'text-frame', id: 'tf-rot' },
        chars: [
          makeChar(10, { fontWeight: 700, fontStyle: 'italic', widthRatio: 1.2 }),
          makeChar(20, { outline: 0.2 }),
        ],
      },
      {
        rect: { x: 0, y: 0, width: 100, height: 50 },
        data: { type: 'text-frame', id: 'tf-flat' },
        chars: [
          makeChar(30, { fontWeight: 700, fontStyle: 'italic', widthRatio: 0.9 }),
          makeChar(40, { outline: 0.2 }),
        ],
      },
    ];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'styled' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(result.pageCount).toBe(1);
    const content = readPageContentText(pdf, 0);
    const ops = readContentOperations(Buffer.from(content, 'latin1'))
      .filter((op) => op.kind === 'operator')
      .map((op) => op.name);
    for (const op of ['cm', 'Tr', 'Tf', 'Tm', 'w', 'K', 'k', 'gs']) {
      expect(ops).toContain(op);
    }
    expect((await validatePdfx4(result.finalPdfPath)).passed).toBe(true);
  });

  it.skipIf(!gsSupportsPdfxIcc)('spotColorPolicy: preserve 가 validatePdfx4 까지 전파된다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'japan-color-2001-coated', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-spot-');
    const spotPath = await makeSpotPdf(outputDir);
    const realImages = new Map<string, RealImageInfo>([
      ['spot-1', { absolutePath: spotPath, skipPathExtraction: true }],
    ]);
    const postData: PrintPostData<ImageData>[] = [{
      rect: { x: 0, y: 0, width: 50, height: 50 },
      data: { type: 'image', id: 'spot-1', dpi: 300, url: '', x: 0, y: 0, width: 50, height: 50 },
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages,
      pdfx: { outputIntent: intent, documentTitle: 'spot-preserve', spotColorPolicy: 'preserve' },
      pages: (async function* () {
        yield { widthMm: 50, heightMm: 50, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const pdfDoc = await PDFDocument.load(await readFile(result.finalPdfPath));
    let hasSeparation = false;
    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFArray && obj.size() >= 2 && obj.lookup(0) === PDFName.of('Separation')) {
        hasSeparation = true;
        break;
      }
    }
    expect(hasSeparation).toBe(true);
    expect((await validatePdfx4(result.finalPdfPath, { spotColorPolicy: 'preserve' })).passed).toBe(true);
  });

  it('빈 문서(0 페이지): 비-X4는 pageCount 0을 반환하고 PDF/X-4는 명시적 오류를 던진다', async () => {
    const outputDir = await makeOutputDir('render-pdfx4-empty-');
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        // intentionally yields 0 pages
      })(),
    });
    // pdf-lib inserts 1 blank page when saving an empty PDFDocument, while renderPdf reports 0 yielded pages.
    expect(result.pageCount).toBe(0);
    const emptyPdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(emptyPdf.getPageCount()).toBe(1);

    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const x4Dir = await makeOutputDir('render-pdfx4-empty-x4-');
    await expect(renderPdf({
      outputDir: x4Dir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'empty-x4' },
      pages: (async function* () {
        // intentionally yields 0 pages
      })(),
    })).rejects.toThrow('Pdfx4: cannot render an empty 0-page document');
  });

  it('단일 청크 PDF/X-4에서도 Outlines가 보존되고 중복 /ICCBased 스트림이 deduplicateIccStreams로 제거된다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'japan-color-2001-coated', iccDir: ICC_DIR });
    // Use a distinct valid CMYK profile (not equal to OutputIntent) so deduplicateIccStreams merges them.
    const artIntent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const artProfileId = getIccProfileId(artIntent.iccProfile).toLowerCase();
    const outputDir = await makeOutputDir('render-pdfx4-dedup-');
    let snippetSeq = 0;
    snippetMock.handler = async () => {
      const snippetPath = join(outputDir, `icc-snippet-${++snippetSeq}.pdf`);
      const iccDoc = await PDFDocument.create();
      const iccPage = iccDoc.addPage([50, 50]);
      const iccRef = iccDoc.context.register(iccDoc.context.flateStream(artIntent.iccProfile, { N: 4 }));
      const res = PDFDict.withContext(iccDoc.context);
      res.set(PDFName.of('ColorSpace'), iccDoc.context.obj({ CS0: [PDFName.of('ICCBased'), iccRef] }));
      iccPage.node.set(PDFName.of('Resources'), res);
      iccPage.node.set(
        PDFName.of('Contents'),
        iccDoc.context.register(iccDoc.context.stream(Buffer.from('/CS0 cs 0 0 0 1 scn 0 0 10 10 re f', 'latin1'))),
      );
      await writeFile(snippetPath, await iccDoc.save({ useObjectStreams: false }));
      return snippetPath;
    };
    dedupMock.targetProfileId = artProfileId;
    dedupMock.record = null;

    const realImages = new Map<string, RealImageInfo>([
      ['icc-1', { absolutePath: join(outputDir, 'icc-art-1.pdf'), skipPathExtraction: true }],
      ['icc-2', { absolutePath: join(outputDir, 'icc-art-2.pdf'), skipPathExtraction: true }],
    ]);
    let result: Awaited<ReturnType<typeof renderPdf>>;
    try {
      result = await renderPdf({
        outputDir,
        fonts: [FONT_ENTRY],
        realImages,
        pdfx: { outputIntent: intent, documentTitle: 'single-chunk-dedup', documentKey: 'dedup@1' },
        outlines: [{ title: '단일 목차', pageIndex: 0 }],
        pages: (async function* () {
          yield {
            widthMm: 50,
            heightMm: 50,
            bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
            postData: [
              {
                rect: { x: 0, y: 0, width: 20, height: 20 },
                data: { type: 'image', id: 'icc-1', dpi: 300, url: '', x: 0, y: 0, width: 20, height: 20 },
              } satisfies PrintPostData<ImageData>,
              {
                rect: { x: 25, y: 0, width: 20, height: 20 },
                data: { type: 'image', id: 'icc-2', dpi: 300, url: '', x: 0, y: 0, width: 20, height: 20 },
              } satisfies PrintPostData<ImageData>,
            ],
          };
        })(),
      });
    } finally {
      snippetMock.handler = null;
      dedupMock.targetProfileId = null;
    }

    // Read through a helper so TS does not narrow `dedupMock.record` to `null` across `await renderPdf(...)`.
    const readDedupRecord = (): { preCountByProfileId: Map<string, number>; removedDuplicates: number } | null =>
      dedupMock.record;
    const dedupRecord = readDedupRecord();
    expect(result.pageCount).toBe(1);
    expect(dedupRecord?.preCountByProfileId.get(artProfileId)).toBe(2);
    expect(dedupRecord?.removedDuplicates).toBe(1);
    dedupMock.record = null;

    const outDoc = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(outDoc.catalog.get(PDFName.of('Outlines'))).toBeDefined();
    const outIccRefs = collectIccBasedRefs(outDoc);
    let artIccStreamCount = 0;
    for (const [ref, obj] of outDoc.context.enumerateIndirectObjects()) {
      if (!outIccRefs.has(ref.toString())) continue;
      if (obj instanceof PDFRawStream && obj.dict.lookup(PDFName.of('N'))?.toString() === '4') {
        const decoded = obj.dict.lookup(PDFName.of('Filter')) !== undefined
          ? decodePDFRawStream(obj).decode()
          : obj.contents;
        if (getIccProfileId(decoded).toLowerCase() === artProfileId) {
          artIccStreamCount++;
        }
      }
    }
    expect(artIccStreamCount).toBe(1);
    expect((await validatePdfx4(result.finalPdfPath)).passed).toBe(true);
  });

  it('같은 폰트를 여러 글자에 써도 Font 리소스 항목이 1개이며 PDFDict 인스턴스다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const result = await renderDoc(makeDoc('가나다라마바'), {
      pdfx: { outputIntent: intent, documentTitle: 'title' },
    });
    const fonts = result.pdf.getPage(0).node.Resources()?.lookup(PDFName.of('Font'));
    expect(fonts).toBeInstanceOf(PDFDict);
    if (!(fonts instanceof PDFDict)) throw new Error('Expected /Font resource to be a PDFDict');
    const fontKeys = fonts.keys();
    expect(fontKeys.length).toBe(1);
    expect((await validatePdfx4(result.pdfPath)).passed).toBe(true);
  });

  it('두 폰트 교대 시 Font 리소스 항목은 2개이고 글자별 Tf가 올바른 폰트를 가리킨다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const result = await renderDoc(makeTwoFontDoc(), {
      fonts: [FONT_ENTRY, FONT2_ENTRY],
      pdfx: { outputIntent: intent, documentTitle: 'title' },
    });
    const fontDict = result.pdf.getPage(0).node.Resources()?.lookup(PDFName.of('Font'));
    expect(fontDict).toBeInstanceOf(PDFDict);
    if (!(fontDict instanceof PDFDict)) throw new Error('Expected /Font resource to be a PDFDict');
    const keys = fontDict.keys().map((k) => k.decodeText());
    expect(keys.length).toBe(2);
    const content = readPageContentText(result.pdf, 0);
    const tfKeys = [...content.matchAll(/\/([^\s/]+)\s+[\d.]+\s+Tf/g)].map((m) => m[1]).filter((v): v is string => v !== undefined);
    expect(tfKeys.length).toBeGreaterThan(0);
    for (const key of tfKeys) expect(keys).toContain(key);
    expect(new Set(tfKeys).size).toBe(2);
    expect((await validatePdfx4(result.pdfPath)).passed).toBe(true);
  });

  it('단일 프레임 내 두 폰트 교대 시 Font 리소스 항목은 2개이고 글자별 Tf가 교대된다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-intra-');
    const makeChar = (char: string, fontFamily: string, x: number) => ({
      char,
      fontFamily,
      fontSize: 4,
      fontWeight: 400,
      fontStyle: 'normal' as const,
      widthRatio: 1,
      letterSpacing: 0,
      spaceRatio: 1,
      outline: 0,
      outlineColor: { c: 0, m: 0, y: 0, k: 255 },
      color: { c: 0, m: 0, y: 0, k: 255 },
      rect: { x, y: 10, width: 4, height: 4 },
    });
    const postData: PrintPostData<TextFrameData>[] = [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-alt' },
      chars: [
        makeChar('가', 'Myoungjo', 10),
        makeChar('나', 'Pretendard', 15),
        makeChar('다', 'Myoungjo', 20),
        makeChar('라', 'Pretendard', 25),
      ],
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY, FONT2_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'intra-frame' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    expect(result.pageCount).toBe(1);
    const fontDict = pdf.getPage(0).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    expect(fontDict).toBeInstanceOf(PDFDict);
    expect(fontDict?.keys().length).toBe(2);
    const content = readPageContentText(pdf, 0);
    const tfKeys = [...content.matchAll(/\/([^\s/]+)\s+[\d.]+\s+Tf/g)]
      .map((m) => m[1])
      .filter((v): v is string => v !== undefined);
    expect(tfKeys.length).toBe(4);
    expect(tfKeys[0]).not.toBe(tfKeys[1]);
    expect(tfKeys[0]).toBe(tfKeys[2]);
    expect(tfKeys[1]).toBe(tfKeys[3]);
    expect((await validatePdfx4(result.finalPdfPath)).passed).toBe(true);
  });

  it('다중 청크에서 서브셋 이름 형식·고유성과 Type0/CIDFont/FontDescriptor 일치성이 지켜진다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const result = await renderDoc(makeDoc('가나다', { pages: 3 }), {
      chunkPages: 1,
      pdfx: { outputIntent: intent, documentTitle: 'title', documentKey: 'doc@multi' },
    });
    expect(result.pageCount).toBe(3);
    expect(result.pdf.getPageCount()).toBe(3);

    const seenTags = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const fontDict = result.pdf.getPage(i).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
      expect(fontDict).toBeInstanceOf(PDFDict);
      if (!(fontDict instanceof PDFDict)) continue;
      for (const key of fontDict.keys()) {
        const type0 = fontDict.lookup(key, PDFDict);
        const type0Base = type0.lookup(PDFName.of('BaseFont'))?.toString().slice(1) ?? '';
        expect(type0Base).toMatch(/^[A-Z]{6}\+/);
        seenTags.add(type0Base.slice(0, 6));
        const descendants = type0.lookup(PDFName.of('DescendantFonts'), PDFArray);
        const cidFont = descendants.lookup(0, PDFDict);
        const cidBase = cidFont.lookup(PDFName.of('BaseFont'))?.toString().slice(1) ?? '';
        const descriptor = cidFont.lookup(PDFName.of('FontDescriptor'), PDFDict);
        const fontName = descriptor.lookup(PDFName.of('FontName'))?.toString().slice(1) ?? '';
        expect(cidBase).toBe(type0Base);
        expect(fontName).toBe(type0Base);
      }
    }
    expect(seenTags.size).toBe(3);
    expect((await validatePdfx4(result.pdfPath)).passed).toBe(true);
  });

  it('XMP 메타데이터 생성 실패 시 임시 결과가 정리되고 PDF를 반환하지 않는다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-fail-');
    const pages = await extractPages(makeDoc('가나'), [FONT_ENTRY]);
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () { for (const page of pages) yield page; })(),
      pdfx: { outputIntent: intent, documentTitle: 'bad\u0000title' },
    })).rejects.toThrow('XML 1.0 forbidden');
    const files = await readdir(outputDir);
    expect(files).toEqual([]);
  });

  it('validatePdfx4 실패 시 임시/스탬프 결과가 모두 정리되고 PDF를 반환하지 않는다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-validate-fail-');
    const pages = await extractPages(makeDoc('가나', { pages: 2 }), [FONT_ENTRY]);
    validateMock.forceFailure = 'forced validator rejection';
    try {
      await expect(renderPdf({
        outputDir,
        chunkPages: 1,
        fonts: [FONT_ENTRY],
        realImages: new Map(),
        pages: (async function* () { for (const page of pages) yield page; })(),
        pdfx: { outputIntent: intent, documentTitle: 'valid-title' },
      })).rejects.toThrow('R-TEST-FAIL');
    } finally {
      validateMock.forceFailure = null;
    }
    const files = await readdir(outputDir);
    expect(files).toEqual([]);
  });

  it('kind: spread PDF/X-4에서 TrimBox/BleedBox/printMarks/폰트 재사용과 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-spread-');
    const bleed = { left: 3, top: 3, right: 3, bottom: 3 };
    const makeSpreadChar = (char: string, x: number) => ({
      char,
      fontFamily: 'Myoungjo',
      fontSize: 4,
      fontWeight: 400,
      fontStyle: 'normal' as const,
      widthRatio: 1,
      letterSpacing: 0,
      spaceRatio: 1,
      outline: 0,
      outlineColor: { c: 0, m: 0, y: 0, k: 255 },
      color: { c: 0, m: 0, y: 0, k: 255 },
      rect: { x, y: 10, width: 4, height: 4 },
    });
    const spreadRecord: ExtractedSpreadRecord = {
      kind: 'spread',
      widthMm: 200,
      heightMm: 100,
      bleedMm: bleed,
      pageNumbers: [2, 3],
      pages: [
        {
          originXMm: 0,
          bleedMm: { left: 3, top: 3, right: 0, bottom: 3 },
          postData: [{
            rect: { x: 0, y: 0, width: 100, height: 100 },
            data: { type: 'text-frame', id: 'tf-left' },
            chars: [makeSpreadChar('가', 10), makeSpreadChar('나', 15)],
          } satisfies PrintPostData<TextFrameData>],
        },
        {
          originXMm: 100,
          bleedMm: { left: 0, top: 3, right: 3, bottom: 3 },
          postData: [{
            rect: { x: 0, y: 0, width: 100, height: 100 },
            data: { type: 'text-frame', id: 'tf-right' },
            chars: [makeSpreadChar('다', 10), makeSpreadChar('라', 15)],
          } satisfies PrintPostData<TextFrameData>],
        },
      ],
      crossPageSnippets: [],
    };
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      printMarks: { cropMarks: true, bleedMarks: true },
      pdfx: { outputIntent: intent, documentTitle: 'spread-doc', documentKey: 'spread@1' },
      pages: (async function* () {
        yield spreadRecord;
      })(),
    });
    expect(result.pageCount).toBe(1);
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const trim = pdf.getPage(0).node.TrimBox();
    const bleedBox = pdf.getPage(0).node.BleedBox();
    expect(Number(trim?.lookup(0)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(1)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(2)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 203 * MM_TO_PT, 3);
    expect(Number(trim?.lookup(3)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 103 * MM_TO_PT, 3);
    expect(Number(bleedBox?.lookup(0)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(Number(bleedBox?.lookup(1)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(Number(bleedBox?.lookup(2)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 206 * MM_TO_PT, 3);
    expect(Number(bleedBox?.lookup(3)?.toString())).toBeCloseTo(PRINT_MARK_MARGIN_PT + 106 * MM_TO_PT, 3);
    const fontDict = pdf.getPage(0).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    expect(fontDict?.keys().length).toBe(1);
    expect((await validatePdfx4(result.finalPdfPath)).passed).toBe(true);
  });

  it('비-X4 회귀(결정론·G4 바이트 동일성·TrimBox/OutputIntents 미삽입): 고정 시각의 동일 입력 연속 렌더가 바이트 단위로 동일하다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    let first: Awaited<ReturnType<typeof renderDoc>>;
    let second: Awaited<ReturnType<typeof renderDoc>>;
    try {
      first = await renderDoc(makeDoc('가나다', { pages: 2 }));
      second = await renderDoc(makeDoc('가나다', { pages: 2 }));
    } finally {
      vi.useRealTimers();
    }
    expect(first.pageCount).toBe(2);
    expect(second.pageCount).toBe(2);
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect(first.pdf.getPage(i).getSize()).toEqual(second.pdf.getPage(i).getSize());
      expect(first.pdf.getPage(i).node.TrimBox()).toBeUndefined();
      expect(second.pdf.getPage(i).node.TrimBox()).toBeUndefined();
      expect(readPageContentText(first.pdf, i)).toBe(readPageContentText(second.pdf, i));
    }
    expect(first.pdf.catalog.get(PDFName.of('OutputIntents'))).toBeUndefined();
    expect(second.pdf.catalog.get(PDFName.of('OutputIntents'))).toBeUndefined();
  });

  it('missingFontPolicy: 기본(fallback)은 첫 폰트로 폴백하고 error는 즉시 실패한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const makeMissingFontPage = (): PagePostData => ({
      widthMm: 100,
      heightMm: 50,
      bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
      postData: [{
        rect: { x: 0, y: 0, width: 100, height: 50 },
        data: { type: 'text-frame', id: 'tf-mf' },
        chars: [{
          char: 'A',
          fontFamily: 'NotEmbeddedFamily',
          fontSize: 4,
          fontWeight: 400,
          fontStyle: 'normal',
          widthRatio: 1,
          letterSpacing: 0,
          spaceRatio: 1,
          outline: 0,
          outlineColor: { c: 0, m: 0, y: 0, k: 255 },
          color: { c: 0, m: 0, y: 0, k: 255 },
          rect: { x: 10, y: 10, width: 4, height: 4 },
        }],
      }],
    });
    const fallbackDir = await makeOutputDir('render-pdfx4-missing-font-ok-');
    const fallbackOut = await renderPdf({
      outputDir: fallbackDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'missing-font-fallback',
        documentKey: 'mf@1',
      },
      pages: (async function* () { yield makeMissingFontPage(); })(),
    });
    expect(fallbackOut.pageCount).toBe(1);
    expect((await validatePdfx4(fallbackOut.finalPdfPath)).passed).toBe(true);
    const fallbackPdf = await PDFDocument.load(await readFile(fallbackOut.finalPdfPath));
    const fallbackPage = fallbackPdf.getPage(0);
    const fallbackFonts = fallbackPage.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    expect(fallbackFonts?.entries().length).toBe(1);
    const fallbackContent = readPageContentText(fallbackPdf, 0);
    expect(fallbackContent).toMatch(/\/[A-Za-z0-9_-]+\s+[0-9.]+\s+Tf/);

    const failDir = await makeOutputDir('render-pdfx4-missing-font-err-');
    await expect(renderPdf({
      outputDir: failDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'missing-font-error',
        documentKey: 'mf@2',
        missingFontPolicy: 'error',
      },
      pages: (async function* () { yield makeMissingFontPage(); })(),
    })).rejects.toThrow('Pdfx4: font family "NotEmbeddedFamily" is not embedded');
    expect(await readdir(failDir)).toEqual([]);
  });

  it('Variable TTF(fvar 테이블) 폰트는 glyf 깨짐 방지를 위해 서브셋 없이 전체 임베드하고 validatePdfx4 및 Ghostscript 검증을 통과한다', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { resolve: resolvePath, dirname: dirnamePath } = await import('node:path');
    const varFontPath = resolvePath(
      dirnamePath(new URL(import.meta.url).pathname),
      '../../../layout-element/examples/fonts/PretendardVariable.ttf',
    );
    const varFontBytes = await readFile(varFontPath);
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const text = '한글 테스트 ABC 123 가나다라마바사';
    const page: PagePostData = {
      widthMm: 210,
      heightMm: 100,
      bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
      postData: [{
        rect: { x: 0, y: 0, width: 210, height: 100 },
        data: { type: 'text-frame', id: 'tf-var' },
        chars: [...text].map((ch, i) => ({
          char: ch,
          fontFamily: 'PretendardVariable',
          fontSize: 4,
          fontWeight: 400,
          fontStyle: 'normal',
          widthRatio: 1,
          letterSpacing: 0,
          spaceRatio: 1,
          outline: 0,
          outlineColor: { c: 0, m: 0, y: 0, k: 255 },
          color: { c: 0, m: 0, y: 0, k: 255 },
          rect: { x: 10 + i * 4, y: 20, width: 4, height: 4 },
        })),
      }],
    };
    const outDir = await makeOutputDir('render-pdfx4-varfont-');
    const out = await renderPdf({
      outputDir: outDir,
      fonts: [{ family: 'PretendardVariable', base64Data: varFontBytes.toString('base64') }],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'varfont-test',
        documentKey: 'varfont@1',
      },
      pages: (async function* () { yield page; })(),
    });
    expect(out.pageCount).toBe(1);
    const report = await validatePdfx4(out.finalPdfPath);
    expect(report.passed).toBe(true);

    const gs = await execFileAsync('gs', ['-dBATCH', '-dNOPAUSE', '-dSAFER', '-sDEVICE=nullpage', out.finalPdfPath]);
    expect(gs.stderr).toBe('');
    expect(gs.stdout).not.toMatch(/error executing PDF token/i);
    expect(gs.stdout).not.toMatch(/errors that were repaired/i);
  });
});

describe('renderPdf — Page transparency /Group (ISO 15930-7 §6.20)', () => {
  const makeOpacityDoc = (opacity?: number): DocumentData => ({
    width: 100,
    height: 50,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.2 },
    textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
    pages: [{
      width: 100,
      height: 50,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
      children: [{
        type: 'frame',
        id: 'f-op',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 60,
        height: 30,
        backgroundColor: 'black',
        borderColor: 'black',
        borderTopWidth: 0.5,
        borderRightWidth: 0.5,
        borderBottomWidth: 0.5,
        borderLeftWidth: 0.5,
        ...(opacity !== undefined ? { opacity } : {}),
        children: { type: 'text-frame', id: 'tf-op', content: '가' },
      }],
    }],
  });

  it('attaches /Group << /Type /Group /S /Transparency /CS /DeviceCMYK >> only to transparency pages', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const transparent = await renderDoc(makeOpacityDoc(0.5), {
      pdfx: { outputIntent: intent, documentTitle: 'transparent-group' },
    });
    const group = transparent.pdf.getPage(0).node.lookup(PDFName.of('Group'), PDFDict);
    expect(group.lookup(PDFName.of('S'))).toBe(PDFName.of('Transparency'));
    expect(group.lookup(PDFName.of('CS'))).toBe(PDFName.of('DeviceCMYK'));
    expect((await validatePdfx4(transparent.pdfPath)).passed).toBe(true);

    const opaque = await renderDoc(makeOpacityDoc(undefined), {
      pdfx: { outputIntent: intent, documentTitle: 'opaque-no-group' },
    });
    expect(opaque.pdf.getPage(0).node.get(PDFName.of('Group'))).toBeUndefined();
    expect((await validatePdfx4(opaque.pdfPath)).passed).toBe(true);
  });

  it('FC-10: ignores unused transparent ExtGState resources but attaches /Group when actually drawn', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const postData: PrintPostData<ImageData>[] = [{
      rect: { x: 0, y: 0, width: 20, height: 20 },
      data: { type: 'image', id: 'tr-1', dpi: 300, url: '', x: 0, y: 0, width: 20, height: 20 },
    }];
    const renderWithSnippetContent = async (content: string) => {
      const outputDir = await makeOutputDir('render-pdfx4-transparency-');
      const snippetPath = join(outputDir, 'snippet.pdf');
      const snippetDoc = await PDFDocument.create();
      const snippetPage = snippetDoc.addPage([100, 100]);
      const ctx = snippetDoc.context;
      snippetPage.node.set(
        PDFName.of('Resources'),
        ctx.obj({ ExtGState: { GS1: ctx.obj({ Type: 'ExtGState', ca: 0.5 }) } }),
      );
      snippetPage.node.set(
        PDFName.of('Contents'),
        ctx.register(ctx.stream(Buffer.from(content, 'latin1'))),
      );
      await writeFile(snippetPath, await snippetDoc.save({ useObjectStreams: false }));
      snippetMock.handler = async () => snippetPath;
      try {
        const result = await renderPdf({
          outputDir,
          fonts: [FONT_ENTRY],
          realImages: new Map<string, RealImageInfo>([
            ['tr-1', { absolutePath: snippetPath, skipPathExtraction: true }],
          ]),
          pdfx: { outputIntent: intent, documentTitle: 'transparency-usage', documentKey: 'tr@1' },
          pages: (async function* () {
            yield { widthMm: 20, heightMm: 20, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
          })(),
        });
        return PDFDocument.load(await readFile(result.finalPdfPath));
      } finally {
        snippetMock.handler = null;
      }
    };

    const unused = await renderWithSnippetContent('0 0 0 1 k 0 0 10 10 re f');
    expect(unused.getPage(0).node.get(PDFName.of('Group'))).toBeUndefined();

    const used = await renderWithSnippetContent('/GS1 gs 0 0 0 1 k 0 0 10 10 re f');
    expect(used.getPage(0).node.get(PDFName.of('Group'))).toBeDefined();
  });
});

describe('WP-15: Pdfx4Options assumeSrgbForUntaggedRgb/rejectLegacyAi propagation', () => {
  it('forwards PDF/X options through renderPdf to imageToPdfSnippet artwork options', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-options-');
    const postData: PrintPostData<ImageData>[] = [{
      rect: { x: 0, y: 0, width: 20, height: 20 },
      data: { type: 'image', id: 'opt-1', dpi: 300, url: '', x: 0, y: 0, width: 20, height: 20 },
    }];
    snippetMock.calls.length = 0;
    snippetMock.handler = async () => {
      const snippetPath = join(outputDir, 'option-snippet.pdf');
      const snippetDoc = await PDFDocument.create();
      const snippetPage = snippetDoc.addPage([50, 50]);
      snippetPage.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
      await writeFile(snippetPath, await snippetDoc.save({ useObjectStreams: false }));
      return snippetPath;
    };
    try {
      await renderPdf({
        outputDir,
        fonts: [FONT_ENTRY],
        realImages: new Map<string, RealImageInfo>([
          ['opt-1', { absolutePath: join(outputDir, 'art-1.pdf'), skipPathExtraction: true }],
        ]),
        pdfx: {
          outputIntent: intent,
          documentTitle: 'options-propagation',
          assumeSrgbForUntaggedRgb: false,
          rejectLegacyAi: true,
          jpxPolicy: 'preserve',
          allowJpxDecode: true,
        },
        pages: (async function* () {
          yield { widthMm: 20, heightMm: 20, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
        })(),
      });
      expect(snippetMock.calls).toHaveLength(1);
      expect(snippetMock.calls[0]?.options).toMatchObject({
        artwork: {
          pdfx4: {
            profile: 'pdfx4',
            assumeSrgbForUntaggedRgb: false,
            rejectLegacyAi: true,
            jpxPolicy: 'preserve',
            allowJpxDecode: true,
            targetColorSpace: 'CMYK',
          },
        },
      });
    } finally {
      snippetMock.handler = null;
    }
  });

  it('jpxPolicy preserve without allowJpxDecode fails closed before rendering (WU-12-11)', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-jpx-guard-');
    await expect(renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: {
        outputIntent: intent,
        documentTitle: 'jpx-guard',
        jpxPolicy: 'preserve',
      },
      pages: (async function* () {
        yield { widthMm: 20, heightMm: 20, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData: [] };
      })(),
    })).rejects.toThrow(/jpxPolicy: 'preserve' requires allowJpxDecode: true in PDF\/X-4 validation/);
  });
});

describe('WU-07: PDF/X-4 개체 레벨 /Metadata 제거 E2E 회귀', () => {
  const makeArtworkPdfWithCompressedMetadata = async (): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const ctx = doc.context;
    const pageMetaRef = ctx.register(ctx.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), {
      Type: 'Metadata',
      Subtype: 'XML',
    }));
    page.node.set(PDFName.of('Metadata'), pageMetaRef);
    const imageMetaRef = ctx.register(ctx.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), {
      Type: 'Metadata',
      Subtype: 'XML',
    }));
    const image = ctx.flateStream(Buffer.from([0, 0, 0, 255]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceCMYK',
    });
    image.dict.set(PDFName.of('Metadata'), imageMetaRef);
    const imageRef = ctx.register(image);
    const resources = page.node.lookup(PDFName.of('Resources'), PDFDict) ?? PDFDict.withContext(ctx);
    resources.set(PDFName.of('XObject'), ctx.obj({ Im1: imageRef }));
    page.node.set(PDFName.of('Resources'), resources);
    return doc.save({ useObjectStreams: false });
  };

  const countNestedMetadataKeys = (doc: PDFDocument, skipRef?: string): number => {
    let count = 0;
    const visit = (node: unknown): void => {
      if (node instanceof PDFStream) {
        visit(node.dict);
        return;
      }
      if (node instanceof PDFDict) {
        if (node.get(PDFName.of('Metadata')) !== undefined) count++;
        for (const key of node.keys()) visit(node.get(key));
        return;
      }
      if (node instanceof PDFArray) {
        for (let i = 0; i < node.size(); i++) visit(node.get(i));
      }
    };
    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (skipRef !== undefined && ref.toString() === skipRef) continue;
      visit(obj);
    }
    return count;
  };

  it('strips compressed object-level /Metadata from Image XObject and Page through renderPdf to final PDF/X-4', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'japan-color-2001-coated', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('render-pdfx4-metadata-e2e-');
    const artworkPath = join(outputDir, 'metadata-art.pdf');
    const artworkBytes = await makeArtworkPdfWithCompressedMetadata();
    await writeFile(artworkPath, artworkBytes);
    convertMock.writer = async (targetPath) => writeFile(targetPath, artworkBytes);
    snippetMock.handler = null;
    try {
      const result = await renderPdf({
        outputDir,
        fonts: [FONT_ENTRY],
        realImages: new Map<string, RealImageInfo>([
          ['meta-1', { absolutePath: artworkPath, skipPathExtraction: true }],
        ]),
        pdfx: { outputIntent: intent, documentTitle: 'metadata-e2e', documentKey: 'meta@1' },
        pages: (async function* () {
          yield {
            widthMm: 20,
            heightMm: 20,
            bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
            postData: [{
              rect: { x: 0, y: 0, width: 20, height: 20 },
              data: { type: 'image', id: 'meta-1', dpi: 300, url: '', x: 0, y: 0, width: 20, height: 20 },
            } satisfies PrintPostData<ImageData>],
          };
        })(),
      });
      expect(result.pageCount).toBe(1);
      const report = await validatePdfx4(result.finalPdfPath);
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);

      const finalDoc = await PDFDocument.load(await readFile(result.finalPdfPath), { updateMetadata: false });
      const rootRef = finalDoc.context.trailerInfo.Root;
      const catalogMetaRaw = finalDoc.catalog.get(PDFName.of('Metadata'));
      expect(catalogMetaRaw).toBeInstanceOf(PDFRef);

      const metadataStreams: Array<{ ref: string; stream: PDFStream }> = [];
      for (const [ref, obj] of finalDoc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFStream)) continue;
        const typeValue = obj.dict.lookup(PDFName.of('Type'));
        if (typeValue instanceof PDFName && typeValue.decodeText() === 'Metadata') {
          metadataStreams.push({ ref: ref.toString(), stream: obj });
        }
      }
      expect(metadataStreams).toHaveLength(1);
      expect(metadataStreams[0]?.ref).toBe(catalogMetaRaw?.toString());
      expect(metadataStreams[0]?.stream.dict.get(PDFName.of('Filter'))).toBeUndefined();
      expect(metadataStreams[0]?.stream.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('XML'));
      expect(metadataStreams[0]?.stream.dict.get(PDFName.of('Type'))).toBe(PDFName.of('Metadata'));

      expect(rootRef).toBeInstanceOf(PDFRef);
      expect(countNestedMetadataKeys(finalDoc, rootRef?.toString())).toBe(0);
    } finally {
      convertMock.writer = null;
      snippetMock.handler = null;
    }
  });
});
