import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib';
import { getIccProfileId } from '../color/icc-profile.js';
import {
  GS_VERSION_UNSUPPORTED_CODE,
  MIN_PDFX_GS_VERSION,
  isGsVersionAtLeast,
  parseGsVersion,
  resetGsVersionCache,
  resolveGsBin,
} from '../lib/index.js';
import { convertImageToPdf } from './image-to-pdf.js';

const GS_BIN = resolveGsBin();
const gsVersion = ((): ReturnType<typeof parseGsVersion> => {
  const result = spawnSync(GS_BIN, ['--version'], { encoding: 'utf8' });
  if (result.status !== 0) return null;
  return parseGsVersion(result.stdout);
})();
const gsAvailable = gsVersion !== null;
const gsSupportsPdfxIcc = gsVersion !== null && isGsVersionAtLeast(gsVersion, MIN_PDFX_GS_VERSION);

// transicc expects a file or a regular pipe on stdin. A Node child-process
// input socket may block in LittleCMS, so pass the sample file descriptor.
const runTransicc = (args: string[], input: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'publix-transicc-'));
  try {
    const file = join(dir, 'sample.txt');
    writeFileSync(file, input);
    const fd = openSync(file, 'r');
    try {
      return spawnSync('transicc', args, { stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 5000 });
    } finally {
      closeSync(fd);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const transiccAvailable = ((): boolean => {
  const result = runTransicc(['-n', '-i', '*sRGB', '-o', '*Lab'], '128 128 128\n');
  return result.status === 0 && result.stdout.trim().length > 0;
})();

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(__dirname, '__fixtures__');
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const iccPath = (name: string): string => resolve(ICC_DIR, name);

const ISO_ICC_PATH = iccPath('ISOcoated_v2_eci.icc');
const WAN_ICC_PATH = iccPath('WAN-IFRAnewspaper26v5.icc');
const JC_ICC_PATH = iccPath('JapanColor2001Coated.icc');

const ISO_ICC_BYTES = new Uint8Array(readFileSync(ISO_ICC_PATH));
const WAN_ICC_BYTES = new Uint8Array(readFileSync(WAN_ICC_PATH));
const JC_ICC_BYTES = new Uint8Array(readFileSync(JC_ICC_PATH));

const ISO_INTENT_ID = getIccProfileId(ISO_ICC_BYTES);
const WAN_INTENT_ID = getIccProfileId(WAN_ICC_BYTES);

const FORBIDDEN_COLOR_SPACE_NAMES = new Set(['/ICCBased', '/DeviceRGB', '/CalRGB', '/CalGray', '/Lab']);
const FORBIDDEN_INLINE_CS_NAMES = new Set(['/RGB', '/DeviceRGB', '/ICCBased', '/CalRGB', '/CalGray', '/Lab']);

const PERCENT_SCALE = 100;
const BYTE_MAX = 255;
const DEVICE_CMYK_TOLERANCE_PCT = 0.1;
const ICC_MATCH_TOLERANCE_PCT = 1.5;
const RGB_MATCH_TOLERANCE_PCT = 2.0;
const ICC_DIFF_THRESHOLD_PCT = 5;
const CALGRAY_DIFF_THRESHOLD_PCT = 20;
const SPOT_ALT_TOLERANCE_PCT = 0.5;
const PNG_PREDICTOR_FILTER_BYTE = 1;
const CMYK_CHANNELS = 4;
const CALIBRATED_GAMMA = 2.2;

type CmykPercent = readonly [number, number, number, number];

/**
 * Reference CMYK percentages computed via `transicc -n -t 1 -b` (LittleCMS 2.20)
 * so assertions still validate colour transforms when `transicc` is absent.
 */
const TRANSICC_FALLBACK_REFS = {
  jcToIso: [17.23, 58.3, 40.63, 12.02] as CmykPercent,
  jcToWan: [4.51, 45.66, 26.91, 19.44] as CmykPercent,
  labToIso: [56.31, 61.59, 2.95, 0] as CmykPercent,
  labToWan: [44.67, 54.42, 0.53, 7.32] as CmykPercent,
  calGrayToIso: [46.58, 37.56, 36.98, 22.75] as CmykPercent,
  calGrayToWan: [6.76, 2.4, 1.57, 50.15] as CmykPercent,
  srgbToIso: [3.46, 88.4, 93.58, 12.21] as CmykPercent,
  srgbToWan: [0, 92.89, 98.47, 15.51] as CmykPercent,
};

/**
 * Runs `transicc -n -t 1 -b` when installed, returning CMYK percentages.
 *
 * @param inputProfile - Input profile path or built-in name (e.g. `'*Lab'`, `'*sRGB'`).
 * @param outputProfile - Destination CMYK ICC profile path.
 * @param values - Input channel values in `transicc` units.
 * @param fallback - Pre-measured reference values used when `transicc` is unavailable.
 * @returns CMYK percentages (`0..100`).
 * @throws {Error} When `transicc` runs but exits non-zero or returns invalid output.
 */
const getTransiccRef = (
  inputProfile: string,
  outputProfile: string,
  values: readonly number[],
  fallback: CmykPercent,
): CmykPercent => {
  if (!transiccAvailable) return fallback;
  const result = runTransicc(
    ['-n', '-t', '1', '-b', '-i', inputProfile, '-o', outputProfile],
    `${values.join(' ')}\n`,
  );
  if (result.status !== 0) {
    throw new Error(`transicc failed (${result.status}): ${result.stderr}`);
  }
  const parsed = result.stdout.trim().split(/\s+/).map(Number);
  if (parsed.length !== CMYK_CHANNELS || parsed.some((v) => !Number.isFinite(v))) {
    throw new Error(`Unexpected transicc output: ${result.stdout}`);
  }
  return [parsed[0] ?? 0, parsed[1] ?? 0, parsed[2] ?? 0, parsed[3] ?? 0];
};

/**
 * Computes the maximum absolute channel difference between two CMYK tuples.
 *
 * @param actual - Measured CMYK percentages.
 * @param expected - Reference CMYK percentages.
 * @returns Max `|actual[i] - expected[i]|` across all 4 channels.
 */
const maxChannelDelta = (actual: CmykPercent, expected: CmykPercent): number =>
  Math.max(...actual.map((value, idx) => Math.abs(value - (expected[idx] ?? 0))));

/**
 * Collects every `PDFName` reachable from a document's indirect objects so the
 * test can assert that no forbidden colour-space name survives X-1a conversion.
 *
 * @param doc - Loaded PDF document.
 * @returns Set of PDF name strings (e.g. `'/DeviceCMYK'`).
 */
const collectNameStrings = (doc: PDFDocument): Set<string> => {
  const names = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node instanceof PDFName) {
      names.add(node.asString());
      return;
    }
    if (node instanceof PDFRef) {
      visit(doc.context.lookup(node));
      return;
    }
    if (node instanceof PDFArray) {
      for (let i = 0; i < node.size(); i++) visit(node.get(i));
      return;
    }
    if (node instanceof PDFDict) {
      for (const key of node.keys()) {
        names.add(key.asString());
        visit(node.get(key));
      }
      return;
    }
    if (node instanceof PDFStream) {
      visit(node.dict);
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    visit(obj);
  }
  return names;
};

/**
 * Decodes page 0's content stream buffer (handling FlateDecode).
 *
 * @param doc - Loaded PDF document.
 * @returns Raw decompressed content stream bytes.
 * @throws {Error} When page 0 has no readable raw content stream.
 */
const readPageContentBytes = (doc: PDFDocument): Buffer => {
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  if (contents === undefined) {
    throw new Error('Expected page 0 to contain a /Contents stream');
  }
  const resolved = doc.context.lookup(contents);
  if (!(resolved instanceof PDFRawStream)) {
    throw new Error('Expected page 0 /Contents to resolve to a PDFRawStream');
  }
  const filter = resolved.dict.get(PDFName.of('Filter'));
  const raw = resolved.getContents();
  if (filter instanceof PDFName && filter.asString() === '/FlateDecode') {
    return inflateSync(raw);
  }
  return Buffer.from(raw);
};

/**
 * Extracts all inline image `/CS` or `/ColorSpace` tokens from a content stream.
 *
 * @param contentBytes - Decompressed page content stream bytes.
 * @returns List of inline image colour-space names (e.g. `'/DeviceCMYK'`).
 */
const extractInlineImageColorSpaces = (contentBytes: Buffer): string[] => {
  const text = contentBytes.toString('latin1');
  const spaces: string[] = [];
  const biRegex = /\bBI\b([\s\S]*?)\bID\s/g;
  let match: RegExpExecArray | null;
  while ((match = biRegex.exec(text)) !== null) {
    const header = match[1] ?? '';
    const csMatch = /\/(?:CS|ColorSpace)\s*(\/[A-Za-z0-9]+)/.exec(header);
    if (csMatch !== null && csMatch[1] !== undefined) {
      spaces.push(csMatch[1]);
    }
  }
  return spaces;
};

/**
 * Asserts zero forbidden colour spaces across both indirect objects and inline images.
 *
 * @param doc - Converted PDF document.
 * @param contentBytes - Decompressed page 0 content stream bytes.
 */
const assertNoForbiddenColorSpaces = (doc: PDFDocument, contentBytes: Buffer): void => {
  const names = collectNameStrings(doc);
  for (const forbidden of FORBIDDEN_COLOR_SPACE_NAMES) {
    expect(names.has(forbidden), `unexpected PDF name ${forbidden}`).toBe(false);
  }
  const inlineSpaces = extractInlineImageColorSpaces(contentBytes);
  for (const cs of inlineSpaces) {
    expect(FORBIDDEN_INLINE_CS_NAMES.has(cs), `unexpected inline image CS ${cs}`).toBe(false);
  }
};

/**
 * Extracts all `k` (DeviceCMYK non-stroking fill) operators in stream order as CMYK percentages.
 *
 * @param contentBytes - Decompressed page 0 content stream bytes.
 * @returns Array of CMYK percentage tuples (`0..100`).
 */
const extractFillCmykOps = (contentBytes: Buffer): CmykPercent[] => {
  const text = contentBytes.toString('latin1');
  const regex = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+k\b/g;
  const results: CmykPercent[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    results.push([
      Number(match[1]) * PERCENT_SCALE,
      Number(match[2]) * PERCENT_SCALE,
      Number(match[3]) * PERCENT_SCALE,
      Number(match[4]) * PERCENT_SCALE,
    ]);
  }
  return results;
};

/**
 * Decodes the first pixel of a Flate-compressed inline CMYK image in a content stream.
 *
 * @param contentBytes - Decompressed page 0 content stream bytes.
 * @returns First pixel CMYK percentages (`0..100`).
 * @throws {Error} When no inline image stream is found.
 */
const decodeFirstInlineImageCmykPixel = (contentBytes: Buffer): CmykPercent => {
  const start = contentBytes.indexOf(Buffer.from('ID '));
  const end = start === -1 ? -1 : contentBytes.indexOf(Buffer.from('\nEI'), start + 3);
  const spaceEnd = start === -1 ? -1 : contentBytes.indexOf(Buffer.from(' EI'), start + 3);
  const eiPos = end !== -1 ? end : spaceEnd;
  if (start === -1 || eiPos === -1) {
    throw new Error('Expected inline image (ID ... EI) in content stream');
  }
  const header = contentBytes.subarray(0, start).toString('latin1');
  const usesPredictor = /\/Predictor\s+15\b/.test(header);
  const raw = inflateSync(contentBytes.subarray(start + 3, eiPos));
  const offset = usesPredictor ? PNG_PREDICTOR_FILTER_BYTE : 0;
  return [
    ((raw[offset] ?? 0) / BYTE_MAX) * PERCENT_SCALE,
    ((raw[offset + 1] ?? 0) / BYTE_MAX) * PERCENT_SCALE,
    ((raw[offset + 2] ?? 0) / BYTE_MAX) * PERCENT_SCALE,
    ((raw[offset + 3] ?? 0) / BYTE_MAX) * PERCENT_SCALE,
  ];
};

/**
 * Returns the first ExtGState dictionary on page 0 matching a predicate.
 *
 * @param doc - Loaded PDF document.
 * @returns Array of resolved ExtGState dictionaries.
 */
const getPageExtGStates = (doc: PDFDocument): PDFDict[] => {
  const res = doc.getPage(0).node.Resources();
  const gsDict = doc.context.lookup(res?.get(PDFName.of('ExtGState')));
  if (!(gsDict instanceof PDFDict)) return [];
  const states: PDFDict[] = [];
  for (const key of gsDict.keys()) {
    const state = doc.context.lookup(gsDict.get(key));
    if (state instanceof PDFDict) states.push(state);
  }
  return states;
};

/**
 * Returns all page 0 ColorSpace resource arrays (e.g. `[/Separation, name, alt, fn]`).
 *
 * @param doc - Loaded PDF document.
 * @returns Array of resolved ColorSpace `PDFArray` entries.
 */
const getPageColorSpaceArrays = (doc: PDFDocument): PDFArray[] => {
  const res = doc.getPage(0).node.Resources();
  const csDict = doc.context.lookup(res?.get(PDFName.of('ColorSpace')));
  if (!(csDict instanceof PDFDict)) return [];
  const arrays: PDFArray[] = [];
  for (const key of csDict.keys()) {
    const entry = doc.context.lookup(csDict.get(key));
    if (entry instanceof PDFArray) arrays.push(entry);
  }
  return arrays;
};

/**
 * Builds a deterministic PDF containing `ICCBased` CMYK (`JapanColor2001Coated`),
 * `CalRGB`, `Lab`, `CalGray`, and plain `DeviceCMYK` patches.
 *
 * @param outputPath - Destination PDF file path.
 */
const buildIccEmbeddedArtworkPdf = async (outputPath: string): Promise<void> => {
  const doc = await PDFDocument.create();
  const iccStream = doc.context.flateStream(JC_ICC_BYTES, {
    N: CMYK_CHANNELS,
    Alternate: PDFName.of('DeviceCMYK'),
  });
  const iccCs = doc.context.obj([PDFName.of('ICCBased'), doc.context.register(iccStream)]);
  const calRgb = doc.context.obj([
    PDFName.of('CalRGB'),
    doc.context.obj({
      WhitePoint: [0.9505, 1.0, 1.089],
      Gamma: [CALIBRATED_GAMMA, CALIBRATED_GAMMA, CALIBRATED_GAMMA],
      Matrix: [0.4124, 0.2126, 0.0193, 0.3576, 0.7152, 0.1192, 0.1805, 0.0722, 0.9505],
    }),
  ]);
  const lab = doc.context.obj([
    PDFName.of('Lab'),
    doc.context.obj({
      WhitePoint: [0.9642, 1.0, 0.8249],
      Range: [-128, 127, -128, 127],
    }),
  ]);
  const calGray = doc.context.obj([
    PDFName.of('CalGray'),
    doc.context.obj({
      WhitePoint: [0.9505, 1.0, 1.089],
      Gamma: CALIBRATED_GAMMA,
    }),
  ]);
  const page = doc.addPage([300, 100]);
  page.node.Resources()?.set(
    PDFName.of('ColorSpace'),
    doc.context.obj({
      ICCCMYK: doc.context.register(iccCs),
      CRGB: doc.context.register(calRgb),
      CLAB: doc.context.register(lab),
      CGRAY: doc.context.register(calGray),
    }),
  );
  const content = [
    'q /ICCCMYK cs 0.2 0.6 0.4 0.1 scn 0 0 50 50 re f Q',
    'q /CRGB cs 0.8 0.2 0.1 scn 60 0 50 50 re f Q',
    'q /CLAB cs 50 20 -30 scn 120 0 50 50 re f Q',
    'q /CGRAY cs 0.5 scn 180 0 50 50 re f Q',
    'q 0.2 0.6 0.4 0.1 k 240 0 50 50 re f Q',
  ].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(content)));
  await writeFile(outputPath, await doc.save());
};

/**
 * Builds a deterministic PDF containing a `Separation` colour with explicit
 * `/OP true /op true /OPM 1` overprint graphics state.
 *
 * @param outputPath - Destination PDF file path.
 */
const buildSpotOverprintPdf = async (outputPath: string): Promise<void> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const tintFn = doc.context.obj({
    FunctionType: 2,
    Domain: [0, 1],
    C0: [0, 0, 0, 0],
    C1: [0.25, 0, 0.9, 0],
    N: 1,
  });
  const sepCs = doc.context.obj([
    PDFName.of('Separation'),
    PDFName.of('PANTONE_123_C'),
    PDFName.of('DeviceCMYK'),
    doc.context.register(tintFn),
  ]);
  const gsOp = doc.context.obj({ OP: true, op: true, OPM: 1 });
  const res = page.node.Resources();
  res?.set(PDFName.of('ColorSpace'), doc.context.obj({ S1: doc.context.register(sepCs) }));
  res?.set(PDFName.of('ExtGState'), doc.context.obj({ GSOP: doc.context.register(gsOp) }));
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(doc.context.flateStream('/GSOP gs /S1 cs 0.7 scn /S1 CS 0.5 SCN 0 0 100 100 re B\n')),
  );
  await writeFile(outputPath, await doc.save());
};

describe.skipIf(!gsSupportsPdfxIcc)('image-to-pdf — PDF/X-1a Ghostscript 정규화 (integration)', () => {
  let testOutDir: string;
  let iccArtworkPdfPath: string;
  let spotOverprintPdfPath: string;

  beforeAll(async () => {
    testOutDir = await mkdtemp(join(tmpdir(), 'image-to-pdf-x1a-int-'));
    iccArtworkPdfPath = join(testOutDir, 'icc-embedded-artwork.pdf');
    spotOverprintPdfPath = join(testOutDir, 'spot-overprint.pdf');
    await buildIccEmbeddedArtworkPdf(iccArtworkPdfPath);
    await buildSpotOverprintPdf(spotOverprintPdfPath);
  });

  afterAll(async () => {
    await rm(testOutDir, { recursive: true, force: true });
  });

  it('ICC 내장 PDF(ICCBased CMYK·CalRGB·Lab·CalGray·DeviceCMYK)는 두 OutputIntent ICC에 따라 다른 정확한 CMYK로 변환되고 DeviceCMYK는 보존된다', async () => {
    const isoOut = join(testOutDir, 'icc-artwork-iso.pdf');
    const wanOut = join(testOutDir, 'icc-artwork-wan.pdf');
    await convertImageToPdf(iccArtworkPdfPath, isoOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });
    await convertImageToPdf(iccArtworkPdfPath, wanOut, 300, {
      pdfx4: {
        outputIntentProfileId: WAN_INTENT_ID,
        outputIntentIccProfile: WAN_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });

    const isoDoc = await PDFDocument.load(await readFile(isoOut), { updateMetadata: false });
    const wanDoc = await PDFDocument.load(await readFile(wanOut), { updateMetadata: false });
    const isoContent = readPageContentBytes(isoDoc);
    const wanContent = readPageContentBytes(wanDoc);
    assertNoForbiddenColorSpaces(isoDoc, isoContent);
    assertNoForbiddenColorSpaces(wanDoc, wanContent);

    const isoFills = extractFillCmykOps(isoContent);
    const wanFills = extractFillCmykOps(wanContent);
    expect(isoFills).toHaveLength(5);
    expect(wanFills).toHaveLength(5);

    const [isoJc, isoCalRgb, isoLab, isoCalGray, isoDev] = isoFills as [
      CmykPercent, CmykPercent, CmykPercent, CmykPercent, CmykPercent,
    ];
    const [wanJc, wanCalRgb, wanLab, wanCalGray, wanDev] = wanFills as [
      CmykPercent, CmykPercent, CmykPercent, CmykPercent, CmykPercent,
    ];

    // Two distinct OutputIntent ICCs MUST produce distinct CMYK values (fails if -sOutputICCProfile is omitted).
    expect(maxChannelDelta(isoJc, wanJc)).toBeGreaterThan(ICC_DIFF_THRESHOLD_PCT);
    expect(maxChannelDelta(isoCalRgb, wanCalRgb)).toBeGreaterThan(ICC_DIFF_THRESHOLD_PCT);
    expect(maxChannelDelta(isoLab, wanLab)).toBeGreaterThan(ICC_DIFF_THRESHOLD_PCT);
    expect(maxChannelDelta(isoCalGray, wanCalGray)).toBeGreaterThan(CALGRAY_DIFF_THRESHOLD_PCT);

    // Match LittleCMS transicc -t 1 -b references.
    const refJcIso = getTransiccRef(JC_ICC_PATH, ISO_ICC_PATH, [20, 60, 40, 10], TRANSICC_FALLBACK_REFS.jcToIso);
    const refJcWan = getTransiccRef(JC_ICC_PATH, WAN_ICC_PATH, [20, 60, 40, 10], TRANSICC_FALLBACK_REFS.jcToWan);
    const refLabIso = getTransiccRef('*Lab', ISO_ICC_PATH, [50, 20, -30], TRANSICC_FALLBACK_REFS.labToIso);
    const refLabWan = getTransiccRef('*Lab', WAN_ICC_PATH, [50, 20, -30], TRANSICC_FALLBACK_REFS.labToWan);
    const calGrayL = 116 * Math.pow(Math.pow(0.5, CALIBRATED_GAMMA), 1 / 3) - 16;
    const refGrayIso = getTransiccRef('*Lab', ISO_ICC_PATH, [calGrayL, 0, 0], TRANSICC_FALLBACK_REFS.calGrayToIso);
    const refGrayWan = getTransiccRef('*Lab', WAN_ICC_PATH, [calGrayL, 0, 0], TRANSICC_FALLBACK_REFS.calGrayToWan);

    expect(maxChannelDelta(isoJc, refJcIso)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(wanJc, refJcWan)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(isoLab, refLabIso)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(wanLab, refLabWan)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(isoCalGray, refGrayIso)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(wanCalGray, refGrayWan)).toBeLessThanOrEqual(ICC_MATCH_TOLERANCE_PCT);

    // Known DeviceCMYK patch (0.2, 0.6, 0.4, 0.1) passes through unchanged.
    const expectedDevCmyk: CmykPercent = [20, 60, 40, 10];
    expect(maxChannelDelta(isoDev, expectedDevCmyk)).toBeLessThanOrEqual(DEVICE_CMYK_TOLERANCE_PCT);
    expect(maxChannelDelta(wanDev, expectedDevCmyk)).toBeLessThanOrEqual(DEVICE_CMYK_TOLERANCE_PCT);
  });

  it('RGB 래스터 이미지(colorimage) 포함 EPS는 금지 색공간 없이 선택된 OutputIntent별 CMYK로 변환된다', async () => {
    const inputPath = join(FIXTURES_DIR, 'rgb-image.eps');
    const isoOut = join(testOutDir, 'rgb-image-iso.pdf');
    const wanOut = join(testOutDir, 'rgb-image-wan.pdf');
    await convertImageToPdf(inputPath, isoOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });
    await convertImageToPdf(inputPath, wanOut, 300, {
      pdfx4: {
        outputIntentProfileId: WAN_INTENT_ID,
        outputIntentIccProfile: WAN_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });

    const isoDoc = await PDFDocument.load(await readFile(isoOut), { updateMetadata: false });
    const wanDoc = await PDFDocument.load(await readFile(wanOut), { updateMetadata: false });
    const isoContent = readPageContentBytes(isoDoc);
    const wanContent = readPageContentBytes(wanDoc);
    assertNoForbiddenColorSpaces(isoDoc, isoContent);
    assertNoForbiddenColorSpaces(wanDoc, wanContent);
    // ISO 32000-1 §8.9.7 Table 94 allows /CMYK as the standard inline-image abbreviation for /DeviceCMYK.
    const ALLOWED_INLINE_CMYK = new Set(['/DeviceCMYK', '/CMYK']);
    const isoInlineSpaces = extractInlineImageColorSpaces(isoContent);
    const wanInlineSpaces = extractInlineImageColorSpaces(wanContent);
    expect(isoInlineSpaces).toHaveLength(1);
    expect(wanInlineSpaces).toHaveLength(1);
    expect(ALLOWED_INLINE_CMYK.has(isoInlineSpaces[0] ?? '')).toBe(true);
    expect(ALLOWED_INLINE_CMYK.has(wanInlineSpaces[0] ?? '')).toBe(true);

    const isoPixel = decodeFirstInlineImageCmykPixel(isoContent);
    const wanPixel = decodeFirstInlineImageCmykPixel(wanContent);
    expect(maxChannelDelta(isoPixel, wanPixel)).toBeGreaterThan(2);

    const refIso = getTransiccRef('*sRGB', ISO_ICC_PATH, [204, 51, 26], TRANSICC_FALLBACK_REFS.srgbToIso);
    const refWan = getTransiccRef('*sRGB', WAN_ICC_PATH, [204, 51, 26], TRANSICC_FALLBACK_REFS.srgbToWan);
    expect(maxChannelDelta(isoPixel, refIso)).toBeLessThanOrEqual(RGB_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(wanPixel, refWan)).toBeLessThanOrEqual(RGB_MATCH_TOLERANCE_PCT);
  });

  it('RGB 벡터 EPS는 금지 색공간 없이 선택된 OutputIntent별 CMYK로 변환된다', async () => {
    const inputPath = join(FIXTURES_DIR, 'rgb-vector.eps');
    const isoOut = join(testOutDir, 'rgb-vector-iso.pdf');
    const wanOut = join(testOutDir, 'rgb-vector-wan.pdf');
    await convertImageToPdf(inputPath, isoOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });
    await convertImageToPdf(inputPath, wanOut, 300, {
      pdfx4: {
        outputIntentProfileId: WAN_INTENT_ID,
        outputIntentIccProfile: WAN_ICC_BYTES,
        profile: 'pdfx1a',
      },
    });

    const isoDoc = await PDFDocument.load(await readFile(isoOut), { updateMetadata: false });
    const wanDoc = await PDFDocument.load(await readFile(wanOut), { updateMetadata: false });
    const isoContent = readPageContentBytes(isoDoc);
    const wanContent = readPageContentBytes(wanDoc);
    assertNoForbiddenColorSpaces(isoDoc, isoContent);
    assertNoForbiddenColorSpaces(wanDoc, wanContent);

    const isoFill = extractFillCmykOps(isoContent)[0];
    const wanFill = extractFillCmykOps(wanContent)[0];
    expect(isoFill).toBeDefined();
    expect(wanFill).toBeDefined();
    expect(maxChannelDelta(isoFill!, wanFill!)).toBeGreaterThan(2);

    const refIso = getTransiccRef('*sRGB', ISO_ICC_PATH, [204, 51, 25.5], TRANSICC_FALLBACK_REFS.srgbToIso);
    const refWan = getTransiccRef('*sRGB', WAN_ICC_PATH, [204, 51, 25.5], TRANSICC_FALLBACK_REFS.srgbToWan);
    expect(maxChannelDelta(isoFill!, refIso)).toBeLessThanOrEqual(RGB_MATCH_TOLERANCE_PCT);
    expect(maxChannelDelta(wanFill!, refWan)).toBeLessThanOrEqual(RGB_MATCH_TOLERANCE_PCT);
  });

  it('Separation 특별색+오버프린트 EPS는 preserve 시 Separation(DeviceCMYK 대체)+/op를 유지하고 convert-to-process 시 CMYK로 변환된다', async () => {
    const inputPath = join(FIXTURES_DIR, 'spot-overprint.eps');
    const preserveOut = join(testOutDir, 'spot-preserve.pdf');
    const convertOut = join(testOutDir, 'spot-convert.pdf');

    await convertImageToPdf(inputPath, preserveOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx1a',
      },
    });
    await convertImageToPdf(inputPath, convertOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        spotColorPolicy: 'convert-to-process',
        profile: 'pdfx1a',
      },
    });

    const presDoc = await PDFDocument.load(await readFile(preserveOut), { updateMetadata: false });
    const presContent = readPageContentBytes(presDoc);
    assertNoForbiddenColorSpaces(presDoc, presContent);
    const presSpaces = getPageColorSpaceArrays(presDoc);
    expect(presSpaces.some((arr) =>
      arr.get(0)?.toString() === '/Separation'
      && arr.get(2)?.toString() === '/DeviceCMYK')).toBe(true);
    expect(getPageExtGStates(presDoc).some((gs) => gs.get(PDFName.of('op')) === PDFBool.True)).toBe(true);

    const convDoc = await PDFDocument.load(await readFile(convertOut), { updateMetadata: false });
    const convContent = readPageContentBytes(convDoc);
    assertNoForbiddenColorSpaces(convDoc, convContent);
    expect(collectNameStrings(convDoc).has('/Separation')).toBe(false);
    const convFill = extractFillCmykOps(convContent)[0];
    expect(convFill).toBeDefined();
    expect(maxChannelDelta(convFill!, [25, 0, 90, 0])).toBeLessThanOrEqual(SPOT_ALT_TOLERANCE_PCT);
    expect(getPageExtGStates(convDoc).some((gs) => gs.get(PDFName.of('op')) === PDFBool.True)).toBe(true);
  });

  it('DeviceN 특별색+오버프린트 EPS는 preserve 시 DeviceN(DeviceCMYK 대체)+/op를 유지하고 convert-to-process 시 CMYK로 변환된다', async () => {
    const inputPath = join(FIXTURES_DIR, 'devicen-overprint.eps');
    const preserveOut = join(testOutDir, 'devn-preserve.pdf');
    const convertOut = join(testOutDir, 'devn-convert.pdf');

    await convertImageToPdf(inputPath, preserveOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx1a',
      },
    });
    await convertImageToPdf(inputPath, convertOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        spotColorPolicy: 'convert-to-process',
        profile: 'pdfx1a',
      },
    });

    const presDoc = await PDFDocument.load(await readFile(preserveOut), { updateMetadata: false });
    const presContent = readPageContentBytes(presDoc);
    assertNoForbiddenColorSpaces(presDoc, presContent);
    const presSpaces = getPageColorSpaceArrays(presDoc);
    expect(presSpaces.some((arr) =>
      arr.get(0)?.toString() === '/DeviceN'
      && arr.get(2)?.toString() === '/DeviceCMYK')).toBe(true);
    expect(getPageExtGStates(presDoc).some((gs) => gs.get(PDFName.of('op')) === PDFBool.True)).toBe(true);

    const convDoc = await PDFDocument.load(await readFile(convertOut), { updateMetadata: false });
    const convContent = readPageContentBytes(convDoc);
    assertNoForbiddenColorSpaces(convDoc, convContent);
    expect(collectNameStrings(convDoc).has('/DeviceN')).toBe(false);
    const convFill = extractFillCmykOps(convContent)[0];
    expect(convFill).toBeDefined();
    expect(maxChannelDelta(convFill!, [15, 64, 50, 10])).toBeLessThanOrEqual(SPOT_ALT_TOLERANCE_PCT);
  });

  it('명시적 /OP /op /OPM=1 오버프린트 PDF는 preserve 시 Separation과 오버프린트 속성을 모두 유지한다', async () => {
    const preserveOut = join(testOutDir, 'spot-op-pdf-preserve.pdf');
    await convertImageToPdf(spotOverprintPdfPath, preserveOut, 300, {
      pdfx4: {
        outputIntentProfileId: ISO_INTENT_ID,
        outputIntentIccProfile: ISO_ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx1a',
      },
    });

    const doc = await PDFDocument.load(await readFile(preserveOut), { updateMetadata: false });
    assertNoForbiddenColorSpaces(doc, readPageContentBytes(doc));
    expect(collectNameStrings(doc).has('/Separation')).toBe(true);
    expect(getPageExtGStates(doc).some((gs) => {
      const opm = gs.get(PDFName.of('OPM'));
      return gs.get(PDFName.of('OP')) === PDFBool.True
        && gs.get(PDFName.of('op')) === PDFBool.True
        && opm instanceof PDFNumber
        && opm.asNumber() === 1;
    })).toBe(true);
  });
});

describe.skipIf(!gsAvailable || gsSupportsPdfxIcc)(
  'image-to-pdf — 구버전 Ghostscript (< 10.02.0) PDF/X ICC fail-fast 가드 (integration)',
  () => {
    it('GS < 10.02.0 환경에서는 무경고 CMYK 색변질 대신 R-ARTWORK-GS-VERSION-UNSUPPORTED를 던진다', async () => {
      resetGsVersionCache();
      const dir = await mkdtemp(join(tmpdir(), 'image-to-pdf-old-gs-'));
      try {
        const inputPath = join(FIXTURES_DIR, 'rgb-vector.eps');
        const outPath = join(dir, 'out.pdf');
        await expect(
          convertImageToPdf(inputPath, outPath, 300, {
            pdfx4: {
              outputIntentProfileId: ISO_INTENT_ID,
              outputIntentIccProfile: ISO_ICC_BYTES,
              profile: 'pdfx1a',
            },
          }),
        ).rejects.toThrow(GS_VERSION_UNSUPPORTED_CODE);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  },
);
