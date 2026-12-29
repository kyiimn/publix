import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName, PDFStream, cmyk } from 'pdf-lib';
import type { FrameData, PrintColorSpec, PrintPostData, TextFrameData } from 'layout-element/engine';
import { readPageContentText } from './__test__/stream-text.js';
import { detectGsVersionSync, isGsVersionAtLeast, MIN_PDFX_GS_VERSION, resolveGsBin } from '@publix/imaging';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { renderPdf } from './render-pdf.js';
import { resolveFlattenPdfBin } from './flatten-pdf.js';
import { validatePdfx1a } from './pdfx1a/validate-pdfx1a.js';
import type { FontEntry } from './types.js';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const FORBIDDEN_X1A_DICT_KEYS = [
  'ca',
  'CA',
  'BM',
  'SMask',
  'SMaskInData',
  'Group',
  'HTP',
  'Matte',
  'AIS',
  'TK',
] as const;

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const hasFlattenBinary = existsSync(resolveFlattenPdfBin());
const hasFont = existsSync(FONT_PATH);
const gsSupportsPdfxIcc = (() => {
  const version = detectGsVersionSync(resolveGsBin());
  return version !== null && isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION);
})();

/** Checks every indirect dictionary/stream header in a PDF for forbidden PDF/X-1a transparency keys. */
const collectForbiddenKeys = async (pdfPath: string): Promise<string[]> => {
  const bytes = await readFile(pdfPath);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const hits: string[] = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : undefined;
    if (dict === undefined) continue;
    for (const key of FORBIDDEN_X1A_DICT_KEYS) {
      if (dict.has(PDFName.of(key))) hits.push(`${ref.toString()}:/${key}`);
    }
  }
  return hits;
};

/** Renders page 1 of a PDF to raw PPM (RGB) via Ghostscript and returns pixel buffer + dimensions. */
const renderPdfToRgb = async (pdfPath: string, dpi = 72): Promise<{ width: number; height: number; pixels: Buffer }> => {
  const dir = await mkdtemp(join(tmpdir(), 'gs-pix-'));
  outputDirs.push(dir);
  const outPath = join(dir, 'page.ppm');
  await execFileAsync('gs', [
    '-dSAFER',
    '-dBATCH',
    '-dNOPAUSE',
    '-sDEVICE=ppmraw',
    `-r${dpi}`,
    '-dFirstPage=1',
    '-dLastPage=1',
    `-sOutputFile=${outPath}`,
    pdfPath,
  ]);
  const raw = await readFile(outPath);
  // Parse P6 header: "P6\n<w> <h>\n255\n" (skipping optional # comment lines).
  let offset = 0;
  const tokens: string[] = [];
  while (tokens.length < 4 && offset < raw.length) {
    while (offset < raw.length && (raw[offset] === 0x20 || raw[offset] === 0x0a || raw[offset] === 0x0d || raw[offset] === 0x09)) offset++;
    if (raw[offset] === 0x23) {
      while (offset < raw.length && raw[offset] !== 0x0a) offset++;
      continue;
    }
    const start = offset;
    while (offset < raw.length && raw[offset] !== 0x20 && raw[offset] !== 0x0a && raw[offset] !== 0x0d && raw[offset] !== 0x09) offset++;
    tokens.push(raw.subarray(start, offset).toString('ascii'));
  }
  offset++; // single whitespace after maxval
  const width = Number(tokens[1]);
  const height = Number(tokens[2]);
  return { width, height, pixels: raw.subarray(offset) };
};

const sampleRgbAt = (img: { width: number; height: number; pixels: Buffer }, x: number, y: number): [number, number, number] => {
  const idx = (y * img.width + x) * 3;
  return [img.pixels[idx] ?? 0, img.pixels[idx + 1] ?? 0, img.pixels[idx + 2] ?? 0];
};

const colorDistance = (a: [number, number, number], b: [number, number, number]): number =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

describe.skipIf(!hasFlattenBinary || !hasFont)('renderPdf — PDF/X-1a 통합 (실제 flatten-pdf 바이너리)', () => {
  it('반투명 사각형 + CMYK 채움 면을 평탄화·스탬프·검증해 PDF/X-1a:2001로 만든다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-int-'));
    outputDirs.push(outputDir);
    const font: FontEntry = {
      family: 'Myoungjo',
      base64Data: readFileSync(FONT_PATH).toString('base64'),
    };
    const postData: PrintPostData<FrameData>[] = [
      {
        rect: { x: 20, y: 20, width: 80, height: 80 },
        backgroundColor: { c: 0, m: 100, y: 100, k: 0 },
        opacity: 0.5,
        data: { type: 'frame', id: 'f-translucent', left: 20, top: 20, width: 80, height: 80 },
      },
      {
        rect: { x: 120, y: 20, width: 80, height: 80 },
        backgroundColor: { c: 100, m: 0, y: 100, k: 0 },
        data: { type: 'frame', id: 'f-cmyk', left: 120, top: 20, width: 80, height: 80 },
      },
    ];

    const result = await renderPdf({
      outputDir,
      fonts: [font],
      realImages: new Map(),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'x1a-integration (한글 & 특수문자 <test>)',
        documentKey: 'x1a-int@1',
        flatten: { dpi: 150, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 210, heightMm: 297, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    const bytes = await readFile(result.finalPdfPath);
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.3');
    expect(await collectForbiddenKeys(result.finalPdfPath)).toEqual([]);
    const report = await validatePdfx1a(result.finalPdfPath, { qpdfCheck: true });
    expect(report.passed).toBe(true);
    expect(report.violations).toEqual([]);

    // Also verify PDF/X-1a:2003 E2E (version: '2003' -> %PDF-1.4, qpdf --check ok).
    const outputDir2003 = await mkdtemp(join(tmpdir(), 'render-pdfx1a-2003-'));
    outputDirs.push(outputDir2003);
    const result2003 = await renderPdf({
      outputDir: outputDir2003,
      fonts: [font],
      realImages: new Map(),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'x1a-2003-integration',
        documentKey: 'x1a-int-2003@1',
        version: '2003',
        flatten: { dpi: 150, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 210, heightMm: 297, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const bytes2003 = await readFile(result2003.finalPdfPath);
    expect(bytes2003.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    const report2003 = await validatePdfx1a(result2003.finalPdfPath, { version: '2003', qpdfCheck: true });
    expect(report2003.passed).toBe(true);
    expect(report2003.violations).toEqual([]);
  });

  it.skipIf(!gsSupportsPdfxIcc)('불투명 이미지 PDF 페이지를 평탄화해도 지워지지 않고 PDF/X-1a 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-opaque-'));
    outputDirs.push(outputDir);
    const srcPdf = await PDFDocument.create();
    const p = srcPdf.addPage([200, 200]);
    p.drawRectangle({ x: 10, y: 10, width: 180, height: 180, color: cmyk(0.8, 0.2, 0.1, 0) });
    const opaquePdfPath = join(outputDir, 'opaque.pdf');
    await writeFile(opaquePdfPath, await srcPdf.save());

    const postData: PrintPostData[] = [
      {
        rect: { x: 10, y: 10, width: 100, height: 100 },
        data: { type: 'image', id: 'opaque-id', x: 0, y: 0, width: 100, height: 100 },
      } as PrintPostData,
    ];
    const result = await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map([['opaque-id', { absolutePath: opaquePdfPath, skipPathExtraction: true }]]),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'opaque-image-check',
        flatten: { dpi: 150, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    const rendered = await renderPdfToRgb(result.finalPdfPath, 72);
    // Center of the placed 100×100mm artwork on a 120×120mm page must NOT be white.
    const center = sampleRgbAt(rendered, Math.round(rendered.width / 2), Math.round(rendered.height / 2));
    expect(colorDistance(center, [255, 255, 255])).toBeGreaterThan(30);
    expect(await collectForbiddenKeys(result.finalPdfPath)).toEqual([]);
    const report = await validatePdfx1a(result.finalPdfPath, { qpdfCheck: true });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('유색 배경 안의 중첩 반투명 사각형과 한글 텍스트를 평탄화해도 배경색이 보존되고 이중 알파가 생기지 않는다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-nested-'));
    outputDirs.push(outputDir);
    const font: FontEntry = {
      family: 'Myoungjo',
      base64Data: readFileSync(FONT_PATH).toString('base64'),
    };
    const postData: PrintPostData[] = [
      {
        rect: { x: 10, y: 10, width: 100, height: 100 },
        backgroundColor: { c: 100, m: 0, y: 50, k: 0 },
        data: { type: 'frame', id: 'f-bg', left: 10, top: 10, width: 100, height: 100 },
      },
      {
        rect: { x: 35, y: 35, width: 50, height: 50 },
        backgroundColor: { c: 0, m: 100, y: 100, k: 0 },
        opacity: 0.5,
        data: { type: 'frame', id: 'f-inner-alpha', left: 35, top: 35, width: 50, height: 50 },
      },
      {
        rect: { x: 15, y: 90, width: 90, height: 18 },
        opacity: 0.7,
        chars: [...'한글투명도테스트'].map((ch, idx) => ({
          char: ch,
          rect: { x: 15 + idx * 5, y: 90, width: 5, height: 8 },
          fontFamily: 'Myoungjo',
          fontSize: 8,
          fontWeight: 400,
          fontStyle: 'normal' as const,
          widthRatio: 1,
          letterSpacing: 0,
          spaceRatio: 0.5,
          color: { c: 0, m: 0, y: 0, k: 255 },
          outline: 0,
          outlineColor: { c: 0, m: 0, y: 0, k: 255 },
        })),
        data: {
          type: 'text-frame',
          id: 'f-cjk',
          content: '한글투명도테스트',
          textStyle: { fontFamily: 'Myoungjo', fontSize: 8 },
        } satisfies TextFrameData,
      },
    ];

    // Pre-flatten baseline (normal mode)
    const baseline = await renderPdf({
      outputDir,
      fonts: [font],
      realImages: new Map(),
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const x1a = await renderPdf({
      outputDir,
      fonts: [font],
      realImages: new Map(),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'nested-cjk-alpha',
        flatten: { dpi: 300, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    // The pre-flatten baseline must actually contain embedded Myoungjo glyph
    // draws and the /ca 0.7 transparency state (guards against a silent no-op
    // text item that never renders).
    const baselineDoc = await PDFDocument.load(await readFile(baseline.finalPdfPath));
    expect(readPageContentText(baselineDoc, 0)).toMatch(/\b(Tj|TJ)\b/);
    const baselineRaw = (await readFile(baseline.finalPdfPath)).toString('latin1');
    expect(baselineRaw).toMatch(/\/FontFile[23]?\b/);
    expect(baselineRaw).toMatch(/\/ca\s+0\.7\b/);

    const baseImg = await renderPdfToRgb(baseline.finalPdfPath, 150);
    const flatImg = await renderPdfToRgb(x1a.finalPdfPath, 150);
    expect(flatImg.width).toBe(baseImg.width);
    expect(flatImg.height).toBe(baseImg.height);

    // Outer background point (20mm, 20mm) must closely match pre-flatten colour.
    const outerX = Math.round((20 / 120) * flatImg.width);
    const outerY = Math.round((20 / 120) * flatImg.height);
    expect(colorDistance(sampleRgbAt(baseImg, outerX, outerY), sampleRgbAt(flatImg, outerX, outerY))).toBeLessThan(20);

    // Inner translucent point (60mm, 60mm) must be blended once (close to baseline, not double-alpha).
    const innerX = Math.round((60 / 120) * flatImg.width);
    const innerY = Math.round((60 / 120) * flatImg.height);
    expect(colorDistance(sampleRgbAt(baseImg, innerX, innerY), sampleRgbAt(flatImg, innerX, innerY))).toBeLessThan(25);

    // The CJK text band (15–60mm x, 90–98mm y) must contain actual dark glyph
    // pixels in both the baseline and flattened PDFs, proving the text-frame
    // item was drawn rather than skipped.
    const countDarkPixelsInTextBand = (img: { width: number; height: number; pixels: Buffer }): number => {
      const x0 = Math.floor((15 / 120) * img.width);
      const x1 = Math.ceil((60 / 120) * img.width);
      const y0 = Math.floor((90 / 120) * img.height);
      const y1 = Math.ceil((98 / 120) * img.height);
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const [r, g, b] = sampleRgbAt(img, x, y);
          if (Math.max(r, g, b) < 150) count++;
        }
      }
      return count;
    };
    expect(countDarkPixelsInTextBand(baseImg)).toBeGreaterThan(1000);
    expect(countDarkPixelsInTextBand(flatImg)).toBeGreaterThan(1000);

    expect(await collectForbiddenKeys(x1a.finalPdfPath)).toEqual([]);
    const report = await validatePdfx1a(x1a.finalPdfPath, { qpdfCheck: true });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it.skipIf(!gsSupportsPdfxIcc)('반투명 이미지 PDF를 dpi: 300으로 평탄화해도 이중 알파 없이 PDF/X-1a 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-img-alpha-'));
    outputDirs.push(outputDir);
    const srcPdf = await PDFDocument.create();
    const p = srcPdf.addPage([200, 200]);
    p.drawRectangle({ x: 0, y: 0, width: 200, height: 200, color: cmyk(0, 1, 1, 0) });
    const imgPdfPath = join(outputDir, 'img-alpha.pdf');
    await writeFile(imgPdfPath, await srcPdf.save());

    const postData: PrintPostData[] = [
      {
        rect: { x: 10, y: 10, width: 100, height: 100 },
        backgroundColor: { c: 100, m: 0, y: 0, k: 0 },
        data: { type: 'frame', id: 'f-bg', left: 10, top: 10, width: 100, height: 100 },
      },
      {
        rect: { x: 25, y: 25, width: 70, height: 70 },
        opacity: 0.5,
        data: { type: 'image', id: 'img-alpha', x: 0, y: 0, width: 70, height: 70 },
      } as PrintPostData,
    ];

    const baseline = await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map([['img-alpha', { absolutePath: imgPdfPath, skipPathExtraction: true }]]),
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });
    const x1a = await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map([['img-alpha', { absolutePath: imgPdfPath, skipPathExtraction: true }]]),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'translucent-image-300dpi',
        flatten: { dpi: 300, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    const baseImg = await renderPdfToRgb(baseline.finalPdfPath, 72);
    const flatImg = await renderPdfToRgb(x1a.finalPdfPath, 72);
    const cx = Math.round(flatImg.width / 2);
    const cy = Math.round(flatImg.height / 2);
    expect(colorDistance(sampleRgbAt(baseImg, cx, cy), sampleRgbAt(flatImg, cx, cy))).toBeLessThan(25);
    expect(await collectForbiddenKeys(x1a.finalPdfPath)).toEqual([]);
    const report = await validatePdfx1a(x1a.finalPdfPath, { qpdfCheck: true });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it.skipIf(!gsSupportsPdfxIcc)('X1A-G03: ExtGState /TK true 아트워크 PDF가 실제 flatten-pdf 평탄화 후 /TK 없이 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-tk-'));
    outputDirs.push(outputDir);

    const artworkDoc = await PDFDocument.create();
    const artworkPage = artworkDoc.addPage([200, 200]);
    const resources = PDFDict.withContext(artworkDoc.context);
    resources.set(
      PDFName.of('ExtGState'),
      artworkDoc.context.obj({
        GS_TK: artworkDoc.context.obj({ Type: 'ExtGState', TK: true }),
      }),
    );
    artworkPage.node.set(PDFName.of('Resources'), resources);
    artworkPage.node.set(
      PDFName.of('Contents'),
      artworkDoc.context.register(
        artworkDoc.context.stream(Buffer.from('/GS_TK gs 0 0 0 1 k 0 0 50 50 re f', 'latin1')),
      ),
    );
    const artworkPath = join(outputDir, 'tk-artwork.pdf');
    const artworkBytes = await artworkDoc.save({ useObjectStreams: false });
    expect(Buffer.from(artworkBytes).toString('latin1')).toMatch(/\/TK\s+true/);
    await writeFile(artworkPath, artworkBytes);

    const postData: PrintPostData[] = [
      {
        rect: { x: 10, y: 10, width: 80, height: 80 },
        data: { type: 'image', id: 'artwork-tk', x: 0, y: 0, width: 80, height: 80 },
      } as PrintPostData,
    ];
    const result = await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map([['artwork-tk', { absolutePath: artworkPath, skipPathExtraction: true }]]),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'tk-artwork-e2e',
        flatten: { dpi: 150, quality: 100 },
        qpdfCheck: true,
      },
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    expect(await collectForbiddenKeys(result.finalPdfPath)).toEqual([]);
    const report = await validatePdfx1a(result.finalPdfPath, { qpdfCheck: true });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('WU-XP-14: 혼합 Process+Spot DeviceN을 PDF/X-1a:2001로 출력·평탄화 후 validatePdfx1a를 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await mkdtemp(join(tmpdir(), 'render-pdfx1a-mixed-ink-'));
    outputDirs.push(outputDir);
    const mixedInk: PrintColorSpec = {
      kind: 'devicen',
      colorants: [
        {
          name: 'PANTONE 185 C',
          type: 'spot',
          tint: 100,
          alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
        },
        { name: 'Cyan', type: 'process', tint: 40 },
      ],
    };
    const postData: PrintPostData<FrameData>[] = [
      {
        rect: { x: 20, y: 20, width: 80, height: 80 },
        backgroundColor: { c: 0, m: 91, y: 76, k: 0 },
        backgroundColorSpec: mixedInk,
        data: { type: 'frame', id: 'f-mixed-ink', left: 20, top: 20, width: 80, height: 80 },
      },
    ];
    const result = await renderPdf({
      outputDir,
      fonts: [],
      realImages: new Map(),
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'x1a-mixed-ink',
        documentKey: 'x1a-mixed-ink@1',
        spotColorPolicy: 'preserve',
        flatten: { dpi: 150, quality: 100 },
      },
      pages: (async function* () {
        yield { widthMm: 120, heightMm: 120, bleedMm: { left: 0, top: 0, right: 0, bottom: 0 }, postData };
      })(),
    });

    const bytes = await readFile(result.finalPdfPath);
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.3');
    const report = await validatePdfx1a(result.finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });
});
