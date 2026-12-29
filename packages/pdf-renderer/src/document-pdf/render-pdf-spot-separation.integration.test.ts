/**
 * Ghostscript `tiffsep` end-to-end spot-separation verification (WU-SC03-09).
 *
 * Renders spot-colour documents through {@link renderPdf} (PDF/X-4 and
 * PDF/X-1a) and splits the result with Ghostscript `-sDEVICE=tiffsep` to prove
 * that:
 *
 *  1. Cyan/Magenta/Yellow/Black + spot plates are produced independently;
 *  2. a spot tint region carries ~its tint on the spot plate while the four
 *     process plates are 0% (knockout);
 *  3. an overprinting spot does not knock out the CMYK plates underneath;
 *  4. Ink Manager aliasing (`SpotA → SpotB`, `PANTONE_123_C → SpotB`) merges
 *     native objects and placed external PDF/EPS artwork into a single plate;
 *  5. a placed PSD spot channel and a grayscale colourised image land on their
 *     spot plate at the correct density;
 *  6. `spotColorPolicy: 'convert-to-process'` produces zero spot plates.
 *
 * The PDF/X-1a path runs the render through the native `flatten-pdf` binary and
 * `validatePdfx1a` (enforced inside `renderPdf`) before `tiffsep`.
 *
 * @module document-pdf/render-pdf-spot-separation.integration.test
 */

import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { detectGsVersionSync, evaluateDuotoneCurve, isGsVersionAtLeast, MIN_PDFX_GS_VERSION, type DuotoneTransferCurve } from '@publix/imaging';
import type { InkManagerConfig } from '@publix/core';
import type {
  DocumentData,
  FrameData,
  ImageData,
  PlacedSpotInkInfo,
  PrintColorSpec,
  PrintPostData,
} from 'layout-element/engine';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import { resolveFlattenPdfBin } from './flatten-pdf.js';
import { validatePdfx4 } from './pdfx4/validate-pdfx4.js';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { renderPdf } from './render-pdf.js';
import { generateDocumentPdf } from './generate-document-pdf.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const EPS_SPOT = resolve(__dirname, '../../../../packages/imaging/src/image/__fixtures__/spot-overprint.eps');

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
const gsSupportsPdfxIcc = (() => {
  const version = detectGsVersionSync(GS_BIN);
  return version !== null && isGsVersionAtLeast(version, MIN_PDFX_GS_VERSION);
})();
const hasMagick = hasExecutable('magick', ['-version']);
const hasFlatten = existsSync(resolveFlattenPdfBin());

/* ------------------------------------------------------------------ */
/* Spot colour specifications                                          */
/* ------------------------------------------------------------------ */

/** Solid PANTONE 185 C alternate (magenta+red process fallback). */
const PANTONE_185_CMYK = { c: 0, m: 255, y: 255, k: 0 };
/** SpotGold alternate. */
const SPOT_GOLD_CMYK = { c: 0, m: 20, y: 90, k: 5 };

type SpotAlternateSpec = Extract<PrintColorSpec, { kind: 'spot' }>['alternate'];

const spotSpec = (
  spotName: string,
  tint: number,
  alternate: SpotAlternateSpec,
  overprint = false,
): PrintColorSpec => ({
  kind: 'spot',
  spotName,
  tint,
  alternate,
  ...(overprint ? { overprint: true } : {}),
});

/** SpotGold 100% + process Cyan 20% mixed ink (DeviceN/NChannel). */
const mixedInkSpec: PrintColorSpec = {
  kind: 'devicen',
  colorants: [
    { name: 'SpotGold', type: 'spot', tint: 100, alternate: { model: 'cmyk', cmyk: SPOT_GOLD_CMYK } },
    { name: 'Cyan', type: 'process', tint: 20 },
  ],
};

/* ------------------------------------------------------------------ */
/* Ghostscript / ImageMagick helpers                                   */
/* ------------------------------------------------------------------ */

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

const execMagickIdentify = (path: string): Promise<{ width: number; height: number }> =>
  new Promise<{ width: number; height: number }>((resolvePromise, reject) => {
    execFile('magick', [path, '-format', '%w %h', 'info:'], { maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, stdout) => {
      if (error !== null) {
        reject(error);
        return;
      }
      const [w, h] = stdout.trim().split(/\s+/).map((s) => Number(s));
      resolvePromise({ width: w as number, height: h as number });
    });
  });

/** Runs `tiffsep` and returns the map of plate name → plate path. */
const runTiffsep = async (pdfPath: string, outDir: string, prefix: string): Promise<Map<string, string>> => {
  await execGs(['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=tiffsep', '-r72', `-sOutputFile=${join(outDir, `${prefix}.tif`)}`, pdfPath]);
  const files = await readdir(outDir);
  const plates = new Map<string, string>();
  for (const file of files) {
    if (!file.endsWith('.tif')) continue;
    const match = file.match(/\(([^()]+)\)\.tif$/);
    if (match === null) continue;
    plates.set((match[1] as string).trim(), join(outDir, file));
  }
  return plates;
};

/** Reads a plate's raw 8-bit grayscale samples plus its pixel dimensions. */
const readPlate = async (platePath: string): Promise<{ samples: Uint8Array; width: number; height: number }> => {
  const { width, height } = await execMagickIdentify(platePath);
  const samples = await execMagickGray(platePath);
  return { samples, width, height };
};

/**
 * Average ink fraction (0..1) over a rectangular region `[x0Frac, x1Frac) ×
 * `[y0Frac, y1Frac)` of a plate, in top-left-origin fractional coordinates.
 *
 * 8-bit spot plates encode ink as `(255 - sample) / 255`; 1-bit process plates
 * average to their halftone area coverage.
 */
const regionInkFraction = (
  samples: Uint8Array,
  width: number,
  x0Frac: number,
  x1Frac: number,
  y0Frac = 0,
  y1Frac = 1,
): number => {
  const height = samples.length / width;
  const x0 = Math.floor(width * x0Frac);
  const x1 = Math.ceil(width * x1Frac);
  const y0 = Math.floor(height * y0Frac);
  const y1 = Math.ceil(height * y1Frac);
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      sum += (255 - (samples[y * width + x] as number)) / 255;
      count += 1;
    }
  }
  return count === 0 ? 0 : sum / count;
};

/* ------------------------------------------------------------------ */
/* Synthetic binary fixtures (little-endian TIFF, big-endian PSD)      */
/* ------------------------------------------------------------------ */

const le16 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];
const le32 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
const be16 = (v: number): number[] => [(v >> 8) & 0xff, v & 0xff];
const be32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

type TiffTagSpec = { tag: number; type: number; values?: number[]; bytes?: number[] };

const tiffTypeSize = (type: number): number => {
  switch (type) {
    case 1: case 2: case 6: case 7: return 1;
    case 3: case 8: return 2;
    case 4: case 9: case 11: return 4;
    case 5: case 10: case 12: return 8;
    default: return 0;
  }
};

/** Single-strip little-endian TIFF builder (StripOffsets/StripByteCounts auto). */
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
    const total = tiffTypeSize(e.type) * (e.bytes?.length ?? e.values?.length ?? 0);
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
    const raw = e.type === 1 || e.type === 7 ? (e.bytes ?? []) : (e.values ?? []).flatMap((v) => (e.type === 3 ? le16(v) : le32(v)));
    const total = tiffTypeSize(e.type) * (e.bytes?.length ?? e.values?.length ?? 0);
    if (total <= 4) {
      const field = [...raw];
      while (field.length < 4) field.push(0);
      ifd.push(...le16(e.tag), ...le16(e.type), ...le32(e.bytes?.length ?? e.values?.length ?? 0), ...field.slice(0, 4));
    } else {
      const off = ifdOffset + ifdSize + outOfLine.length;
      ifd.push(...le16(e.tag), ...le16(e.type), ...le32(e.bytes?.length ?? e.values?.length ?? 0), ...le32(off));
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

const cmykToComponents = (cmyk: { c: number; m: number; y: number; k: number }): [number, number, number, number] => [
  Math.round(((255 - cmyk.c) / 255) * 65535),
  Math.round(((255 - cmyk.m) / 255) * 65535),
  Math.round(((255 - cmyk.y) / 255) * 65535),
  Math.round(((255 - cmyk.k) / 255) * 65535),
];

const irbBlock = (id: number, data: number[]): number[] => {
  const padded = data.length % 2 === 0 ? data : [...data, 0];
  return [...ascii('8BIM'), ...be16(id), 0, 0, ...be32(data.length), ...padded];
};

const displayInfoV2 = (records: Array<{ colorSpace: number; c: [number, number, number, number]; opacity: number; kind: number }>): number[] => {
  const out: number[] = [...be32(1)];
  for (const rec of records) {
    out.push(...be16(rec.colorSpace), ...be16(rec.c[0]), ...be16(rec.c[1]), ...be16(rec.c[2]), ...be16(rec.c[3]), ...be16(rec.opacity), rec.kind);
  }
  return out;
};

const unicodeNames = (names: string[]): number[] => {
  const out: number[] = [];
  for (const n of names) {
    const units = Array.from(n, (c) => c.charCodeAt(0));
    out.push(...be32(units.length));
    for (const u of units) out.push(...be16(u));
  }
  return out;
};

/** Complete PSD file builder (8-bit, raw compression). */
const buildPsd = (o: {
  width: number;
  height: number;
  channels: number;
  depth: number;
  colorMode: number;
  colorModeData?: number[];
  irbBlocks?: number[];
  compression: number;
  imageData: number[];
  layerMask?: number[];
}): Uint8Array => {
  const header: number[] = [
    ...ascii('8BPS'),
    ...be16(1),
    0, 0, 0, 0, 0, 0,
    ...be16(o.channels),
    ...be32(o.height),
    ...be32(o.width),
    ...be16(o.depth),
    ...be16(o.colorMode),
  ];
  const cmd = o.colorModeData ?? [];
  const irb = o.irbBlocks ?? [];
  const lm = o.layerMask ?? [];
  return Uint8Array.from([
    ...header,
    ...be32(cmd.length), ...cmd,
    ...be32(irb.length), ...irb,
    ...be32(lm.length), ...lm,
    ...be16(o.compression),
    ...o.imageData,
  ]);
};

/**
 * 8×8 CMYK + 1 spot PSD whose spot plane encodes 60% tint (raw 102 → PDF 153)
 * and whose CMYK planes are all "no ink" (raw 255).
 */
const buildSpotPsd = (): Uint8Array => {
  const plane = 8 * 8;
  const cmykPlane = Array<number>(plane).fill(255);
  const spotPlane = Array<number>(plane).fill(102);
  const spotComponents = cmykToComponents(PANTONE_185_CMYK);
  const irb = [
    ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
    ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
  ];
  return buildPsd({
    width: 8,
    height: 8,
    channels: 5,
    depth: 8,
    colorMode: 4,
    irbBlocks: irb,
    compression: 0,
    imageData: [...cmykPlane, ...cmykPlane, ...cmykPlane, ...cmykPlane, ...spotPlane],
  });
};

/* ------------------------------------------------------------------ */
/* Duotone PSD fixture                                                 */
/* ------------------------------------------------------------------ */

/** Identity duotone transfer curve (raw int16 0..1000), density → density. */
const LINEAR_CURVE_RAW = [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950, 1000];
/** Flat 50% duotone transfer curve (raw int16). */
const FLAT_50_CURVE_RAW = Array<number>(13).fill(500);

/** The two curves as {@link DuotoneTransferCurve} (points in 0..1) for expected values. */
const LINEAR_CURVE: DuotoneTransferCurve = { points: LINEAR_CURVE_RAW.map((v) => v / 1000) };
const FLAT_50_CURVE: DuotoneTransferCurve = { points: FLAT_50_CURVE_RAW.map((v) => v / 1000) };

/** Builds the 524-byte Photoshop Duotone Options colour-mode-data block. */
const buildDuotoneBlock = (
  inks: Array<{ name: string; color: { c: number; m: number; y: number; k: number }; curve: number[] }>,
): number[] => {
  const out: number[] = [...be16(1), ...be16(inks.length)];
  for (let i = 0; i < 4; i += 1) {
    const ink = inks[i];
    if (ink !== undefined) {
      const comps = cmykToComponents(ink.color);
      out.push(...be16(2), ...be16(comps[0]), ...be16(comps[1]), ...be16(comps[2]), ...be16(comps[3]));
    } else {
      out.push(...be16(0xffff), 0, 0, 0, 0, 0, 0, 0, 0);
    }
  }
  for (let i = 0; i < 4; i += 1) {
    const name = inks[i]?.name ?? '';
    const nameBytes = ascii(name);
    out.push(nameBytes.length);
    out.push(...nameBytes);
    out.push(...Array<number>(64 - 1 - nameBytes.length).fill(0));
  }
  for (let i = 0; i < 4; i += 1) {
    const curve = inks[i]?.curve ?? Array<number>(13).fill(-1);
    for (const v of curve) out.push(...be16(v & 0xffff));
    out.push(...be16(0));
  }
  out.push(...be16(0)); // dot gain
  for (let i = 0; i < 11; i += 1) out.push(...Array<number>(10).fill(0));
  return out;
};

/**
 * 8×8 2-ink duotone PSD: `DuoBlack` (linear curve) + `PANTONE 185 C` (flat 50%).
 * Tone plane left half raw 51 → density 0.8, right half raw 204 → density 0.2.
 */
const buildDuotonePsd = (): Uint8Array => {
  const duotone = buildDuotoneBlock([
    { name: 'DuoBlack', color: { c: 0, m: 0, y: 0, k: 255 }, curve: LINEAR_CURVE_RAW },
    { name: 'PANTONE 185 C', color: PANTONE_185_CMYK, curve: FLAT_50_CURVE_RAW },
  ]);
  const tonePlane: number[] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) tonePlane.push(x < 4 ? 51 : 204);
  }
  return buildPsd({
    width: 8,
    height: 8,
    channels: 1,
    depth: 8,
    colorMode: 8,
    colorModeData: duotone,
    compression: 0,
    imageData: tonePlane,
  });
};

/* ------------------------------------------------------------------ */
/* Synthetic external PDF fixture with a /Separation /SpotA            */
/* ------------------------------------------------------------------ */

/** Builds a 100×100 pt PDF page filled 100% with `/Separation /<spotName>`. */
const buildExternalSpotPdf = async (spotName: string): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const ctx = doc.context;
  const sep = ctx.register(ctx.obj([
    'Separation', spotName, 'DeviceCMYK',
    { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 1, 1, 0] },
  ]));
  page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sep } }));
  const contentRef = ctx.register(PDFRawStream.of(ctx.obj({}), Buffer.from('/CS1 cs 1 scn 0 0 100 100 re f', 'latin1')));
  page.node.set(PDFName.of('Contents'), contentRef);
  return doc.save({ useObjectStreams: false });
};

/* ------------------------------------------------------------------ */
/* Document rendering helpers                                          */
/* ------------------------------------------------------------------ */

type RenderPage = {
  widthMm?: number;
  heightMm?: number;
  postData: PrintPostData[];
};

const renderDocument = async (
  outputDir: string,
  title: string,
  pages: RenderPage[],
  options: {
    pdfx?: Parameters<typeof renderPdf>[0]['pdfx'];
    pdfx1a?: Parameters<typeof renderPdf>[0]['pdfx1a'];
    inkManager?: InkManagerConfig;
    realImages?: Map<string, { absolutePath: string; skipPathExtraction: boolean }>;
  },
): Promise<string> => {
  const result = await renderPdf({
    outputDir,
    fonts: [],
    realImages: options.realImages ?? new Map(),
    enableExternalArtworkSpots: true,
    ...(options.pdfx !== undefined && { pdfx: options.pdfx }),
    ...(options.pdfx1a !== undefined && { pdfx1a: options.pdfx1a }),
    ...(options.inkManager !== undefined && { inkManager: options.inkManager }),
    pages: (async function* () {
      for (const p of pages) {
        yield { widthMm: p.widthMm ?? PAGE_SIZE_MM, heightMm: p.heightMm ?? PAGE_SIZE_MM, bleedMm: ZERO_BLEED, postData: p.postData };
      }
    })(),
  });
  return result.finalPdfPath;
};

/** A background frame item (full height band) with optional spot/mixed-ink spec. */
const bandFrame = (
  id: string,
  x: number,
  width: number,
  legacyCmyk: { c: number; m: number; y: number; k: number },
  spec?: PrintColorSpec,
): PrintPostData<FrameData> => ({
  rect: { x, y: 0, width, height: PAGE_SIZE_MM },
  backgroundColor: legacyCmyk,
  ...(spec !== undefined && { backgroundColorSpec: spec }),
  data: { type: 'frame', id, left: x, top: 0, width, height: PAGE_SIZE_MM },
});

/** An image item (external artwork / PSD / grayscale TIFF). */
const imageItem = (
  id: string,
  x: number,
  width: number,
  extra?: { colorizeColorSpec?: PrintColorSpec; placedSpotInks?: PlacedSpotInkInfo[] },
): PrintPostData<ImageData> => ({
  rect: { x, y: 0, width, height: PAGE_SIZE_MM },
  ...(extra?.colorizeColorSpec !== undefined && { colorizeColorSpec: extra.colorizeColorSpec }),
  ...(extra?.placedSpotInks !== undefined && { placedSpotInks: extra.placedSpotInks }),
  data: { type: 'image', id, dpi: 72, url: '', x: 0, y: 0, width, height: PAGE_SIZE_MM },
});

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe.skipIf(!hasGs || !hasMagick)('renderPdf — Ghostscript tiffsep 별색 실분판 통합 (WU-SC03-09)', () => {
  it('PDF/X-4 preserve: CMYK 4판 + PANTONE 185 C 30% 녹아웃 + SpotGold 혼합잉크가 독립 분판된다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-knockout-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const postData: PrintPostData[] = [
      bandFrame('pantone', 0, 50, PANTONE_185_CMYK, spotSpec('PANTONE 185 C', 30, { model: 'cmyk', cmyk: PANTONE_185_CMYK })),
      bandFrame('spotgold', 50, 50, SPOT_GOLD_CMYK, mixedInkSpec),
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-knockout', [{ postData }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-knockout', documentKey: 'spot-sep-x4-knockout@1', spotColorPolicy: 'preserve' },
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    for (const name of ['Cyan', 'Magenta', 'Yellow', 'Black', 'PANTONE 185 C', 'SpotGold']) {
      expect(plates.has(name), `plate (${name}).tif missing`).toBe(true);
    }

    const pantone = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(pantone.samples, pantone.width, 0.05, 0.45)).toBeCloseTo(0.3, 1);
    expect(regionInkFraction(pantone.samples, pantone.width, 0.55, 0.95)).toBeCloseTo(0, 1);

    const gold = await readPlate(plates.get('SpotGold') as string);
    expect(regionInkFraction(gold.samples, gold.width, 0.05, 0.45)).toBeCloseTo(0, 1);
    expect(regionInkFraction(gold.samples, gold.width, 0.55, 0.95)).toBeCloseTo(1, 1);

    // Knockout: pure spot region has 0% cyan; mixed-ink region carries its 20% Cyan process component.
    const cyan = await readPlate(plates.get('Cyan') as string);
    expect(regionInkFraction(cyan.samples, cyan.width, 0.05, 0.45)).toBeCloseTo(0, 1);
    expect(regionInkFraction(cyan.samples, cyan.width, 0.55, 0.95)).toBeCloseTo(0.2, 1);

    for (const name of ['Magenta', 'Yellow', 'Black']) {
      const plate = await readPlate(plates.get(name) as string);
      expect(regionInkFraction(plate.samples, plate.width, 0, 1)).toBeCloseTo(0, 1);
    }
  });

  it('PDF/X-4 preserve: 오버프린트 별색이 하단 CMYK(Cyan) 판을 녹아웃하지 않고 보존한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-overprint-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const cyanBg = { c: 255, m: 0, y: 0, k: 0 };
    const postData: PrintPostData[] = [
      bandFrame('cyan-bg', 0, PAGE_SIZE_MM, cyanBg),
      bandFrame('spot-op', 0, 50, PANTONE_185_CMYK, spotSpec('PANTONE 185 C', 100, { model: 'cmyk', cmyk: PANTONE_185_CMYK }, true)),
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-overprint', [{ postData }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-overprint', documentKey: 'spot-sep-x4-overprint@1', spotColorPolicy: 'preserve' },
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    const spot = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(spot.samples, spot.width, 0.05, 0.45)).toBeCloseTo(1, 1);
    expect(regionInkFraction(spot.samples, spot.width, 0.55, 0.95)).toBeCloseTo(0, 1);

    const cyan = await readPlate(plates.get('Cyan') as string);
    // Overprint preserves the cyan underneath: both halves stay inked.
    expect(regionInkFraction(cyan.samples, cyan.width, 0.05, 0.45)).toBeGreaterThan(0.5);
    expect(regionInkFraction(cyan.samples, cyan.width, 0.55, 0.95)).toBeGreaterThan(0.5);
  });

  it.skipIf(!gsSupportsPdfxIcc)('PDF/X-4 preserve: Ink Aliasing(SpotA/PANTONE_123_C → SpotB)이 네이티브·외부 PDF·EPS를 단일 SpotB 판으로 통합한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-alias-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const externalPdfPath = join(outputDir, 'external-spota.pdf');
    await writeFile(externalPdfPath, await buildExternalSpotPdf('SpotA'));

    const spotAAlt = { model: 'cmyk' as const, cmyk: { c: 0, m: 91, y: 76, k: 0 } };
    const postData: PrintPostData[] = [
      bandFrame('native-spota', 0, 34, { c: 0, m: 91, y: 76, k: 0 }, spotSpec('SpotA', 100, spotAAlt)),
      imageItem('ext-pdf', 34, 34),
      imageItem('ext-eps', 68, 32),
    ];
    const inkManager: InkManagerConfig = {
      inks: {
        SpotA: { aliasTo: 'SpotB' },
        PANTONE_123_C: { aliasTo: 'SpotB' },
      },
    };
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-alias', [{ postData }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-alias', documentKey: 'spot-sep-x4-alias@1', spotColorPolicy: 'preserve' },
      inkManager,
      realImages: new Map([
        ['ext-pdf', { absolutePath: externalPdfPath, skipPathExtraction: true }],
        ['ext-eps', { absolutePath: EPS_SPOT, skipPathExtraction: true }],
      ]),
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    expect(plates.has('SpotB')).toBe(true);
    expect(plates.has('SpotA')).toBe(false);
    expect(plates.has('PANTONE_123_C')).toBe(false);

    const spotB = await readPlate(plates.get('SpotB') as string);
    expect(regionInkFraction(spotB.samples, spotB.width, 0.05, 0.28)).toBeCloseTo(1, 1); // native SpotA
    expect(regionInkFraction(spotB.samples, spotB.width, 0.38, 0.62)).toBeCloseTo(1, 1); // external PDF SpotA
    expect(regionInkFraction(spotB.samples, spotB.width, 0.72, 0.95)).toBeCloseTo(0.7, 1); // EPS PANTONE_123_C @0.7
  });

  it('PDF/X-4 preserve: 배치 PSD 별색 채널과 그레이스케일 별색 착색이 각각 60%로 별색판에 출력된다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-psd-colorize-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const psdPath = join(outputDir, 'spot.psd');
    await writeFile(psdPath, buildSpotPsd());
    const tiffPath = join(outputDir, 'gray8.tif');
    await writeFile(tiffPath, buildGrayTiff());

    const pantoneAlt = { model: 'cmyk' as const, cmyk: PANTONE_185_CMYK };
    const placedInks: PlacedSpotInkInfo[] = [
      { spotName: 'PANTONE 185 C', alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK }, sourceFormat: 'psd' },
    ];
    const colorize: PrintColorSpec = {
      kind: 'spot',
      spotName: 'PANTONE 185 C',
      tint: 60,
      alternate: pantoneAlt,
      overprint: true,
    };
    const postData: PrintPostData[] = [
      imageItem('psd-spot', 0, 50, { placedSpotInks: placedInks }),
      imageItem('gray-colorize', 50, 50, { colorizeColorSpec: colorize }),
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-psd-colorize', [{ postData }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-psd-colorize', documentKey: 'spot-sep-x4-psd-colorize@1', spotColorPolicy: 'preserve' },
      realImages: new Map([
        ['psd-spot', { absolutePath: psdPath, skipPathExtraction: true }],
        ['gray-colorize', { absolutePath: tiffPath, skipPathExtraction: true }],
      ]),
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    const pantone = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(pantone.samples, pantone.width, 0.05, 0.45)).toBeCloseTo(0.6, 1); // PSD spot channel
    expect(regionInkFraction(pantone.samples, pantone.width, 0.55, 0.72)).toBeCloseTo(0.6, 1); // colourise black half
    expect(regionInkFraction(pantone.samples, pantone.width, 0.78, 0.95)).toBeCloseTo(0, 1); // colourise white half
  });

  it.skipIf(!hasFlatten)('PDF/X-1a preserve: 평탄화·검증 후 별색(오버프린트 포함)이 분판된다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x1a-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const cyanBg = { c: 255, m: 0, y: 0, k: 0 };
    const postData: PrintPostData[] = [
      bandFrame('cyan-bg', 0, PAGE_SIZE_MM, cyanBg),
      bandFrame('spot-op', 0, 50, PANTONE_185_CMYK, spotSpec('PANTONE 185 C', 100, { model: 'cmyk', cmyk: PANTONE_185_CMYK }, true)),
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x1a', [{ postData }], {
      pdfx1a: {
        outputIntent: intent,
        documentTitle: 'spot-sep-x1a',
        documentKey: 'spot-sep-x1a@1',
        spotColorPolicy: 'preserve',
        flatten: { dpi: 150, quality: 100 },
      },
    });

    const header = (await readFile(pdfPath)).subarray(0, 8).toString('latin1');
    expect(header).toBe('%PDF-1.3');

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    expect(plates.has('PANTONE 185 C')).toBe(true);
    const spot = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(spot.samples, spot.width, 0.05, 0.45)).toBeGreaterThan(0.5);
    expect(regionInkFraction(spot.samples, spot.width, 0.55, 0.95)).toBeCloseTo(0, 1);

    const cyan = await readPlate(plates.get('Cyan') as string);
    expect(regionInkFraction(cyan.samples, cyan.width, 0.05, 0.45)).toBeGreaterThan(0.5); // overprint preserved
  });

  it('spotColorPolicy: convert-to-process는 별색판을 0개 만들고 CMYK 4판으로만 분해한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-convert-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const postData: PrintPostData[] = [
      bandFrame('pantone', 0, 50, PANTONE_185_CMYK, spotSpec('PANTONE 185 C', 30, { model: 'cmyk', cmyk: PANTONE_185_CMYK })),
      bandFrame('spotgold', 50, 50, SPOT_GOLD_CMYK, mixedInkSpec),
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-convert', [{ postData }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-convert', documentKey: 'spot-sep-x4-convert@1', spotColorPolicy: 'convert-to-process' },
    });

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    expect(plates.has('PANTONE 185 C')).toBe(false);
    expect(plates.has('SpotGold')).toBe(false);
    for (const name of ['Cyan', 'Magenta', 'Yellow', 'Black']) {
      expect(plates.has(name), `plate (${name}).tif missing`).toBe(true);
    }

    // Process decomposition leaves ink on the CMYK plates.
    const magenta = await readPlate(plates.get('Magenta') as string);
    expect(regionInkFraction(magenta.samples, magenta.width, 0, 1)).toBeGreaterThan(0.05);
    const cyan = await readPlate(plates.get('Cyan') as string);
    expect(regionInkFraction(cyan.samples, cyan.width, 0.55, 0.95)).toBeGreaterThan(0.05);
  });

  it('PDF/X-4 preserve: CMYK + 2 Spot TIFF가 별색판 2장으로 분리되고 채널 농도가 ±1% 이내로 일치한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-tiff-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const irb = [
      ...irbBlock(0x0435, displayInfoV2([
        { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
        { colorSpace: 2, c: cmykToComponents(SPOT_GOLD_CMYK), opacity: 100, kind: 2 },
      ])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C', 'SpotGold'])),
    ];
    // 8×8 chunky 6-sample pixels [C,M,Y,K,S1,S2]: CMYK no ink, S1 raw 102 → 60%, S2 raw 204 → 20%.
    const strip: number[] = [];
    for (let i = 0; i < 8 * 8; i += 1) strip.push(0, 0, 0, 0, 102, 204);
    const tif = buildTiff([
      { tag: 256, type: 4, values: [8] },
      { tag: 257, type: 4, values: [8] },
      { tag: 258, type: 3, values: [8] },
      { tag: 259, type: 3, values: [1] },
      { tag: 262, type: 3, values: [5] },
      { tag: 277, type: 3, values: [6] },
      { tag: 278, type: 4, values: [8] },
      { tag: 284, type: 3, values: [1] },
      { tag: 332, type: 3, values: [1] },
      { tag: 317, type: 3, values: [1] },
      { tag: 34377, type: 7, bytes: irb },
    ], strip);
    const tiffPath = join(outputDir, 'cmyk-2spot.tif');
    await writeFile(tiffPath, tif);

    const placedInks: PlacedSpotInkInfo[] = [
      { spotName: 'PANTONE 185 C', alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK }, sourceFormat: 'tiff' },
      { spotName: 'SpotGold', alternate: { model: 'cmyk', cmyk: SPOT_GOLD_CMYK }, sourceFormat: 'tiff' },
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-tiff', [{
      postData: [imageItem('cmyk-2spot', 0, PAGE_SIZE_MM, { placedSpotInks: placedInks })],
    }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-tiff', documentKey: 'spot-sep-x4-tiff@1', spotColorPolicy: 'preserve' },
      realImages: new Map([['cmyk-2spot', { absolutePath: tiffPath, skipPathExtraction: true }]]),
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    expect(plates.has('PANTONE 185 C')).toBe(true);
    expect(plates.has('SpotGold')).toBe(true);

    const pantone = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(pantone.samples, pantone.width, 0.05, 0.95)).toBeCloseTo(0.6, 2);
    const gold = await readPlate(plates.get('SpotGold') as string);
    expect(regionInkFraction(gold.samples, gold.width, 0.05, 0.95)).toBeCloseTo(0.2, 2);

    for (const name of ['Cyan', 'Magenta', 'Yellow', 'Black']) {
      const plate = await readPlate(plates.get(name) as string);
      expect(regionInkFraction(plate.samples, plate.width, 0, 1)).toBeCloseTo(0, 1);
    }
  });

  it('PDF/X-4 preserve: 2-ink Duotone PSD가 두 잉크판으로 분리되고 곡선 농도가 ±1% 이내로 일치한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-duotone-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });

    const psdPath = join(outputDir, 'duotone.psd');
    await writeFile(psdPath, buildDuotonePsd());

    const placedInks: PlacedSpotInkInfo[] = [
      { spotName: 'DuoBlack', alternate: { model: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 255 } }, sourceFormat: 'psd' },
      { spotName: 'PANTONE 185 C', alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK }, sourceFormat: 'psd' },
    ];
    const pdfPath = await renderDocument(outputDir, 'spot-sep-x4-duotone', [{
      postData: [imageItem('duotone', 0, PAGE_SIZE_MM, { placedSpotInks: placedInks })],
    }], {
      pdfx: { outputIntent: intent, documentTitle: 'spot-sep-x4-duotone', documentKey: 'spot-sep-x4-duotone@1', spotColorPolicy: 'preserve' },
      realImages: new Map([['duotone', { absolutePath: psdPath, skipPathExtraction: true }]]),
    });

    const report = await validatePdfx4(pdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);

    const plates = await runTiffsep(pdfPath, outputDir, 'sep');
    expect(plates.has('DuoBlack')).toBe(true);
    expect(plates.has('PANTONE 185 C')).toBe(true);

    const expectedDuoLeft = evaluateDuotoneCurve(LINEAR_CURVE, 0.8);
    const expectedDuoRight = evaluateDuotoneCurve(LINEAR_CURVE, 0.2);
    const expectedPantone = evaluateDuotoneCurve(FLAT_50_CURVE, 0.5);

    const duo = await readPlate(plates.get('DuoBlack') as string);
    expect(regionInkFraction(duo.samples, duo.width, 0.05, 0.45)).toBeCloseTo(expectedDuoLeft, 2);
    expect(regionInkFraction(duo.samples, duo.width, 0.55, 0.95)).toBeCloseTo(expectedDuoRight, 2);

    const pantone = await readPlate(plates.get('PANTONE 185 C') as string);
    expect(regionInkFraction(pantone.samples, pantone.width, 0.05, 0.95)).toBeCloseTo(expectedPantone, 2);
  });

  it.skipIf(!gsSupportsPdfxIcc)('generateDocumentPdf: 외부 PDF에만 존재하는 ExternalOnlySpot을 사전 수집해 alias/convert/mixed DeviceN을 처리한다', async () => {
    const outputDir = await makeOutputDir('spot-sep-x4-external-only-');
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const externalPath = join(outputDir, 'external-only.pdf');
    const docPdf = await PDFDocument.create();
    const docPage = docPdf.addPage([100, 100]);
    const ctx = docPdf.context;
    const sepRefs: Record<string, ReturnType<typeof ctx.register>> = {};
    for (const name of ['DocSpot', 'ExternalOnlySpot']) {
      sepRefs[name] = ctx.register(ctx.obj([
        'Separation', name, 'DeviceCMYK',
        { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 1, 1, 0] },
      ]));
    }
    const tintPs = '{\npop\npop\n0.25\n0.5\n0.75\n0\n}\n';
    const tintRef = ctx.register(PDFRawStream.of(
      ctx.obj({
        FunctionType: 4,
        Domain: [0, 1, 0, 1],
        Range: [0, 1, 0, 1, 0, 1, 0, 1],
      }),
      Buffer.from(tintPs, 'latin1'),
    ));
    const deviceNRef = ctx.register(ctx.obj([
      'DeviceN',
      ['DocSpot', 'ExternalOnlySpot'],
      'DeviceCMYK',
      tintRef,
      {
        Subtype: 'DeviceN',
        Colorants: { DocSpot: sepRefs.DocSpot, ExternalOnlySpot: sepRefs.ExternalOnlySpot },
      },
    ]));
    docPage.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: deviceNRef } }));
    docPage.node.set(
      PDFName.of('Contents'),
      ctx.register(PDFRawStream.of(ctx.obj({}), Buffer.from('/CS1 cs 0.5 0.5 scn 0 0 100 100 re f', 'latin1'))),
    );
    await writeFile(externalPath, await docPdf.save({ useObjectStreams: false }));

    const makeDoc = (inkManager: InkManagerConfig): DocumentData => ({
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
      colors: {
        DocSpot: {
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 255, m: 0, y: 0, k: 0 },
          spotName: 'DocSpot',
        },
      },
      inkManager,
      pages: [{
        width: 100,
        height: 100,
        columns: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
        children: [
          {
            type: 'frame',
            id: 'native-docspot',
            position: 'absolute',
            left: 0,
            top: 0,
            width: 50,
            height: 100,
            backgroundColor: 'DocSpot',
          },
          {
            type: 'frame',
            id: 'external-only-frame',
            position: 'absolute',
            left: 50,
            top: 0,
            width: 50,
            height: 100,
            children: {
              type: 'image',
              id: 'external-only',
              url: 'external-only.pdf',
              dpi: 72,
              x: 0,
              y: 0,
              width: 50,
              height: 100,
            },
          },
        ],
      }],
    });
    const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const provider: PdfResourceProvider = {
      loadFonts: async () => [],
      loadColors: async () => ({}),
      resolveWorkImage: async () => tinyPngBase64,
      resolveOriginalImage: async (url) => url === 'external-only.pdf'
        ? { absolutePath: externalPath, skipPathExtraction: true }
        : null,
    };

    const aliasResult = await generateDocumentPdf({
      pageData: makeDoc({ inks: { ExternalOnlySpot: { aliasTo: 'SpotB' } } }),
      provider,
      enableExternalArtworkSpots: true,
      pdfx: {
        outputIntent: intent,
        documentTitle: 'external-only-alias',
        documentKey: 'external-only-alias@1',
        spotColorPolicy: 'preserve',
      },
    });
    const aliasReport = await validatePdfx4(aliasResult.pdfPath, { spotColorPolicy: 'preserve' });
    expect(aliasReport.violations).toEqual([]);
    const aliasOutDir = await makeOutputDir('spot-sep-x4-external-only-alias-');
    const aliasPlates = await runTiffsep(aliasResult.pdfPath, aliasOutDir, 'sep');
    expect(aliasPlates.has('DocSpot')).toBe(true);
    expect(aliasPlates.has('SpotB')).toBe(true);
    expect(aliasPlates.has('ExternalOnlySpot')).toBe(false);

    const convertResult = await generateDocumentPdf({
      pageData: makeDoc({ inks: { ExternalOnlySpot: { aliasTo: 'SpotB', convertToProcess: true } } }),
      provider,
      enableExternalArtworkSpots: true,
      pdfx: {
        outputIntent: intent,
        documentTitle: 'external-only-convert',
        documentKey: 'external-only-convert@1',
        spotColorPolicy: 'preserve',
      },
    });
    const convertReport = await validatePdfx4(convertResult.pdfPath, { spotColorPolicy: 'preserve' });
    expect(convertReport.violations).toEqual([]);
    const convertOutDir = await makeOutputDir('spot-sep-x4-external-only-convert-');
    const convertPlates = await runTiffsep(convertResult.pdfPath, convertOutDir, 'sep');
    expect(convertPlates.has('DocSpot')).toBe(true);
    expect(convertPlates.has('SpotB')).toBe(false);
    expect(convertPlates.has('ExternalOnlySpot')).toBe(false);
  }, 60_000);
});
