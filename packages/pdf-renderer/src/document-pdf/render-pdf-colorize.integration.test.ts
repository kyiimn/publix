import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import type { FrameData, ImageData, PrintColorSpec, PrintPostData } from 'layout-element/engine';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { renderPdf } from './render-pdf.js';
import { validatePdfx4 } from './pdfx4/validate-pdfx4.js';
import { validatePdfx1a } from './pdfx1a/validate-pdfx1a.js';
import { resolveFlattenPdfBin } from './flatten-pdf.js';
import { getIccProfileId } from '@publix/imaging';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';
import { resolveInkPlan } from './ink-plan/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');

const ZERO_BLEED = { left: 0, top: 0, right: 0, bottom: 0 };
const PAGE_SIZE_MM = 100;

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  outputDirs.push(dir);
  return dir;
};

const hasExecutable = (bin: string, args: string[]): boolean => {
  const res = spawnSync(bin, args, { stdio: 'ignore', timeout: 5_000 });
  return res.error === undefined && res.status === 0;
};

const GS_BIN = process.env.GS_BIN?.trim() || 'gs';
const hasGs = hasExecutable(GS_BIN, ['--version']);
const hasMagick = hasExecutable('magick', ['-version']);
const hasFlatten = existsSync(resolveFlattenPdfBin());

/* ------------------------------------------------------------------ */
/* Synthetic TIFF builders (little-endian, uncompressed)               */
/* ------------------------------------------------------------------ */

const le16 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];
const le32 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];

type TiffTagSpec = { tag: number; type: number; values?: number[] };

const tiffTypeSize = (type: number): number => {
  switch (type) {
    case 1: case 2: case 6: case 7: return 1;
    case 3: case 8: return 2;
    case 4: case 9: case 11: return 4;
    case 5: case 10: case 12: return 8;
    default: return 0;
  }
};

const buildTiff = (tags: TiffTagSpec[], stripData: number[]): Uint8Array => {
  const allTags: TiffTagSpec[] = [
    ...tags,
    { tag: 273, type: 4, values: [0] },
    { tag: 279, type: 4, values: [0] },
  ];
  const ifdOffset = 8;
  const count = allTags.length;
  const ifdSize = 2 + count * 12 + 4;

  let outOfLineSize = 0;
  for (const e of allTags) {
    const total = tiffTypeSize(e.type) * (e.values?.length ?? 0);
    if (total > 4) outOfLineSize += total;
  }
  const stripOffset = ifdOffset + ifdSize + outOfLineSize;

  const ifd: number[] = le16(count);
  const outOfLine: number[] = [];
  for (const e of allTags) {
    if (e.tag === 273) {
      ifd.push(...le16(273), ...le16(4), ...le32(1), ...le32(stripOffset));
      continue;
    }
    if (e.tag === 279) {
      ifd.push(...le16(279), ...le16(4), ...le32(1), ...le32(stripData.length));
      continue;
    }
    const vals = e.values ?? [];
    const raw: number[] = [];
    for (const v of vals) raw.push(...(e.type === 3 ? le16(v) : le32(v)));
    const total = tiffTypeSize(e.type) * vals.length;
    if (total <= 4) {
      const field = [...raw];
      while (field.length < 4) field.push(0);
      ifd.push(...le16(e.tag), ...le16(e.type), ...le32(vals.length), ...field.slice(0, 4));
    } else {
      const off = ifdOffset + ifdSize + outOfLine.length;
      ifd.push(...le16(e.tag), ...le16(e.type), ...le32(vals.length), ...le32(off));
      outOfLine.push(...raw);
    }
  }
  ifd.push(...le32(0));

  return Uint8Array.from([0x49, 0x49, ...le16(42), ...le32(ifdOffset), ...ifd, ...outOfLine, ...stripData]);
};

/** 8×8 grayscale TIFF: left half black (0), right half white (255), BlackIsZero. */
const buildGrayTiff = (): Uint8Array => {
  const samples: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) samples.push(x < 4 ? 0 : 255);
  }
  return buildTiff([
    { tag: 256, type: 4, values: [8] },
    { tag: 257, type: 4, values: [8] },
    { tag: 258, type: 3, values: [8] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [1] },
    { tag: 277, type: 3, values: [1] },
    { tag: 278, type: 4, values: [8] },
    { tag: 284, type: 3, values: [1] },
    { tag: 317, type: 3, values: [1] },
  ], samples);
};

/** 8×8 grayscale TIFF with an unassociated alpha channel (ExtraSamples=2). */
const buildGrayAlphaTiff = (): Uint8Array => {
  const samples: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) samples.push(x < 4 ? 0 : 255, 128);
  }
  return buildTiff([
    { tag: 256, type: 4, values: [8] },
    { tag: 257, type: 4, values: [8] },
    { tag: 258, type: 3, values: [8, 8] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [1] },
    { tag: 277, type: 3, values: [2] },
    { tag: 278, type: 4, values: [8] },
    { tag: 284, type: 3, values: [1] },
    { tag: 338, type: 3, values: [2] },
    { tag: 317, type: 3, values: [1] },
  ], samples);
};

/** 8×8 1-bit bitmap TIFF: left half black (1), right half white (0), WhiteIsZero. */
const buildBitmapTiff = (): Uint8Array => {
  const packed: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    packed.push(0b11110000);
  }
  return buildTiff([
    { tag: 256, type: 4, values: [8] },
    { tag: 257, type: 4, values: [8] },
    { tag: 258, type: 3, values: [1] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [0] },
    { tag: 277, type: 3, values: [1] },
    { tag: 278, type: 4, values: [8] },
    { tag: 284, type: 3, values: [1] },
    { tag: 317, type: 3, values: [1] },
  ], packed);
};

/** 13×5 1-bit bitmap TIFF: left 6 pixels black (1), right white (0), padding bits set. */
const buildBitmapTiff13x5 = (): Uint8Array => {
  const width = 13;
  const height = 5;
  const rowStride = Math.ceil(width / 8);
  const packed: number[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = new Array<number>(rowStride).fill(0);
    for (let x = 0; x < width; x += 1) {
      if (x < 6) row[x >> 3] = (row[x >> 3] as number) | (1 << (7 - (x & 7)));
    }
    row[1] = (row[1] as number) | 0b111;
    packed.push(...row);
  }
  return buildTiff([
    { tag: 256, type: 4, values: [width] },
    { tag: 257, type: 4, values: [height] },
    { tag: 258, type: 3, values: [1] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [0] },
    { tag: 277, type: 3, values: [1] },
    { tag: 278, type: 4, values: [height] },
    { tag: 284, type: 3, values: [1] },
    { tag: 317, type: 3, values: [1] },
  ], packed);
};

/** 8×8 separated CMYK TIFF: full cyan (255,0,0,0), InkSet CMYK. */
const buildCmykTiff = (): Uint8Array => {
  const samples: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) samples.push(255, 0, 0, 0);
  }
  return buildTiff([
    { tag: 256, type: 4, values: [8] },
    { tag: 257, type: 4, values: [8] },
    { tag: 258, type: 3, values: [8, 8, 8, 8] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [5] },
    { tag: 277, type: 3, values: [4] },
    { tag: 278, type: 4, values: [8] },
    { tag: 284, type: 3, values: [1] },
    { tag: 317, type: 3, values: [1] },
    { tag: 332, type: 3, values: [1] },
  ], samples);
};

/* ------------------------------------------------------------------ */
/* PDF / plate inspection helpers                                      */
/* ------------------------------------------------------------------ */

const PANTONE_185_C: PrintColorSpec = {
  kind: 'spot',
  spotName: 'PANTONE 185 C',
  tint: 60,
  alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
  overprint: true,
};

const MIXED_INK: PrintColorSpec = {
  kind: 'devicen',
  colorants: [
    { name: 'SpotA', type: 'spot', tint: 100, alternate: { model: 'cmyk', cmyk: { c: 255, m: 0, y: 0, k: 0 } } },
    { name: 'SpotB', type: 'spot', tint: 50, alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } } },
  ],
};

/** Collects the `/Decode` array of the first `/Subtype /Image` XObject with a non-empty Decode. */
const collectImageDecodes = (doc: PDFDocument): number[][] => {
  const decodes: number[][] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.lookup(PDFName.of('Subtype'));
    if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Image') continue;
    const decode = obj.dict.lookup(PDFName.of('Decode'));
    if (!(decode instanceof PDFArray)) continue;
    const values: number[] = [];
    for (let i = 0; i < decode.size(); i += 1) {
      const item = decode.get(i);
      if (item instanceof PDFNumber) values.push(item.asNumber());
    }
    if (values.length > 0) decodes.push(values);
  }
  return decodes;
};

/** Collects the decoded spot names of every `/Separation` array in the document. */
const collectSeparationNames = (doc: PDFDocument): string[] => {
  const names: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFArray && obj.size() >= 2 && obj.lookup(0) === PDFName.of('Separation')) {
      const name = obj.lookup(1);
      if (name instanceof PDFName) names.push(name.decodeText());
    }
  }
  return names;
};

const execGs = (args: string[]): Promise<void> =>
  new Promise<void>((resolvePromise, reject) => {
    execFile(GS_BIN, args, { maxBuffer: 64 * 1024 * 1024 }, (error) => {
      if (error !== null) reject(error);
      else resolvePromise();
    });
  });

const execMagickGray = (path: string): Promise<Uint8Array> =>
  new Promise<Uint8Array>((resolvePromise, reject) => {
    execFile('magick', [path, '-depth', '8', 'gray:-'], { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (error, stdout) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolvePromise(new Uint8Array(stdout));
    });
  });

/** Runs tiffsep and returns the map of plate name (e.g. `Cyan`, `PANTONE 185 C`) → plate path. */
const runTiffsep = async (pdfPath: string, outDir: string, prefix: string): Promise<Map<string, string>> => {
  await execGs(['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=tiffsep', '-r72', `-sOutputFile=${join(outDir, `${prefix}.tif`)}`, pdfPath]);
  const files = await readdir(outDir);
  const plates = new Map<string, string>();
  for (const file of files) {
    if (!file.endsWith('.tif')) continue;
    const match = file.match(/\(([^()]+)\)\.tif$/);
    if (match === null) continue;
    const name = (match[1] as string).trim();
    plates.set(name, join(outDir, file));
  }
  return plates;
};

/** Average ink fraction (0..1) of a grayscale plate over a horizontal band `[x0Frac, x1Frac)`. */
const avgInkFraction = (
  samples: Uint8Array,
  width: number,
  x0Frac: number,
  x1Frac: number,
): number => {
  const x0 = Math.floor(width * x0Frac);
  const x1 = Math.ceil(width * x1Frac);
  const height = samples.length / width;
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      sum += (255 - (samples[y * width + x] as number)) / 255;
      count += 1;
    }
  }
  return count === 0 ? 0 : sum / count;
};

/** Renders one colourise document and returns `{ finalPdfPath, outputDir }`. */
const renderColorize = async (
  outputDir: string,
  imageId: string,
  imagePath: string,
  colorizeColorSpec: PrintColorSpec,
  title: string,
): Promise<{ finalPdfPath: string }> => {
  const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
  const background: PrintPostData<FrameData> = {
    rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
    backgroundColor: { c: 255, m: 0, y: 0, k: 0 },
    data: { type: 'frame', id: 'bg', left: 0, top: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
  };
  const image: PrintPostData<ImageData> = {
    rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
    colorizeColorSpec,
    data: {
      type: 'image',
      id: imageId,
      dpi: 300,
      url: '',
      x: 0,
      y: 0,
      width: PAGE_SIZE_MM,
      height: PAGE_SIZE_MM,
    },
  };
  const result = await renderPdf({
    outputDir,
    fonts: [],
    realImages: new Map([[imageId, { absolutePath: imagePath, skipPathExtraction: true }]]),
    pdfx: { outputIntent: intent, documentTitle: title, spotColorPolicy: 'preserve' },
    enableExternalArtworkSpots: true,
    pages: (async function* () {
      yield { widthMm: PAGE_SIZE_MM, heightMm: PAGE_SIZE_MM, bleedMm: ZERO_BLEED, postData: [background, image] };
    })(),
  });
  return { finalPdfPath: result.finalPdfPath };
};

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe.skipIf(!hasGs || !hasMagick)('renderPdf — 그레이스케일·1비트 별색 착색 통합', () => {
  it('8비트 그레이스케일 TIFF를 PANTONE 185 C 60% 오버프린트로 착색하면 /Separation + /Decode [0.6 0]이 방출되고 별색판 60%/0%·Cyan 보존이 검증된다', async () => {
    const outputDir = await makeOutputDir('colorize-8bit-');
    const tiffPath = join(outputDir, 'gray8.tif');
    await writeFile(tiffPath, buildGrayTiff());

    const { finalPdfPath } = await renderColorize(outputDir, 'gray-img', tiffPath, PANTONE_185_C, 'colorize-8bit');

    const raw = (await readFile(finalPdfPath)).toString('latin1');
    expect(raw).toContain('/Separation');
    expect(raw).toContain('PANTONE#20185#20C');
    expect(raw).toContain('/Decode');
    expect(raw).toContain('0.6');

    const doc = await PDFDocument.load(await readFile(finalPdfPath));
    expect(collectSeparationNames(doc)).toContain('PANTONE 185 C');
    expect(collectImageDecodes(doc)).toContainEqual([0.6, 0]);

    const report = await validatePdfx4(finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const plates = await runTiffsep(finalPdfPath, outputDir, 'sep');
    const spotPlate = plates.get('PANTONE 185 C');
    expect(spotPlate).toBeDefined();
    const spotSamples = await execMagickGray(spotPlate as string);
    const spotWidth = 283; // 100 mm at 72 dpi
    const spotInkLeft = avgInkFraction(spotSamples, spotWidth, 0.2, 0.3);
    const spotInkRight = avgInkFraction(spotSamples, spotWidth, 0.7, 0.8);
    expect(spotInkLeft).toBeCloseTo(0.6, 1);
    expect(spotInkRight).toBeCloseTo(0, 1);

    const cyanPlate = plates.get('Cyan');
    expect(cyanPlate).toBeDefined();
    const cyanSamples = await execMagickGray(cyanPlate as string);
    const cyanLeft = avgInkFraction(cyanSamples, spotWidth, 0.2, 0.3);
    expect(cyanLeft).toBeGreaterThan(0.5);
  });

  it('1비트 비트맵 TIFF를 PANTONE 185 C 60% 오버프린트로 착색하면 별색판 60%/0%가 검증된다', async () => {
    const outputDir = await makeOutputDir('colorize-1bit-');
    const tiffPath = join(outputDir, 'bitmap1.tif');
    await writeFile(tiffPath, buildBitmapTiff());

    const { finalPdfPath } = await renderColorize(outputDir, 'bitmap-img', tiffPath, PANTONE_185_C, 'colorize-1bit');

    const raw = (await readFile(finalPdfPath)).toString('latin1');
    expect(raw).toContain('PANTONE#20185#20C');

    const report = await validatePdfx4(finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const plates = await runTiffsep(finalPdfPath, outputDir, 'sep');
    const spotPlate = plates.get('PANTONE 185 C');
    expect(spotPlate).toBeDefined();
    const spotSamples = await execMagickGray(spotPlate as string);
    const spotWidth = 283;
    expect(avgInkFraction(spotSamples, spotWidth, 0.2, 0.3)).toBeCloseTo(0.6, 1);
    expect(avgInkFraction(spotSamples, spotWidth, 0.7, 0.8)).toBeCloseTo(0, 1);
  });

  it('13×5(비8배수) 1비트 TIFF 패딩 비트를 무시하고 별색판 60%/0%를 생성한다', async () => {
    const outputDir = await makeOutputDir('colorize-1bit-13x5-');
    const tiffPath = join(outputDir, 'bitmap13x5.tif');
    await writeFile(tiffPath, buildBitmapTiff13x5());

    const { finalPdfPath } = await renderColorize(outputDir, 'bitmap13-img', tiffPath, PANTONE_185_C, 'colorize-1bit-13x5');
    const report = await validatePdfx4(finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const plates = await runTiffsep(finalPdfPath, outputDir, 'sep');
    const spotPlate = plates.get('PANTONE 185 C');
    expect(spotPlate).toBeDefined();
    const spotSamples = await execMagickGray(spotPlate as string);
    const spotWidth = 283;
    expect(avgInkFraction(spotSamples, spotWidth, 0.15, 0.35)).toBeCloseTo(0.6, 1);
    expect(avgInkFraction(spotSamples, spotWidth, 0.6, 0.9)).toBeCloseTo(0, 1);
  });

  it('Mixed Ink(devicen 2채널) 착색은 /DeviceN Image + /Decode [1 0 0.5 0]로 방출되고 검증을 통과한다', async () => {
    const outputDir = await makeOutputDir('colorize-devicen-');
    const tiffPath = join(outputDir, 'gray8.tif');
    await writeFile(tiffPath, buildGrayTiff());

    const { finalPdfPath } = await renderColorize(outputDir, 'gray-img', tiffPath, MIXED_INK, 'colorize-devicen');

    const raw = (await readFile(finalPdfPath)).toString('latin1');
    expect(raw).toContain('/DeviceN');
    expect(raw).toContain('SpotA');
    expect(raw).toContain('SpotB');

    const doc = await PDFDocument.load(await readFile(finalPdfPath));
    expect(collectImageDecodes(doc)).toContainEqual([1, 0, 0.5, 0]);

    const report = await validatePdfx4(finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('컬러(CMYK) TIFF는 착색 사양이 있어도 별색으로 착색되지 않고 정상 렌더링된다', async () => {
    const outputDir = await makeOutputDir('colorize-cmyk-');
    const tiffPath = join(outputDir, 'cmyk.tif');
    await writeFile(tiffPath, buildCmykTiff());

    const { finalPdfPath } = await renderColorize(outputDir, 'cmyk-img', tiffPath, PANTONE_185_C, 'colorize-cmyk-ignore');

    const raw = (await readFile(finalPdfPath)).toString('latin1');
    expect(raw).not.toContain('PANTONE#20185#20C');

    const doc = await PDFDocument.load(await readFile(finalPdfPath));
    expect(collectSeparationNames(doc)).not.toContain('PANTONE 185 C');
  });
  it('컬러라이즈 스니펫 pdfx1a 단독 /SMask는 Fail-Closed이고 허용 옵션에서만 생성되며 pdfx4는 lint를 통과한다 (WU-12-09)', async () => {
    const outputDir = await makeOutputDir('colorize-snippet-guard-');
    const tiffPath = join(outputDir, 'gray-alpha.tif');
    await writeFile(tiffPath, buildGrayAlphaTiff());
    const spotSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'PANTONE 185 C',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    const imageItem: PrintPostData<ImageData> = {
      rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
      colorizeColorSpec: spotSpec,
      data: {
        type: 'image',
        id: 'gray-alpha',
        dpi: 300,
        url: '',
        x: 0,
        y: 0,
        width: PAGE_SIZE_MM,
        height: PAGE_SIZE_MM,
      },
    };
    const inkPlan = await resolveInkPlan({
      pages: [[imageItem]],
      spotColorPolicy: 'preserve',
      pdfStandard: 'PDFX1A',
    });
    const input = {
      pageWidthMm: PAGE_SIZE_MM,
      pageHeightMm: PAGE_SIZE_MM,
      imageX: 0,
      imageY: 0,
      imageWidth: PAGE_SIZE_MM,
      imageHeight: PAGE_SIZE_MM,
    };
    await expect(imageToPdfSnippet(tiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx1a',
    })).rejects.toThrow(/require.*allowDeferredX1aFlatten|allowDeferredX1aFlatten/);
    const x1aPath = await imageToPdfSnippet(tiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx1a',
      allowDeferredX1aFlatten: true,
    });
    expect(existsSync(x1aPath)).toBe(true);
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    // A pdfx4 colorized alpha snippet is not a valid standalone PDF/X-4
    // artwork page (missing page /Group /CS for /SMask), so lint must reject it.
    await expect(imageToPdfSnippet(tiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx4',
      artwork: {
        pdfx4: {
          outputIntentProfileId: getIccProfileId(intent.iccProfile),
          outputIntentIccProfile: intent.iccProfile,
          spotColorPolicy: 'preserve',
        },
      },
    })).rejects.toThrow(/R-TRANSPARENCY-GROUP|R-GROUP/);
    const opaqueTiffPath = join(outputDir, 'gray8.tif');
    await writeFile(opaqueTiffPath, buildGrayTiff());
    const x4Path = await imageToPdfSnippet(opaqueTiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx4',
      artwork: {
        pdfx4: {
          outputIntentProfileId: getIccProfileId(intent.iccProfile),
          outputIntentIccProfile: intent.iccProfile,
          spotColorPolicy: 'preserve',
        },
      },
    });
    expect(existsSync(x4Path)).toBe(true);
  });

  it('WU-12.1-07: pdfx4 colorized snippet은 outputIntentProfileId가 비어 있거나 없으면 린트 전에 명시적 에러를 던진다', async () => {
    const outputDir = await makeOutputDir('colorize-snippet-profile-id-');
    const tiffPath = join(outputDir, 'gray8.tif');
    await writeFile(tiffPath, buildGrayTiff());
    const spotSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'PANTONE 185 C',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
    };
    const imageItem: PrintPostData<ImageData> = {
      rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
      colorizeColorSpec: spotSpec,
      data: {
        type: 'image',
        id: 'gray8',
        dpi: 300,
        url: '',
        x: 0,
        y: 0,
        width: PAGE_SIZE_MM,
        height: PAGE_SIZE_MM,
      },
    };
    const inkPlan = await resolveInkPlan({
      pages: [[imageItem]],
      spotColorPolicy: 'preserve',
      pdfStandard: 'PDFX4',
    });
    const input = {
      pageWidthMm: PAGE_SIZE_MM,
      pageHeightMm: PAGE_SIZE_MM,
      imageX: 0,
      imageY: 0,
      imageWidth: PAGE_SIZE_MM,
      imageHeight: PAGE_SIZE_MM,
    };
    await expect(imageToPdfSnippet(tiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx4',
      artwork: {
        pdfx4: {
          outputIntentProfileId: '',
          outputIntentIccProfile: new Uint8Array(),
          spotColorPolicy: 'preserve',
        },
      },
    })).rejects.toThrow('PDF/X-4 colorized snippet linting requires artwork.pdfx4.outputIntentProfileId');
    await expect(imageToPdfSnippet(tiffPath, input, {
      inkPlan,
      colorizeColorSpec: spotSpec,
      profile: 'pdfx4',
    })).rejects.toThrow('PDF/X-4 colorized snippet linting requires artwork.pdfx4.outputIntentProfileId');
  });
});

describe.skipIf(!hasGs || !hasMagick || !hasFlatten)(
  'renderPdf — PDF/X-1a 비-아트워크 그레이스케일 착색 통합 (WU-XP2-03)',
  () => {
    it('혼합 잉크 DeviceN 착색이 PDF 1.3 DeviceN Attributes만 방출하고 PDF/X-1a 검증을 통과한다', async () => {
      const outputDir = await makeOutputDir('colorize-x1a-devicen-');
      const tiffPath = join(outputDir, 'gray8.tif');
      await writeFile(tiffPath, buildGrayTiff());
      const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
      const mixedProcessSpot: PrintColorSpec = {
        kind: 'devicen',
        colorants: [
          {
            name: 'PANTONE 185 C',
            type: 'spot',
            tint: 100,
            alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
          },
          { name: 'Cyan', type: 'process', tint: 40 },
        ],
      };
      const background: PrintPostData<FrameData> = {
        rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
        backgroundColor: { c: 255, m: 0, y: 0, k: 0 },
        data: { type: 'frame', id: 'bg', left: 0, top: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
      };
      const image: PrintPostData<ImageData> = {
        rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
        colorizeColorSpec: mixedProcessSpot,
        data: {
          type: 'image',
          id: 'gray-img',
          dpi: 300,
          url: '',
          x: 0,
          y: 0,
          width: PAGE_SIZE_MM,
          height: PAGE_SIZE_MM,
        },
      };

      const result = await renderPdf({
        outputDir,
        fonts: [],
        realImages: new Map([['gray-img', { absolutePath: tiffPath, skipPathExtraction: true }]]),
        enableExternalArtworkSpots: true,
        pdfx1a: {
          outputIntent: intent,
          documentTitle: 'colorize-x1a',
          documentKey: 'colorize-x1a@1',
          spotColorPolicy: 'preserve',
          flatten: { dpi: 150, quality: 100 },
        },
        pages: (async function* () {
          yield {
            widthMm: PAGE_SIZE_MM,
            heightMm: PAGE_SIZE_MM,
            bleedMm: ZERO_BLEED,
            postData: [background, image],
          };
        })(),
      });

      const bytes = await readFile(result.finalPdfPath);
      expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.3');
      const doc = await PDFDocument.load(bytes);
      let deviceNAttrsChecked = 0;
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFArray) || obj.size() < 5) continue;
        if (obj.lookup(0) !== PDFName.of('DeviceN')) continue;
        const attrs = obj.lookup(4);
        if (!(attrs instanceof PDFDict)) continue;
        expect(attrs.has(PDFName.of('Colorants'))).toBe(true);
        expect(attrs.has(PDFName.of('Subtype'))).toBe(false);
        expect(attrs.has(PDFName.of('Process'))).toBe(false);
        expect(attrs.has(PDFName.of('MixingHints'))).toBe(false);
        deviceNAttrsChecked += 1;
      }
      expect(deviceNAttrsChecked).toBeGreaterThan(0);

      const report = await validatePdfx1a(result.finalPdfPath, { spotColorPolicy: 'preserve' });
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);
    });

    it('투명 알파가 있는 PDF/X-1a 착색 스니펫은 flatten 단계에서 /SMask가 제거된다', async () => {
      const outputDir = await makeOutputDir('colorize-x1a-alpha-');
      const tiffPath = join(outputDir, 'gray-alpha.tif');
      await writeFile(tiffPath, buildGrayAlphaTiff());
      const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
      const spotSpec: PrintColorSpec = {
        kind: 'spot',
        spotName: 'PANTONE 185 C',
        tint: 100,
        alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
      };
      const image: PrintPostData<ImageData> = {
        rect: { x: 0, y: 0, width: PAGE_SIZE_MM, height: PAGE_SIZE_MM },
        colorizeColorSpec: spotSpec,
        data: {
          type: 'image',
          id: 'gray-alpha-img',
          dpi: 300,
          url: '',
          x: 0,
          y: 0,
          width: PAGE_SIZE_MM,
          height: PAGE_SIZE_MM,
        },
      };
      const result = await renderPdf({
        outputDir,
        fonts: [],
        realImages: new Map([['gray-alpha-img', { absolutePath: tiffPath, skipPathExtraction: true }]]),
        enableExternalArtworkSpots: true,
        pdfx1a: {
          outputIntent: intent,
          documentTitle: 'colorize-x1a-alpha',
          documentKey: 'colorize-x1a-alpha@1',
          spotColorPolicy: 'preserve',
          flatten: { dpi: 150, quality: 100 },
        },
        pages: (async function* () {
          yield {
            widthMm: PAGE_SIZE_MM,
            heightMm: PAGE_SIZE_MM,
            bleedMm: ZERO_BLEED,
            postData: [image],
          };
        })(),
      });
      const bytes = await readFile(result.finalPdfPath);
      expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.3');
      expect(bytes.toString('latin1')).not.toContain('/SMask');
      const report = await validatePdfx1a(result.finalPdfPath, { spotColorPolicy: 'preserve' });
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);
    });
  },
);
