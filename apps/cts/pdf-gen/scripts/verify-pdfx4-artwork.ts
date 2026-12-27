/**
 * B4/B5 — Real-tool verification of PDF/X-4 artwork handling.
 *
 * Runs the production `@publix/imaging` conversion + `@publix/pdf-renderer`
 * artwork lint/embedding/multi-chunk `renderPdf` path against generated
 * EPS/PDF/TIFF/PNG fixtures using locally installed Ghostscript, ImageMagick,
 * and LittleCMS (`transicc`). Writes a Markdown summary into
 * `<getTempDir()>/pdfx4-verify-<uuid>/summary.md` and prints results to stdout.
 *
 * Note on `lab-icc-probe.pdf`: that fixture patches header bytes 16..19 of a
 * real CMYK ICC profile to `'Lab '` solely as a synthetic regression probe to
 * ensure the AD-7 Lab exemption does not misclassify `/ICCBased` Lab profiles
 * with `/N 3` as RGB.
 *
 * Usage:
 *   pnpm vite-node scripts/verify-pdfx4-artwork.ts [optional-artwork-file]
 *
 * @file scripts/verify-pdfx4-artwork.ts
 */

import { execFile, spawn } from 'node:child_process';
import { readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObjectCopier,
  PDFStream,
  cmyk,
} from 'pdf-lib';
import { getTempDir } from '@publix/core';
import {
  IMAGING_MAX_BUFFER_BYTES,
  IMAGING_EXEC_TIMEOUT_MS,
  assertSafeCliPath,
  assertSafeGsOutputPath,
  assertSafeGsPermitPath,
  buildGhostscriptPdfx4Args,
  buildGhostscriptProbeArgs,
  getIccProfileId,
  normalizeMagickPath,
  type Pdfx4ArtworkOptions,
} from '@publix/imaging';
import {
  ArtworkRgbError,
  MM_TO_PT,
  collectPdfPages,
  createPdfLibDocumentReader,
  findRgbInArtworkFile,
  getRuleEntries,
  getRuleName,
  imageToPdfSnippet,
  inspectArtworkFileRgb,
  loadPdfx4OutputIntent,
  readContentOperations,
  renderPdf,
  validatePdfx4,
  type ArtworkRgbFinding,
  type ContentOperand,
  type Pdfx4OutputIntent,
  type RealImageInfo,
  type RuleNode,
} from '@publix/pdf-renderer';
import type { FrameData, ImageData, PrintPostData } from 'layout-element/engine';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_ICC_DIR = resolve(__dirname, '../icc');
const ICC_DIR = process.env.PDFX4_ICC_DIR ?? APP_ICC_DIR;
const EXEC_TIMEOUT_MS = IMAGING_EXEC_TIMEOUT_MS;
const EXEC_MAX_BUFFER_BYTES = IMAGING_MAX_BUFFER_BYTES;
const TRANSICC_MAX_BUFFER_BYTES = 1024 * 1024;
const CMYK_MAX_CHANNEL = 255;
const PIXEL_TOLERANCE_SPOT = 2;
const B5_MAX_CHANNEL_DELTA = 1;
const PIXEL_TOLERANCE_TIFF_CMM = 2;
const OVERPRINT_INK_MIN = 240;
const KNOCKOUT_INK_MAX = 15;
const AA_BORDER_MARGIN_PX = 2;
const DEFAULT_FIXTURE_DPI = 300;
const VERIFY_RENDER_DPI = 72;
const FIXTURE_PAGE_MM = 50.8;
const TRANSPARENCY_PAGE_PT = 144;
const TRANSPARENCY_PAGE_MM = TRANSPARENCY_PAGE_PT / MM_TO_PT;
const LAB_WHITE_POINT_X = 0.9505;
const LAB_WHITE_POINT_Y = 1;
const LAB_WHITE_POINT_Z = 1.089;
const LAB_RANGE_MIN = -128;
const LAB_RANGE_MAX = 127;
const LAB_WHITE_POINT = [LAB_WHITE_POINT_X, LAB_WHITE_POINT_Y, LAB_WHITE_POINT_Z] as const;
const LAB_AB_RANGE = [LAB_RANGE_MIN, LAB_RANGE_MAX, LAB_RANGE_MIN, LAB_RANGE_MAX] as const;
const BACKDROP_CMYK: readonly [number, number, number, number] = [0.6, 0.2, 0.1, 0.1];
const PERCENT_CHANNEL_SCALE = 100;

type CheckResult = { name: string; pass: boolean; detail: string };

type PdfObjectSummary = {
  hasSeparation: boolean;
  hasDeviceN: boolean;
  hasIccBased: boolean;
  hasDeviceCmyk: boolean;
  hasSMask: boolean;
  hasType3Font: boolean;
  imageColorSpaces: string[];
};

/**
 * Extracts a human-readable message from an unknown exec failure without type casts.
 *
 * @param error - Unknown caught error value.
 * @returns Preferred `stderr`, `message`, or stringified value.
 * @throws This function does not throw.
 */
const extractExecErrorMessage = (error: unknown): string => {
  if (typeof error === 'object' && error !== null) {
    if ('stderr' in error && typeof error.stderr === 'string' && error.stderr.length > 0) {
      return error.stderr;
    }
    if ('message' in error && typeof error.message === 'string' && error.message.length > 0) {
      return error.message;
    }
  }
  return String(error);
};

/**
 * Returns required fixture bytes or throws explicitly if the fixture is missing.
 *
 * @param fixtures - Map of fixture filename to PDF bytes.
 * @param name - Required fixture filename.
 * @returns Fixture bytes.
 * @throws {Error} When the fixture key is absent.
 */
const getRequiredFixture = (fixtures: Readonly<Record<string, Uint8Array>>, name: string): Uint8Array => {
  const bytes = fixtures[name];
  if (bytes === undefined) {
    throw new Error(`Missing required PDF fixture: ${name}`);
  }
  return bytes;
};

/**
 * Runs an external command and returns stdout/stderr.
 *
 * @param command - Executable name.
 * @param args - Argument array.
 * @returns Standard output and error streams.
 * @throws {Error} When the command exits non-zero.
 */
const runTool = async (command: string, args: string[]): Promise<{ stdout: string; stderr: string }> => {
  try {
    const result = await execFileAsync(command, args, {
      maxBuffer: EXEC_MAX_BUFFER_BYTES,
      timeout: EXEC_TIMEOUT_MS,
    });
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    throw new Error(`${command} ${args.join(' ')} failed: ${extractExecErrorMessage(error)}`, { cause: error });
  }
};

/**
 * Escapes pipe and newline characters so Markdown table cells stay on one row.
 *
 * @param value - Raw cell string.
 * @returns Escaped single-line Markdown table cell content.
 * @throws This function does not throw.
 */
const escapeMdCell = (value: string): string =>
  value.replaceAll('\r\n', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ').replaceAll('|', '\\|');

/**
 * Reads decoded raw content bytes from page 0 and any recursively embedded Form
 * XObjects via {@link createPdfLibDocumentReader} and {@link collectPdfPages}
 * without Latin1 round-trips.
 *
 * @param pdfBytes - PDF bytes loaded with pdf-lib.
 * @returns Concatenated decoded content stream bytes for page 0 and its Form XObjects.
 * @throws {Error} When PDF loading, page tree traversal, or stream decoding fails.
 */
const readFirstPageContent = async (pdfBytes: Uint8Array): Promise<Buffer> => {
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const { catalog, reader } = createPdfLibDocumentReader(doc);
  const pages = await collectPdfPages(reader, catalog);
  const firstPage = pages[0];
  if (firstPage === undefined) {
    throw new Error('PDF has no pages');
  }
  const parts: Buffer[] = [];
  const visitedForms = new Set<string>();

  const collectStream = async (node: RuleNode): Promise<void> => {
    const resolved = await reader.resolve(node);
    if (resolved.kind !== 'stream') return;
    const decoded = await reader.decodeStream(resolved);
    if (parts.length > 0) parts.push(Buffer.from('\n', 'ascii'));
    parts.push(Buffer.from(decoded));
  };

  const collectResources = async (rawResources: RuleNode | undefined): Promise<void> => {
    if (rawResources === undefined) return;
    const resources = await reader.resolve(rawResources);
    const resEntries = getRuleEntries(resources);
    if (resEntries === undefined) return;
    const xObjectsRaw = resEntries.get('XObject');
    if (xObjectsRaw === undefined) return;
    const xObjects = await reader.resolve(xObjectsRaw);
    const xObjEntries = getRuleEntries(xObjects);
    if (xObjEntries === undefined) return;
    for (const refNode of xObjEntries.values()) {
      const refKey = refNode.kind === 'ref' ? refNode.id : undefined;
      if (refKey !== undefined) {
        if (visitedForms.has(refKey)) continue;
        visitedForms.add(refKey);
      }
      const xObj = await reader.resolve(refNode);
      if (xObj.kind !== 'stream') continue;
      if (getRuleName(xObj.entries.get('Subtype')) !== 'Form') continue;
      await collectStream(xObj);
      await collectResources(xObj.entries.get('Resources'));
    }
  };

  const pageEntries = getRuleEntries(firstPage.page);
  const contentsRaw = pageEntries?.get('Contents');
  if (contentsRaw !== undefined) {
    const contents = await reader.resolve(contentsRaw);
    if (contents.kind === 'stream') await collectStream(contents);
    else if (contents.kind === 'array') {
      for (const item of contents.items) {
        await collectStream(item);
      }
    }
  }
  await collectResources(firstPage.resources);
  return Buffer.concat(parts);
};

/**
 * Structurally inspects PDF dictionaries/streams via {@link createPdfLibDocumentReader}
 * instead of searching raw Latin1 bytes.
 *
 * @param pdfBytes - PDF bytes to inspect.
 * @returns Summary of detected colour spaces, soft masks, and Type3 fonts.
 * @throws {Error} When the PDF cannot be loaded.
 */
const inspectPdfObjects = async (pdfBytes: Uint8Array): Promise<PdfObjectSummary> => {
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const { catalog, reader } = createPdfLibDocumentReader(doc);
  const summary: PdfObjectSummary = {
    hasSeparation: false,
    hasDeviceN: false,
    hasIccBased: false,
    hasDeviceCmyk: false,
    hasSMask: false,
    hasType3Font: false,
    imageColorSpaces: [],
  };

  const seenColorSpaces = new Set<string>();
  const inspectColorSpace = async (raw: RuleNode | undefined): Promise<void> => {
    if (raw === undefined) return;
    if (raw.kind === 'ref') {
      if (seenColorSpaces.has(raw.id)) return;
      seenColorSpaces.add(raw.id);
    }
    const cs = await reader.resolve(raw);
    if (cs.kind === 'name' && cs.value === 'DeviceCMYK') {
      summary.hasDeviceCmyk = true;
      return;
    }
    if (cs.kind === 'array' && cs.items.length > 0) {
      const first = getRuleName(cs.items[0]);
      if (first === 'Separation') {
        summary.hasSeparation = true;
        if (cs.items[2] !== undefined) await inspectColorSpace(cs.items[2]);
      } else if (first === 'DeviceN') {
        summary.hasDeviceN = true;
        if (cs.items[2] !== undefined) await inspectColorSpace(cs.items[2]);
      } else if (first === 'ICCBased') {
        summary.hasIccBased = true;
      }
    }
  };

  const visited = new Set<string>();
  const inspectResources = async (rawResources: RuleNode | undefined): Promise<void> => {
    if (rawResources === undefined) return;
    const resources = await reader.resolve(rawResources);
    const resEntries = getRuleEntries(resources);
    if (resEntries === undefined) return;

    const csDictRaw = resEntries.get('ColorSpace');
    if (csDictRaw !== undefined) {
      const csEntries = getRuleEntries(await reader.resolve(csDictRaw));
      if (csEntries !== undefined) {
        for (const csVal of csEntries.values()) {
          await inspectColorSpace(csVal);
        }
      }
    }

    const fontDictRaw = resEntries.get('Font');
    if (fontDictRaw !== undefined) {
      const fontEntries = getRuleEntries(await reader.resolve(fontDictRaw));
      if (fontEntries !== undefined) {
        for (const fontVal of fontEntries.values()) {
          const font = await reader.resolve(fontVal);
          const fEntries = getRuleEntries(font);
          if (fEntries !== undefined && getRuleName(fEntries.get('Subtype')) === 'Type3') {
            summary.hasType3Font = true;
          }
        }
      }
    }

    const extGStateRaw = resEntries.get('ExtGState');
    if (extGStateRaw !== undefined) {
      const gsEntries = getRuleEntries(await reader.resolve(extGStateRaw));
      if (gsEntries !== undefined) {
        for (const gsVal of gsEntries.values()) {
          const gs = await reader.resolve(gsVal);
          const gEntries = getRuleEntries(gs);
          const smaskRaw = gEntries?.get('SMask');
          if (smaskRaw !== undefined) {
            const smaskResolved = await reader.resolve(smaskRaw);
            if (getRuleName(smaskResolved) !== 'None') {
              summary.hasSMask = true;
            }
          }
        }
      }
    }

    const xObjectsRaw = resEntries.get('XObject');
    if (xObjectsRaw !== undefined) {
      const xObjEntries = getRuleEntries(await reader.resolve(xObjectsRaw));
      if (xObjEntries !== undefined) {
        for (const refNode of xObjEntries.values()) {
          const refKey = refNode.kind === 'ref' ? refNode.id : undefined;
          if (refKey !== undefined) {
            if (visited.has(refKey)) continue;
            visited.add(refKey);
          }
          const xObj = await reader.resolve(refNode);
          if (xObj.kind !== 'stream') continue;
          const subtype = getRuleName(xObj.entries.get('Subtype'));
          if (subtype === 'Image') {
            const csRaw = xObj.entries.get('ColorSpace');
            await inspectColorSpace(csRaw);
            if (csRaw !== undefined) {
              const cs = await reader.resolve(csRaw);
              if (cs.kind === 'name') summary.imageColorSpaces.push(cs.value);
              else if (cs.kind === 'array' && cs.items.length > 0) {
                const firstName = getRuleName(cs.items[0]);
                if (firstName !== undefined) summary.imageColorSpaces.push(firstName);
              }
            }
            if (xObj.entries.has('SMask')) {
              summary.hasSMask = true;
            }
          } else if (subtype === 'Form') {
            await inspectResources(xObj.entries.get('Resources'));
          }
        }
      }
    }
  };

  for (const page of await collectPdfPages(reader, catalog)) {
    await inspectResources(page.resources);
  }
  return summary;
};

/**
 * Creates an EPS fixture text with the given body.
 *
 * @param body - PostScript drawing body.
 * @returns EPS source string.
 * @throws This function does not throw.
 */
const makeEps = (body: string): string => `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 144 144
%%HiResBoundingBox: 0 0 144 144
${body}
showpage
%%EOF
`;

const cmykEps = makeEps(`
0 0 0 1 setcmykcolor 10 10 120 120 rectfill
/Helvetica findfont 14 scalefont setfont
0 0 0 1 setcmykcolor 10 130 moveto (Helvetica CMYK) show
`);

const rgbRectEps = makeEps(`
1 0 0 setrgbcolor 10 10 100 100 rectfill
`);

const rgbImageEps = makeEps(`
2 2 8 [2 0 0 -2 10 120] {<FF000000FF000000FFFFFF00>} false 3 colorimage
`);

const rgbSpotEps = makeEps(`
[/Separation /SpotRGB /DeviceRGB { dup dup }] setcolorspace
0.5 setcolor 10 10 100 100 rectfill
`);

const cmykSpotEps = makeEps(`
[/Separation /SpotCMYK /DeviceCMYK { dup dup dup }] setcolorspace
0.5 setcolor 10 10 100 100 rectfill
`);

const type3Eps = makeEps(`
/T3 12 dict dup begin
  /FontType 3 def
  /FontMatrix [0.001 0 0 0.001 0 0] def
  /FontBBox [0 0 600 700] def
  /Encoding 256 array def
  0 1 255 { Encoding exch /.notdef put } for
  Encoding 65 /A put
  /CharProcs 2 dict dup begin
    /.notdef {} def
    /A { 500 0 setcharwidth 0 0 moveto 100 0 lineto 100 700 lineto closepath fill } def
  end def
  /BuildGlyph { exch /CharProcs get exch 2 copy known not { pop /.notdef } if get exec } def
  /BuildChar { pop 500 0 setcharwidth } def
end definefont
/T3 findfont 18 scalefont setfont
0 0 0 1 setcmykcolor 20 80 moveto (A) show
`);

const LAB_SPOT_C0: readonly [number, number, number] = [100, 0, 0];
const LAB_SPOT_C1: readonly [number, number, number] = [50, 10, -20];
const LAB_SPOT_TINT = 0.5;
const LAB_SPOT_AT_TINT: readonly [number, number, number] = [
  LAB_SPOT_C0[0] + LAB_SPOT_TINT * (LAB_SPOT_C1[0] - LAB_SPOT_C0[0]),
  LAB_SPOT_C0[1] + LAB_SPOT_TINT * (LAB_SPOT_C1[1] - LAB_SPOT_C0[1]),
  LAB_SPOT_C0[2] + LAB_SPOT_TINT * (LAB_SPOT_C1[2] - LAB_SPOT_C0[2]),
];

const separationFunction = (
  outputs: 'cmyk' | 'rgb' | 'lab',
  c1Override?: readonly [number, number, number, number],
): Record<string, unknown> => {
  if (outputs === 'lab') {
    return {
      FunctionType: 2,
      Domain: [0, 1],
      Range: [0, 100, LAB_RANGE_MIN, LAB_RANGE_MAX, LAB_RANGE_MIN, LAB_RANGE_MAX],
      C0: [...LAB_SPOT_C0],
      C1: [...LAB_SPOT_C1],
      N: 1,
    };
  }
  return {
    FunctionType: 2,
    Domain: [0, 1],
    C0: outputs === 'cmyk' ? [0, 0, 0, 0] : [0, 0, 0],
    C1: outputs === 'cmyk' ? [...(c1Override ?? [0, 0, 0, 1])] : [1, 0, 0],
    N: 1,
  };
};

/**
 * Builds a single-page PDF fixture with custom resources and content.
 *
 * @param colorSpaces - ColorSpace resource builder callback.
 * @param content - Content stream text (Latin1).
 * @returns PDF bytes (classic xref).
 * @throws {Error} When `pdf-lib` serialization fails.
 */
const makePdfFixture = async (
  colorSpaces: (doc: PDFDocument) => Record<string, unknown>,
  content: string,
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const csDict = doc.context.obj(colorSpaces(doc));
  const resources = PDFDict.withContext(doc.context);
  resources.set(PDFName.of('ColorSpace'), csDict);
  page.node.set(PDFName.of('Resources'), resources);
  const stream = doc.context.stream(Buffer.from(content, 'latin1'));
  page.node.set(PDFName.of('Contents'), doc.context.register(stream));
  return doc.save({ useObjectStreams: false });
};

const makeCmykSpotPdf = async (
  name = 'SpotCMYK',
  c1: readonly [number, number, number, number] = [0, 0, 0, 1],
): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [
        PDFName.of('Separation'),
        PDFName.of(name),
        PDFName.of('DeviceCMYK'),
        doc.context.obj(separationFunction('cmyk', c1)),
      ],
    }),
    '/CS1 cs 0.5 scn 20 20 100 100 re f',
  );

const makeDeviceNPdf = async (): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [
        PDFName.of('DeviceN'),
        [PDFName.of('CyanSpot'), PDFName.of('YellowSpot')],
        PDFName.of('DeviceCMYK'),
        doc.context.register(
          doc.context.stream(Buffer.from('{ 0 exch 0 }', 'latin1'), {
            FunctionType: 4,
            Domain: [0, 1, 0, 1],
            Range: [0, 1, 0, 1, 0, 1, 0, 1],
          }),
        ),
        doc.context.obj({
          Colorants: {
            CyanSpot: [
              PDFName.of('Separation'),
              PDFName.of('CyanSpot'),
              PDFName.of('DeviceCMYK'),
              doc.context.obj(separationFunction('cmyk', [1, 0, 0, 0])),
            ],
            YellowSpot: [
              PDFName.of('Separation'),
              PDFName.of('YellowSpot'),
              PDFName.of('DeviceCMYK'),
              doc.context.obj(separationFunction('cmyk', [0, 0, 1, 0])),
            ],
          },
        }),
      ],
    }),
    '/CS1 cs 0.6 0.4 scn 20 20 100 100 re f',
  );

const makeRgbSpotPdf = async (): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [
        PDFName.of('Separation'),
        PDFName.of('SpotRGB'),
        PDFName.of('DeviceRGB'),
        doc.context.obj(separationFunction('rgb')),
      ],
    }),
    '/CS1 cs 0.5 scn 20 20 100 100 re f',
  );

const makeLabSpotPdf = async (): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [
        PDFName.of('Separation'),
        PDFName.of('SpotLab'),
        [
          PDFName.of('Lab'),
          doc.context.obj({ WhitePoint: [...LAB_WHITE_POINT], Range: [...LAB_AB_RANGE] }),
        ],
        doc.context.obj(separationFunction('lab')),
      ],
    }),
    `/CS1 cs ${LAB_SPOT_TINT} scn 20 20 100 100 re f`,
  );

const makeLabShapePdf = async (): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CSLab: [
        PDFName.of('Lab'),
        doc.context.obj({ WhitePoint: [...LAB_WHITE_POINT], Range: [...LAB_AB_RANGE] }),
      ],
    }),
    '0.1 0.2 0.3 0.4 k 10 10 40 40 re f /CSLab cs 50 10 -20 scn 70 70 100 100 re f',
  );

const operandNumber = (operand: ContentOperand | undefined): number | undefined =>
  operand?.kind === 'number' ? operand.value : undefined;

/**
 * Extracts all `c m y k k` and `gray g` fill colour tuples (mapped to CMYK
 * equivalent) from a decoded content stream using the shared `@publix/pdf-renderer`
 * content operator reader.
 *
 * Only handles `g`/`k` fill operators produced by the controlled verification
 * fixtures; it does not track graphics-state `cs`/`scn`/`SCN` colour spaces.
 *
 * @param content - Decoded PDF content stream bytes.
 * @returns Array of `[c, m, y, k]` tuples in `0..1`.
 * @throws {Error} When content tokenization fails.
 */
const parseCmykFillOps = (content: Uint8Array): Array<[number, number, number, number]> => {
  const ops = readContentOperations(content);
  const out: Array<[number, number, number, number]> = [];
  for (const op of ops) {
    if (op.kind !== 'operator') continue;
    if (op.name === 'g' && op.operands.length >= 1) {
      const gray = operandNumber(op.operands[op.operands.length - 1]);
      if (gray !== undefined) {
        out.push([0, 0, 0, Number((1 - gray).toFixed(4))]);
      }
    } else if (op.name === 'k' && op.operands.length >= 4) {
      const len = op.operands.length;
      const c = operandNumber(op.operands[len - 4]);
      const m = operandNumber(op.operands[len - 3]);
      const y = operandNumber(op.operands[len - 2]);
      const k = operandNumber(op.operands[len - 1]);
      if (c !== undefined && m !== undefined && y !== undefined && k !== undefined) {
        out.push([c, m, y, k]);
      }
    }
  }
  return out;
};

/**
 * Checks whether a decoded content stream contains RGB fill/stroke operators
 * (`rg` or `RG`) using the shared `@publix/pdf-renderer` content operator reader.
 *
 * @param content - Decoded PDF content stream bytes.
 * @returns True when an `rg` or `RG` operator is present.
 * @throws {Error} When content tokenization fails.
 */
const hasRgbFillOrStrokeOp = (content: Uint8Array): boolean => {
  const ops = readContentOperations(content);
  return ops.some((op) => op.kind === 'operator' && (op.name === 'rg' || op.name === 'RG'));
};

/**
 * Runs LittleCMS `transicc` with Black Point Compensation.
 *
 * @param inputSpec - Source profile path or built-in name (e.g. `'*Lab'`).
 * @param outputIccPath - Destination ICC profile path.
 * @param values - Input channel values in `transicc` units (Lab or CMYK 0..100).
 * @param intent - ICC rendering intent (`0` perceptual, `1` relative colorimetric).
 * @returns Destination CMYK channels normalized to `0..1`.
 * @throws {Error} When `transicc` exits non-zero, times out, or returns unexpected output.
 */
const runTransiccToCmyk = async (
  inputSpec: string,
  outputIccPath: string,
  values: readonly number[],
  intent: '0' | '1' = '1',
): Promise<[number, number, number, number]> => {
  const child = spawn(
    'transicc',
    ['-i', inputSpec, '-o', outputIccPath, '-t', intent, '-b', '-c', '0'],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let timedOut = false;
  let overflowed = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, EXEC_TIMEOUT_MS);

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  const collect = (chunk: Buffer | string, target: 'stdout' | 'stderr'): void => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    const len = Buffer.byteLength(buf);
    if (target === 'stdout') {
      if (stdoutBytes + len > TRANSICC_MAX_BUFFER_BYTES) {
        overflowed = true;
        child.kill('SIGKILL');
        return;
      }
      stdoutBytes += len;
      stdoutChunks.push(buf);
    } else if (stderrBytes + len <= TRANSICC_MAX_BUFFER_BYTES) {
      stderrBytes += len;
      stderrChunks.push(buf);
    }
  };

  child.stdout.on('data', (chunk: Buffer) => collect(chunk, 'stdout'));
  child.stderr.on('data', (chunk: Buffer) => collect(chunk, 'stderr'));
  child.stdin.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') return;
    collect(`\nstdin error: ${error.message}`, 'stderr');
  });
  child.stdin.end(`${values.join(' ')}\n`);

  let exitCode: number | null;
  try {
    exitCode = await new Promise<number | null>((res, rej) => {
      child.once('error', rej);
      child.once('close', res);
    });
  } finally {
    clearTimeout(timer);
  }

  const stdout = Buffer.concat(stdoutChunks).toString('utf8');
  const stderr = Buffer.concat(stderrChunks).toString('utf8');
  if (timedOut) {
    throw new Error(`transicc timed out after ${EXEC_TIMEOUT_MS}ms: ${stderr.trim()}`);
  }
  if (overflowed) {
    throw new Error(`transicc stdout exceeded max buffer (${TRANSICC_MAX_BUFFER_BYTES} bytes)`);
  }
  if (exitCode !== 0) {
    throw new Error(`transicc failed (exit ${String(exitCode)}): ${stderr.trim()}`);
  }
  const nonEmptyLines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const lastLine = nonEmptyLines[nonEmptyLines.length - 1] ?? '';
  const nums = [...lastLine.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)].map((m) => Number(m[0]));
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`unexpected transicc output: "${stdout}"`);
  }
  return [
    (nums[0] ?? 0) / PERCENT_CHANNEL_SCALE,
    (nums[1] ?? 0) / PERCENT_CHANNEL_SCALE,
    (nums[2] ?? 0) / PERCENT_CHANNEL_SCALE,
    (nums[3] ?? 0) / PERCENT_CHANNEL_SCALE,
  ];
};

const maxCmykDelta255 = (
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): number =>
  Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0)) * CMYK_MAX_CHANNEL));

const PDFFONTS_ROW_TAIL_RE = /\s+(yes|no)\s+(yes|no)\s+(yes|no)\s+\d+\s+\d+\s*$/;

/**
 * Parses `pdffonts` stdout from the right using the fixed trailing columns
 * (`emb sub uni object ID`) so font names with arbitrary spaces or lengths
 * cannot shift character-offset slicing.
 *
 * @param stdout - Raw stdout from `pdffonts`.
 * @returns Whether every reported font row has `emb === 'yes'` and the font count.
 * @throws This function does not throw.
 */
const areAllPdffontsEmbedded = (stdout: string): { embedded: boolean; count: number } => {
  const lines = stdout.trim().split(/\r?\n/);
  const rows = lines.slice(2).filter((line) => line.trim().length > 0);
  if (rows.length === 0) return { embedded: false, count: 0 };
  const allYes = rows.every((line) => {
    const match = PDFFONTS_ROW_TAIL_RE.exec(line);
    return match?.[1] === 'yes';
  });
  return { embedded: allYes, count: rows.length };
};

const makeCalRgbPdf = async (): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [
        PDFName.of('CalRGB'),
        doc.context.obj({
          WhitePoint: [...LAB_WHITE_POINT],
          Matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        }),
      ],
    }),
    '/CS1 cs 0 1 0 scn 10 10 100 100 re f',
  );

/**
 * Builds a single-page PDF containing a transparency `/Group` with indirect `/CS`
 * and an `/SMask` luminosity mask over a semi-transparent Multiply rectangle.
 * Intentionally leaves the background transparent where un-painted so the parent
 * page's non-white CMYK backdrop shows through and differentiates `/I` × `/K`.
 *
 * @param isolated - Transparency group `/I` flag.
 * @param knockout - Transparency group `/K` flag.
 * @returns Classic-xref PDF bytes.
 * @throws {Error} When `pdf-lib` serialization fails.
 */
const makeTransparencyPdf = async (isolated: boolean, knockout: boolean): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([TRANSPARENCY_PAGE_PT, TRANSPARENCY_PAGE_PT]);
  const ctx = doc.context;
  const csRef = ctx.register(PDFName.of('DeviceCMYK'));
  const group = PDFDict.withContext(ctx);
  group.set(PDFName.of('Type'), PDFName.of('Group'));
  group.set(PDFName.of('S'), PDFName.of('Transparency'));
  group.set(PDFName.of('I'), ctx.obj(isolated));
  group.set(PDFName.of('K'), ctx.obj(knockout));
  group.set(PDFName.of('CS'), csRef);
  page.node.set(PDFName.of('Group'), group);

  const maskForm = ctx.stream(Buffer.from('0.5 g 0 0 144 144 re f', 'latin1'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [0, 0, TRANSPARENCY_PAGE_PT, TRANSPARENCY_PAGE_PT],
    Group: { Type: 'Group', S: 'Transparency', CS: 'DeviceGray' },
    Resources: {},
  });
  const maskFormRef = ctx.register(maskForm);
  const smask = PDFDict.withContext(ctx);
  smask.set(PDFName.of('S'), PDFName.of('Luminosity'));
  smask.set(PDFName.of('G'), maskFormRef);
  const gs1 = ctx.obj({ Type: 'ExtGState', ca: 0.5, CA: 0.5, BM: 'Multiply' });
  const gs2 = ctx.obj({ Type: 'ExtGState', ca: 0.4, CA: 0.4 });
  const gsMask = PDFDict.withContext(ctx);
  gsMask.set(PDFName.of('Type'), PDFName.of('ExtGState'));
  gsMask.set(PDFName.of('SMask'), smask);
  const extGState = PDFDict.withContext(ctx);
  extGState.set(PDFName.of('GS1'), ctx.register(gs1));
  extGState.set(PDFName.of('GS2'), ctx.register(gs2));
  extGState.set(PDFName.of('GSMask'), ctx.register(gsMask));
  const resources = PDFDict.withContext(ctx);
  resources.set(PDFName.of('ExtGState'), extGState);
  page.node.set(PDFName.of('Resources'), resources);
  const content = [
    'q',
    '/GS1 gs 0 0.6 0.6 0 k 20 20 80 80 re f',
    '/GS2 gs 0.6 0 0.6 0 k 50 40 70 70 re f',
    '/GSMask gs 0 0.6 0 0.6 k 80 20 50 50 re f',
    'Q',
  ].join('\n');
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(Buffer.from(content, 'latin1'))));
  return doc.save({ useObjectStreams: false });
};

/**
 * Builds a reference 2-page PDF where page 1 (0-based) paints the exact same
 * non-white CMYK backdrop and directly embeds the transparency Form XObject
 * with its `/Group` copied cleanly.
 *
 * @param transparencyBytes - Source transparency PDF bytes from {@link makeTransparencyPdf}.
 * @returns Classic-xref 2-page reference PDF bytes.
 * @throws {Error} When embedding or serialization fails.
 */
const makeTransparencyReferencePdf = async (transparencyBytes: Uint8Array): Promise<Uint8Array> => {
  const srcDoc = await PDFDocument.load(transparencyBytes, { updateMetadata: false });
  const srcPage = srcDoc.getPage(0);
  const refDoc = await PDFDocument.create();
  refDoc.addPage([TRANSPARENCY_PAGE_PT, TRANSPARENCY_PAGE_PT]);
  const page = refDoc.addPage([TRANSPARENCY_PAGE_PT, TRANSPARENCY_PAGE_PT]);
  page.drawRectangle({
    x: 0,
    y: 0,
    width: TRANSPARENCY_PAGE_PT,
    height: TRANSPARENCY_PAGE_PT,
    color: cmyk(BACKDROP_CMYK[0], BACKDROP_CMYK[1], BACKDROP_CMYK[2], BACKDROP_CMYK[3]),
  });
  const embedded = (await refDoc.embedPages([srcPage]))[0];
  if (embedded === undefined) throw new Error('Failed to embed transparency reference page');
  await embedded.embed();
  const groupRef = srcPage.node.get(PDFName.of('Group'));
  if (groupRef !== undefined) {
    const form = refDoc.context.lookup(embedded.ref);
    if (form instanceof PDFStream) {
      form.dict.set(PDFName.of('Group'), PDFObjectCopier.for(srcDoc.context, refDoc.context).copy(groupRef));
    }
  }
  page.drawPage(embedded, {
    x: 0,
    y: 0,
    width: TRANSPARENCY_PAGE_PT,
    height: TRANSPARENCY_PAGE_PT,
  });
  return refDoc.save({ useObjectStreams: false });
};

const makeLabIccProbePdf = async (bytes: Uint8Array): Promise<Uint8Array> =>
  makePdfFixture(
    (doc) => ({
      CS1: [PDFName.of('ICCBased'), doc.context.register(doc.context.flateStream(bytes, { N: 3 }))],
    }),
    '/CS1 cs 50 0 0 scn 20 20 100 100 re f',
  );

const makeBackdropPostData = (): PrintPostData<FrameData> => ({
  rect: { x: 0, y: 0, width: TRANSPARENCY_PAGE_MM, height: TRANSPARENCY_PAGE_MM },
  backgroundColor: {
    c: Math.round(BACKDROP_CMYK[0] * CMYK_MAX_CHANNEL),
    m: Math.round(BACKDROP_CMYK[1] * CMYK_MAX_CHANNEL),
    y: Math.round(BACKDROP_CMYK[2] * CMYK_MAX_CHANNEL),
    k: Math.round(BACKDROP_CMYK[3] * CMYK_MAX_CHANNEL),
  },
  data: {
    type: 'frame',
    id: 'backdrop',
    position: 'absolute',
    left: 0,
    top: 0,
    width: TRANSPARENCY_PAGE_MM,
    height: TRANSPARENCY_PAGE_MM,
  },
});

const makeImagePostData = (imageId: string): PrintPostData<ImageData> => ({
  rect: { x: 0, y: 0, width: TRANSPARENCY_PAGE_MM, height: TRANSPARENCY_PAGE_MM },
  data: {
    type: 'image',
    id: imageId,
    dpi: DEFAULT_FIXTURE_DPI,
    url: '',
    x: 0,
    y: 0,
    width: TRANSPARENCY_PAGE_MM,
    height: TRANSPARENCY_PAGE_MM,
  },
});

/**
 * Checks whether the given error message contains an expected code.
 *
 * @param error - Caught error.
 * @param code - Expected rule code.
 * @returns True when the message contains the code.
 * @throws This function does not throw.
 */
const errorHas = (error: unknown, code: string): boolean => {
  if (!(error instanceof Error)) return false;
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Z0-9-])${escaped}(?![A-Z0-9-])`).test(error.message);
};

/**
 * Runs the fixture suite.
 *
 * @returns Process exit code.
 * @throws This function does not throw.
 */
const main = async (): Promise<number> => {
  const results: CheckResult[] = [];
  const add = (name: string, pass: boolean, detail: string): void => {
    results.push({ name, pass, detail });
    process.stdout.write(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}\n`);
  };

  const [gsVersion, magickVersion] = await Promise.all([
    runTool('gs', ['--version']).then((r) => r.stdout.trim()),
    runTool('magick', ['-version']).then((r) => r.stdout.split('\n')[0]?.trim() ?? ''),
  ]);
  process.stdout.write(`Ghostscript: ${gsVersion}\nImageMagick: ${magickVersion}\n`);

  const intentJc = await loadPdfx4OutputIntent({ presetId: 'japan-color-2001-coated', iccDir: ICC_DIR });
  const intentFogra = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
  const profileIdJc = getIccProfileId(intentJc.iccProfile);
  const profileIdFogra = getIccProfileId(intentFogra.iccProfile);
  const artworkOptions = (
    intent: Pdfx4OutputIntent,
    spotColorPolicy?: 'convert-to-process' | 'preserve',
  ): { pdfx4: Pdfx4ArtworkOptions } => ({
    pdfx4: {
      outputIntentProfileId: getIccProfileId(intent.iccProfile),
      outputIntentIccProfile: intent.iccProfile,
      ...(spotColorPolicy !== undefined && { spotColorPolicy }),
    },
  });

  const workDir = join(await getTempDir(), `pdfx4-verify-${randomUUID()}`);
  let workDirCreated = false;
  await mkdir(workDir, { recursive: true });
  workDirCreated = true;
  const snippetPathsToClean: string[] = [];
  const jcIccPath = join(ICC_DIR, 'JapanColor2001Coated.icc');
  const isoIccPath = join(ICC_DIR, 'ISOcoated_v2_eci.icc');
  const wanIccPath = join(ICC_DIR, 'WAN-IFRAnewspaper26v5.icc');

  try {
    // ---------- EPS fixtures ----------
    const epsFiles: Record<string, string> = {
      'cmyk.eps': cmykEps,
      'cmyk-spot.eps': cmykSpotEps,
      'type3.eps': type3Eps,
      'rgb-rect.eps': rgbRectEps,
      'rgb-image.eps': rgbImageEps,
      'rgb-spot.eps': rgbSpotEps,
    };
    for (const [name, content] of Object.entries(epsFiles)) {
      await writeFile(join(workDir, name), content, 'latin1');
    }

    // ---------- PDF fixtures ----------
    const pdfFixtures: Record<string, Uint8Array> = {
      'cmyk-spot.pdf': await makeCmykSpotPdf('SpotCMYK', [0, 0, 0, 1]),
      'cmyk-spot-dup-a.pdf': await makeCmykSpotPdf('SpotDup', [0, 1, 0, 0]),
      'cmyk-spot-dup-b.pdf': await makeCmykSpotPdf('SpotDup', [0, 0, 1, 0]),
      'devicen.pdf': await makeDeviceNPdf(),
      'rgb-spot.pdf': await makeRgbSpotPdf(),
      'calrgb.pdf': await makeCalRgbPdf(),
      'lab-spot.pdf': await makeLabSpotPdf(),
      'lab-shape.pdf': await makeLabShapePdf(),
    };
    // Build a valid minimal 3-channel Lab ICC profile (3-in/3-out A2B0/B2A0 LUTs)
    // so we verify the AD-7 Lab exemption allows /ICCBased Lab (/N 3) without RGB false positives.
    const labProfileBytes = new Uint8Array(
      (() => {
        const tags: Array<{ sig: string; typeSig: string; length: number }> = [
          { sig: 'desc', typeSig: 'desc', length: 16 },
          { sig: 'cprt', typeSig: 'text', length: 16 },
          { sig: 'wtpt', typeSig: 'XYZ ', length: 20 },
          { sig: 'A2B0', typeSig: 'mft1', length: 48 },
          { sig: 'B2A0', typeSig: 'mft1', length: 48 },
        ];
        const headerAndTable = 128 + 4 + tags.length * 12;
        const total = headerAndTable + tags.reduce((sum, t) => sum + t.length, 0);
        const bytes = Buffer.alloc(total);
        bytes.writeUInt32BE(total, 0);
        bytes[8] = 2;
        bytes[9] = 0x40;
        bytes.write('spacLab XYZ ', 12, 'latin1');
        bytes.write('acsp', 36, 'latin1');
        bytes.writeUInt32BE(tags.length, 128);
        let cursor = headerAndTable;
        tags.forEach((tag, index) => {
          const rec = 132 + index * 12;
          bytes.write(tag.sig, rec, 'latin1');
          bytes.writeUInt32BE(cursor, rec + 4);
          bytes.writeUInt32BE(tag.length, rec + 8);
          bytes.write(tag.typeSig, cursor, 'latin1');
          if (tag.typeSig === 'mft1' && (tag.sig === 'A2B0' || tag.sig === 'B2A0')) {
            bytes[cursor + 8] = 3; // 3-channel Lab / XYZ
            bytes[cursor + 9] = 3;
          }
          cursor += tag.length;
        });
        return bytes;
      })(),
    );
    pdfFixtures['lab-icc-probe.pdf'] = await makeLabIccProbePdf(labProfileBytes);
    for (const [name, content] of Object.entries(pdfFixtures)) {
      await writeFile(join(workDir, name), content);
    }

    // ---------- Raster fixtures ----------
    const cmykNoIccFixture = normalizeMagickPath(join(workDir, 'cmyk-noicc.tif'), { forbidPercent: true });
    const cmykIsoFixture = normalizeMagickPath(join(workDir, 'cmyk-iso.tif'), { forbidPercent: true });
    const cmykWanFixture = normalizeMagickPath(join(workDir, 'cmyk-wan.tif'), { forbidPercent: true });
    const transparentPngFixture = normalizeMagickPath(join(workDir, 'transparent.png'), { forbidPercent: true });
    const safeIsoMagickProfile = normalizeMagickPath(isoIccPath);
    const safeWanMagickProfile = normalizeMagickPath(wanIccPath);
    await runTool('magick', [
      '-size', '16x16', 'xc:cmyk(0%,100%,0%,0%)', '-colorspace', 'CMYK',
      '-compress', 'zip', cmykNoIccFixture,
    ]);
    await runTool('magick', [
      '-size', '16x16', 'xc:cmyk(0%,100%,0%,0%)', '-colorspace', 'CMYK',
      '-profile', safeIsoMagickProfile, '-compress', 'zip', cmykIsoFixture,
    ]);
    await runTool('magick', [
      '-size', '16x16', 'xc:cmyk(0%,80%,0%,0%)', '-colorspace', 'CMYK',
      '-profile', safeWanMagickProfile, '-compress', 'zip', cmykWanFixture,
    ]);
    await runTool('magick', [
      '-size', '16x16', 'xc:none', '-fill', 'rgba(0,200,0,0.5)', '-draw', 'rectangle 0,0 15,15',
      transparentPngFixture,
    ]);

    // ---------- RGB EPS must fail with R-RGB-SOURCE ----------
    for (const name of ['rgb-rect.eps', 'rgb-image.eps', 'rgb-spot.eps']) {
      const filePath = join(workDir, name);
      try {
        const snippetPath = await imageToPdfSnippet(filePath, {
          pageWidthMm: FIXTURE_PAGE_MM,
          pageHeightMm: FIXTURE_PAGE_MM,
          imageX: 0,
          imageY: 0,
          imageWidth: FIXTURE_PAGE_MM,
          imageHeight: FIXTURE_PAGE_MM,
        }, { artwork: artworkOptions(intentJc) });
        snippetPathsToClean.push(snippetPath);
        add(`RGB failure ${name}`, false, 'expected R-RGB-SOURCE failure but conversion succeeded');
      } catch (error) {
        add(
          `RGB failure ${name}`,
          error instanceof ArtworkRgbError,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    // ---------- CMYK + spot EPS/PDF/raster through production imageToPdfSnippet ----------
    const convertWithIntent = async (
      inputPath: string,
      intent: Pdfx4OutputIntent,
      spotColorPolicy?: 'convert-to-process' | 'preserve',
    ): Promise<{ outputPath: string; bytes: Uint8Array }> => {
      const outputPath = await imageToPdfSnippet(
        inputPath,
        {
          pageWidthMm: FIXTURE_PAGE_MM,
          pageHeightMm: FIXTURE_PAGE_MM,
          imageX: 0,
          imageY: 0,
          imageWidth: FIXTURE_PAGE_MM,
          imageHeight: FIXTURE_PAGE_MM,
        },
        {
          skipPathExtraction: true,
          artwork: artworkOptions(intent, spotColorPolicy),
        },
      );
      snippetPathsToClean.push(outputPath);
      const bytes = new Uint8Array(await readFile(outputPath));
      return { outputPath, bytes };
    };

    try {
      const cmykOut = await convertWithIntent(join(workDir, 'cmyk.eps'), intentJc);
      const decodedContent = await readFirstPageContent(cmykOut.bytes);
      const hasRgbOp = hasRgbFillOrStrokeOp(decodedContent);
      const fontCheck = await runTool('pdffonts', [assertSafeCliPath(cmykOut.outputPath, 'pdffonts input path')]);
      const { embedded: allEmbedded, count: fontCount } = areAllPdffontsEmbedded(fontCheck.stdout);
      add(
        'CMYK EPS normalization + Helvetica embedding',
        !hasRgbOp && allEmbedded,
        `hasRgbOp=${hasRgbOp} embedded=${allEmbedded} fonts=${fontCount}`,
      );
    } catch (error) {
      add('CMYK EPS normalization + Helvetica embedding', false, error instanceof Error ? error.message : String(error));
    }

    try {
      const type3Out = await convertWithIntent(join(workDir, 'type3.eps'), intentJc);
      const summary = await inspectPdfObjects(type3Out.bytes);
      add(
        'Type3 EPS passes X-4 normalization lint and preserves Type3 font',
        summary.hasType3Font,
        `hasType3Font=${summary.hasType3Font}`,
      );
    } catch (error) {
      add('Type3 EPS passes X-4 normalization lint and preserves Type3 font', false, error instanceof Error ? error.message : String(error));
    }

    // ---------- RI-H4: spot convert-to-process MUST assert delta <= 2 ----------
    for (const name of ['cmyk-spot.eps', 'cmyk-spot.pdf'] as const) {
      try {
        const out = await convertWithIntent(join(workDir, name), intentJc);
        const summary = await inspectPdfObjects(out.bytes);
        const hasSpot = summary.hasSeparation || summary.hasDeviceN;
        const content = await readFirstPageContent(out.bytes);
        const fills = parseCmykFillOps(content);
        const fillStr = fills.map((f) => `[${f.map((n) => n.toFixed(3)).join(' ')}]`).join(', ') || 'none';
        const expectedRef = name === 'cmyk-spot.pdf' ? '0 0 0 0.500 (K50)' : '0.500 0.500 0.500 0.500';
        const expectedTuple: readonly [number, number, number, number] = name === 'cmyk-spot.pdf'
          ? [0, 0, 0, 0.5]
          : [0.5, 0.5, 0.5, 0.5];
        const delta = fills[0] !== undefined ? maxCmykDelta255(fills[0], expectedTuple) : Number.POSITIVE_INFINITY;
        add(
          `Spot convert-to-process ${name} (delta <= ${PIXEL_TOLERANCE_SPOT}/255)`,
          !hasSpot && fills.length > 0 && delta <= PIXEL_TOLERANCE_SPOT,
          `leftoverSpot=${hasSpot} fills=${fillStr} expected=${expectedRef} maxDelta255=${Number.isFinite(delta) ? delta.toFixed(2) : 'N/A'}`,
        );
      } catch (error) {
        add(`Spot convert-to-process ${name}`, false, error instanceof Error ? error.message : String(error));
      }
    }

    // ---------- RI-H2: spotColorPolicy: 'preserve' real Ghostscript + validatePdfx4 ----------
    for (const [label, fixtureName, expectKind] of [
      ['Spot preserve CMYK Separation (real GS + validatePdfx4)', 'cmyk-spot.pdf', 'sep'],
      ['Spot preserve DeviceN (real GS + validatePdfx4)', 'devicen.pdf', 'devicen'],
    ] as const) {
      try {
        const renderDir = join(workDir, `preserve-${expectKind}`);
        await mkdir(renderDir, { recursive: true });
        const fixturePath = join(workDir, fixtureName);
        const realImages = new Map<string, RealImageInfo>([
          ['spot-img', { absolutePath: fixturePath, skipPathExtraction: true }],
        ]);
        const renderResult = await renderPdf({
          outputDir: renderDir,
          fonts: [],
          realImages,
          chunkPages: 1,
          pdfx: {
            outputIntent: intentJc,
            documentTitle: `preserve-${expectKind}`,
            documentKey: `verify-preserve-${expectKind}`,
            spotColorPolicy: 'preserve',
          },
          pages: (async function* () {
            yield {
              widthMm: TRANSPARENCY_PAGE_MM,
              heightMm: TRANSPARENCY_PAGE_MM,
              bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
              postData: [makeImagePostData('spot-img')],
            };
          })(),
        });
        const bytes = new Uint8Array(await readFile(renderResult.finalPdfPath));
        const summary = await inspectPdfObjects(bytes);
        const report = await validatePdfx4(renderResult.finalPdfPath, { spotColorPolicy: 'preserve' });
        const hasExpected = expectKind === 'sep' ? summary.hasSeparation : summary.hasDeviceN;
        add(
          label,
          report.passed && hasExpected,
          `passed=${report.passed} hasSep=${summary.hasSeparation} hasDeviceN=${summary.hasDeviceN} violations=${report.violations.map((v) => v.ruleId).join(',') || 'none'}`,
        );
      } catch (error) {
        add(label, false, error instanceof Error ? error.message : String(error));
      }
    }

    try {
      const conflictDir = join(workDir, 'preserve-conflict');
      await mkdir(conflictDir, { recursive: true });
      const realImages = new Map<string, RealImageInfo>([
        ['dup-a', { absolutePath: join(workDir, 'cmyk-spot-dup-a.pdf'), skipPathExtraction: true }],
        ['dup-b', { absolutePath: join(workDir, 'cmyk-spot-dup-b.pdf'), skipPathExtraction: true }],
      ]);
      await renderPdf({
        outputDir: conflictDir,
        fonts: [],
        realImages,
        chunkPages: 1,
        pdfx: {
          outputIntent: intentJc,
          documentTitle: 'preserve-conflict',
          documentKey: 'verify-preserve-conflict',
          spotColorPolicy: 'preserve',
        },
        pages: (async function* () {
          yield {
            widthMm: TRANSPARENCY_PAGE_MM,
            heightMm: TRANSPARENCY_PAGE_MM,
            bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
            postData: [makeImagePostData('dup-a')],
          };
          yield {
            widthMm: TRANSPARENCY_PAGE_MM,
            heightMm: TRANSPARENCY_PAGE_MM,
            bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
            postData: [makeImagePostData('dup-b')],
          };
        })(),
      });
      add('Spot preserve rejects mismatched same-name spot (R-CS-SPOT-CONSISTENCY)', false, 'expected R-CS-SPOT-CONSISTENCY rejection');
    } catch (error) {
      add(
        'Spot preserve rejects mismatched same-name spot (R-CS-SPOT-CONSISTENCY)',
        errorHas(error, 'R-CS-SPOT-CONSISTENCY'),
        error instanceof Error ? error.message : String(error),
      );
    }

    // ---------- CalRGB PDF must fail detection (PostScript CalRGB unsupported by gs) ----------
    try {
      await inspectArtworkFileRgb(join(workDir, 'calrgb.pdf'));
      add('RGB failure calrgb.pdf', false, 'expected RGB finding');
    } catch (error) {
      add(
        'RGB failure calrgb.pdf',
        error instanceof ArtworkRgbError,
        error instanceof Error ? error.message : String(error),
      );
    }

    // ---------- RGB spot PDF must fail detection ----------
    try {
      await inspectArtworkFileRgb(join(workDir, 'rgb-spot.pdf'));
      add('RGB spot PDF detection', false, 'expected RGB finding');
    } catch (error) {
      add(
        'RGB spot PDF detection',
        error instanceof ArtworkRgbError,
        error instanceof Error ? error.message : String(error),
      );
    }

    // ---------- Lab spot PDF: not RGB-blocked; compare GS conversion against transicc or R-CS-SPOT ----------
    try {
      const rgbFindings: ArtworkRgbFinding[] = await findRgbInArtworkFile(getRequiredFixture(pdfFixtures, 'lab-spot.pdf'));
      const expectedLabSpotCmyk = await runTransiccToCmyk('*Lab', jcIccPath, LAB_SPOT_AT_TINT, '1');
      const expectedStr = `[${expectedLabSpotCmyk.map((n) => n.toFixed(3)).join(' ')}]`;
      let rejectedSpot = false;
      let labSpotPassed = false;
      let detail = '';
      try {
        const labOut = await convertWithIntent(join(workDir, 'lab-spot.pdf'), intentJc);
        const summary = await inspectPdfObjects(labOut.bytes);
        const hasSpot = summary.hasSeparation || summary.hasDeviceN;
        const fills = parseCmykFillOps(await readFirstPageContent(labOut.bytes));
        const labSpotDelta = fills[0] !== undefined
          ? maxCmykDelta255(fills[0], expectedLabSpotCmyk)
          : Number.POSITIVE_INFINITY;
        const fillDetail = fills.map((f) => `[${f.map((n) => n.toFixed(3)).join(' ')}]`).join(', ') || 'none';
        labSpotPassed = !hasSpot && fills.length > 0 && labSpotDelta <= PIXEL_TOLERANCE_SPOT;
        detail = `rgbFindings=${rgbFindings.length} leftoverSpot=${hasSpot} fills=${fillDetail} expected(Lab ${LAB_SPOT_AT_TINT.join(',')} -> transicc -t 1 -b)=${expectedStr} maxDelta255=${Number.isFinite(labSpotDelta) ? labSpotDelta.toFixed(2) : 'N/A'}`;
      } catch (error) {
        rejectedSpot = errorHas(error, 'R-CS-SPOT');
        detail = `rgbFindings=${rgbFindings.length} rejected=${rejectedSpot} expected=${expectedStr} err=${error instanceof Error ? error.message : String(error)}`;
      }
      add(
        'Lab spot PDF is not RGB-blocked and rejects leftover separation with R-CS-SPOT (AD-8)',
        rgbFindings.length === 0 && rejectedSpot && !labSpotPassed,
        detail,
      );
    } catch (error) {
      add('Lab spot PDF is not RGB-blocked and rejects leftover separation with R-CS-SPOT (AD-8)', false, error instanceof Error ? error.message : String(error));
    }

    // ---------- Lab shape PDF + independent CMM (transicc) + Lab ICC probe ----------
    try {
      const labShape = getRequiredFixture(pdfFixtures, 'lab-shape.pdf');
      const findings = await findRgbInArtworkFile(labShape);
      const outA = await convertWithIntent(join(workDir, 'lab-shape.pdf'), intentJc);
      const outB = await convertWithIntent(join(workDir, 'lab-shape.pdf'), intentFogra);
      const fillsA = parseCmykFillOps(await readFirstPageContent(outA.bytes));
      const fillsB = parseCmykFillOps(await readFirstPageContent(outB.bytes));
      const cmykOrigA = fillsA[0];
      const cmykOrigB = fillsB[0];
      const labCmykA = fillsA[1];
      const labCmykB = fillsB[1];
      const expectedOrig: readonly [number, number, number, number] = [0.1, 0.2, 0.3, 0.4];
      const preservesCmyk =
        cmykOrigA !== undefined && cmykOrigB !== undefined
        && maxCmykDelta255(cmykOrigA, expectedOrig) <= B5_MAX_CHANNEL_DELTA
        && maxCmykDelta255(cmykOrigB, expectedOrig) <= B5_MAX_CHANNEL_DELTA;
      const cmykDiffers =
        labCmykA !== undefined && labCmykB !== undefined
        && maxCmykDelta255(labCmykA, labCmykB) > B5_MAX_CHANNEL_DELTA;
      const refA = await runTransiccToCmyk('*Lab', jcIccPath, [50, 10, -20], '1');
      const refB = await runTransiccToCmyk('*Lab', isoIccPath, [50, 10, -20], '1');
      const deltaA = labCmykA !== undefined ? maxCmykDelta255(labCmykA, refA) : Number.POSITIVE_INFINITY;
      const deltaB = labCmykB !== undefined ? maxCmykDelta255(labCmykB, refB) : Number.POSITIVE_INFINITY;
      const fmt = (t?: readonly [number, number, number, number]): string =>
        t === undefined ? 'none' : `[${t.map((n) => n.toFixed(3)).join(' ')}]`;
      add(
        'Lab shape converts with two OutputIntents, differs by CMYK value, and preserves DeviceCMYK',
        findings.length === 0 && cmykDiffers && preservesCmyk,
        `jc=${fmt(labCmykA)} refJc=${fmt(refA)} dJc=${deltaA.toFixed(1)}/255 | fogra=${fmt(labCmykB)} refFogra=${fmt(refB)} dFogra=${deltaB.toFixed(1)}/255 | cmykOrig=${fmt(cmykOrigA)} preserved=${preservesCmyk}`,
      );
      add(
        'Lab shape matches independent LittleCMS (transicc) within 2/255',
        deltaA <= PIXEL_TOLERANCE_SPOT && deltaB <= PIXEL_TOLERANCE_SPOT,
        `dJc=${deltaA.toFixed(2)}/255 dFogra=${deltaB.toFixed(2)}/255`,
      );
      const probeFindings = await findRgbInArtworkFile(getRequiredFixture(pdfFixtures, 'lab-icc-probe.pdf'));
      add('Lab ICC probe regression (synthetic header) is allowed', probeFindings.length === 0, `findings=${probeFindings.length}`);
    } catch (error) {
      add('Lab shape/ICC handling', false, error instanceof Error ? error.message : String(error));
    }

    // ---------- Raster fixtures (structural pdf-lib checks + RI-M12 transicc pixel check) ----------
    try {
      const isoOut = await convertWithIntent(join(workDir, 'cmyk-iso.tif'), intentFogra);
      const isoSummary = await inspectPdfObjects(isoOut.bytes);
      add(
        'Same-profile ICC TIFF → /DeviceCMYK (no ICCBased)',
        !isoSummary.hasIccBased && isoSummary.hasDeviceCmyk,
        `iccBased=${isoSummary.hasIccBased} imageCS=${isoSummary.imageColorSpaces.join(',')}`,
      );

      const wanOut = await convertWithIntent(join(workDir, 'cmyk-wan.tif'), intentFogra);
      const wanSummary = await inspectPdfObjects(wanOut.bytes);
      const wanTiff = join(workDir, 'cmyk-wan-render.tif');
      const wanRaw = join(workDir, 'cmyk-wan-render.cmyk');
      const safeIsoGsIcc = assertSafeGsPermitPath(isoIccPath);
      const safeWanTiffGs = assertSafeGsOutputPath(wanTiff);
      const safeWanInputGs = assertSafeCliPath(wanOut.outputPath, 'Ghostscript input');
      const safeWanTiffMagick = normalizeMagickPath(wanTiff);
      const safeWanRawMagick = normalizeMagickPath(wanRaw, { forbidPercent: true });
      await runTool('gs', [
        '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=tiff32nc', `-r${VERIFY_RENDER_DPI}`,
        `--permit-file-read=${safeIsoGsIcc}`,
        `-sOutputICCProfile=${safeIsoGsIcc}`,
        `-sDefaultCMYKProfile=${safeIsoGsIcc}`,
        `-sOutputFile=${safeWanTiffGs}`, safeWanInputGs,
      ]);
      await runTool('magick', [safeWanTiffMagick, '-depth', '8', `cmyk:${safeWanRawMagick}`]);
      const { stdout: wanDimOut } = await runTool('magick', ['identify', '-format', '%w %h', safeWanTiffMagick]);
      const [wanW, wanH] = wanDimOut.trim().split(/\s+/).map(Number);
      if (wanW === undefined || wanH === undefined || !Number.isInteger(wanW) || !Number.isInteger(wanH) || wanW <= 0 || wanH <= 0) {
        throw new Error(`Invalid rendered TIFF dimensions from magick identify: "${wanDimOut.trim()}"`);
      }
      const wanPixels = await readFile(wanRaw);
      const expectedWanBytes = wanW * wanH * 4;
      if (wanPixels.length !== expectedWanBytes) {
        throw new Error(`Unexpected CMYK raw buffer size for ${wanRaw}: got ${wanPixels.length}, expected ${expectedWanBytes}`);
      }
      const wanCenterOffset = (Math.floor(wanH / 2) * wanW + Math.floor(wanW / 2)) * 4;
      const actualWanCmyk: readonly [number, number, number, number] = [
        (wanPixels[wanCenterOffset] ?? 0) / CMYK_MAX_CHANNEL,
        (wanPixels[wanCenterOffset + 1] ?? 0) / CMYK_MAX_CHANNEL,
        (wanPixels[wanCenterOffset + 2] ?? 0) / CMYK_MAX_CHANNEL,
        (wanPixels[wanCenterOffset + 3] ?? 0) / CMYK_MAX_CHANNEL,
      ];
      // `buildRasterPdfx4Steps` explicitly passes `-intent Relative -black-point-compensation` (`-t 1 -b`).
      const refWanRelative = await runTransiccToCmyk(wanIccPath, isoIccPath, [0, 80, 0, 0], '1');
      const deltaRelative = maxCmykDelta255(actualWanCmyk, refWanRelative);
      const fmt = (t: readonly [number, number, number, number]): string =>
        `[${t.map((n) => n.toFixed(3)).join(' ')}]`;
      add(
        'Different-profile ICC TIFF is colour-managed, stripped (AD-9), and matches transicc relative+BPC (-t 1 -b)',
        !wanSummary.hasIccBased && wanSummary.hasDeviceCmyk && deltaRelative <= PIXEL_TOLERANCE_TIFF_CMM,
        `iccBased=${wanSummary.hasIccBased} imageCS=${wanSummary.imageColorSpaces.join(',')} actual=${fmt(actualWanCmyk)} ref(relative+bpc/-t 1 -b)=${fmt(refWanRelative)} delta=${deltaRelative.toFixed(2)}/255`,
      );

      const noIccOut = await convertWithIntent(join(workDir, 'cmyk-noicc.tif'), intentFogra);
      const noIccSummary = await inspectPdfObjects(noIccOut.bytes);
      add(
        'No-ICC TIFF uses CMYK fallback',
        noIccSummary.hasDeviceCmyk && !noIccSummary.hasIccBased,
        `imageCS=${noIccSummary.imageColorSpaces.join(',')}`,
      );

      const pngOut = await convertWithIntent(join(workDir, 'transparent.png'), intentFogra);
      const pngSummary = await inspectPdfObjects(pngOut.bytes);
      add(
        'Transparent PNG keeps /SMask and passes lint',
        pngSummary.hasSMask,
        `smask=${pngSummary.hasSMask}`,
      );
    } catch (error) {
      add('Raster fixture conversion', false, error instanceof Error ? error.message : String(error));
    }

    // ---------- RI-H3: B5 transparency group + SMask on non-white CMYK backdrop via multi-chunk renderPdf ----------
    for (const [isolated, knockout] of [[true, false], [true, true], [false, false], [false, true]] as const) {
      const label = `Transparency group/SMask multi-chunk renderPdf (B5, I=${isolated}, K=${knockout})`;
      try {
        const tag = `i${isolated ? 1 : 0}-k${knockout ? 1 : 0}`;
        const transparencyBytes = await makeTransparencyPdf(isolated, knockout);
        const srcPath = join(workDir, `transparency-src-${tag}.pdf`);
        await writeFile(srcPath, transparencyBytes);

        const referenceBytes = await makeTransparencyReferencePdf(transparencyBytes);
        const referencePath = join(workDir, `transparency-ref-${tag}.pdf`);
        await writeFile(referencePath, referenceBytes);

        const renderDir = join(workDir, `transparency-render-${tag}`);
        await mkdir(renderDir, { recursive: true });
        const realImages = new Map<string, RealImageInfo>([
          ['trans-pdf', { absolutePath: srcPath, skipPathExtraction: true }],
        ]);
        const rendered = await renderPdf({
          outputDir: renderDir,
          fonts: [],
          realImages,
          chunkPages: 1,
          pdfx: {
            outputIntent: intentJc,
            documentTitle: `transparency-${tag}`,
            documentKey: `verify-b5-${tag}`,
          },
          pages: (async function* () {
            yield {
              widthMm: TRANSPARENCY_PAGE_MM,
              heightMm: TRANSPARENCY_PAGE_MM,
              bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
              postData: [makeBackdropPostData()],
            };
            yield {
              widthMm: TRANSPARENCY_PAGE_MM,
              heightMm: TRANSPARENCY_PAGE_MM,
              bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
              postData: [makeBackdropPostData(), makeImagePostData('trans-pdf')],
            };
          })(),
        });

        const refTiff = join(workDir, `transparency-ref-${tag}.tif`);
        const outTiff = join(workDir, `transparency-out-${tag}.tif`);
        const safeJcGsIcc = assertSafeGsPermitPath(jcIccPath);
        const renderArgs = (input: string, output: string): string[] => [
          '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=tiff32nc', `-r${VERIFY_RENDER_DPI}`,
          '-dFirstPage=2', '-dLastPage=2',
          `--permit-file-read=${safeJcGsIcc}`,
          `-sOutputICCProfile=${safeJcGsIcc}`,
          `-sDefaultCMYKProfile=${safeJcGsIcc}`,
          '-dGraphicsAlphaBits=1', '-dTextAlphaBits=1',
          `-sOutputFile=${assertSafeGsOutputPath(output)}`, assertSafeCliPath(input, 'Ghostscript input'),
        ];
        await runTool('gs', renderArgs(referencePath, refTiff));
        await runTool('gs', renderArgs(rendered.finalPdfPath, outTiff));
        const safeRefTiffMagick = normalizeMagickPath(refTiff);
        const safeOutTiffMagick = normalizeMagickPath(outTiff);
        const { stdout: dimOut } = await runTool('magick', ['identify', '-format', '%w %h', safeRefTiffMagick]);
        const [width, height] = dimOut.trim().split(/\s+/).map(Number);
        const refRawPath = join(workDir, `transparency-ref-${tag}.cmyk`);
        const outRawPath = join(workDir, `transparency-out-${tag}.cmyk`);
        await runTool('magick', [safeRefTiffMagick, '-depth', '8', `cmyk:${normalizeMagickPath(refRawPath, { forbidPercent: true })}`]);
        await runTool('magick', [safeOutTiffMagick, '-depth', '8', `cmyk:${normalizeMagickPath(outRawPath, { forbidPercent: true })}`]);
        const refData = await readFile(refRawPath);
        const outData = await readFile(outRawPath);
        const expectedBytes = width !== undefined && height !== undefined && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
          ? width * height * 4
          : -1;
        if (
          width === undefined
          || height === undefined
          || expectedBytes <= 0
          || refData.length !== expectedBytes
          || outData.length !== expectedBytes
        ) {
          add(label, false, `size mismatch ref=${refData.length} out=${outData.length} expected=${expectedBytes}`);
        } else {
          let maxDelta = 0;
          let diffCount = 0;
          for (let y = AA_BORDER_MARGIN_PX; y < height - AA_BORDER_MARGIN_PX; y++) {
            for (let x = AA_BORDER_MARGIN_PX; x < width - AA_BORDER_MARGIN_PX; x++) {
              const idx = (y * width + x) * 4;
              for (let c = 0; c < 4; c++) {
                const delta = Math.abs((refData[idx + c] ?? 0) - (outData[idx + c] ?? 0));
                if (delta > maxDelta) maxDelta = delta;
                if (delta > B5_MAX_CHANNEL_DELTA) diffCount++;
              }
            }
          }
          add(label, maxDelta <= B5_MAX_CHANNEL_DELTA, `maxCmykChannelDelta=${maxDelta}/255 cellsOver${B5_MAX_CHANNEL_DELTA}=${diffCount}`);
        }
      } catch (error) {
        add(label, false, error instanceof Error ? error.message : String(error));
      }
    }

    // ---------- B4: Overprint vs knockout separation plate comparison (gs tiffsep) ----------
    {
      const label = 'Overprint preservation vs knockout (gs tiffsep plates)';
      try {
        const makeOverprintPdf = async (overprint: boolean): Promise<Uint8Array> => {
          const doc = await PDFDocument.create();
          const page = doc.addPage([TRANSPARENCY_PAGE_PT, TRANSPARENCY_PAGE_PT]);
          const gsDict = doc.context.obj({
            Type: PDFName.of('ExtGState'),
            OP: overprint,
            op: overprint,
            OPM: overprint ? 1 : 0,
          });
          const gsRef = doc.context.register(gsDict);
          page.node.set(PDFName.of('Resources'), doc.context.obj({ ExtGState: { GSOP: gsRef } }));
          // Full Cyan backdrop, overlapped by pure Magenta rect with overprint enabled/disabled.
          const ops = '1 0 0 0 k 0 0 144 144 re f /GSOP gs 0 1 0 0 k 36 36 72 72 re f';
          page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(Buffer.from(ops, 'latin1'))));
          return doc.save({ useObjectStreams: false });
        };

        const samplePlateCenter = async (pdfPath: string, prefix: string): Promise<{ cyan: number; magenta: number }> => {
          const safeJcGsIcc = assertSafeGsPermitPath(jcIccPath);
          const safePlateOutGs = assertSafeGsOutputPath(`${prefix}.tif`);
          const safePdfInGs = assertSafeCliPath(pdfPath, 'Ghostscript input');
          await runTool('gs', [
            '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=tiffsep', `-r${DEFAULT_FIXTURE_DPI}`,
            `--permit-file-read=${safeJcGsIcc}`,
            `-sOutputICCProfile=${safeJcGsIcc}`,
            `-sDefaultCMYKProfile=${safeJcGsIcc}`,
            `-sOutputFile=${safePlateOutGs}`, safePdfInGs,
          ]);
          const readCenterGray = async (platePath: string): Promise<number> => {
            const safePlatePath = normalizeMagickPath(platePath);
            const { stdout } = await runTool('magick', [
              safePlatePath, '-gravity', 'Center', '-crop', '1x1+0+0', '+repage', '-format', '%[fx:mean]', 'info:',
            ]);
            const raw = stdout.trim();
            const parsed = Number(raw);
            if (raw.length === 0 || !Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
              throw new Error(`Invalid plate mean value for ${platePath}: "${raw}"`);
            }
            return Math.round((1 - parsed) * CMYK_MAX_CHANNEL);
          };
          const cyan = await readCenterGray(`${prefix}(Cyan).tif`);
          const magenta = await readCenterGray(`${prefix}(Magenta).tif`);
          return { cyan, magenta };
        };

        const opSrc = join(workDir, 'overprint-on.pdf');
        const koSrc = join(workDir, 'overprint-off.pdf');
        await writeFile(opSrc, await makeOverprintPdf(true));
        await writeFile(koSrc, await makeOverprintPdf(false));

        const opOut = await convertWithIntent(opSrc, intentJc);
        const koOut = await convertWithIntent(koSrc, intentJc);
        const opPlate = await samplePlateCenter(opOut.outputPath, join(workDir, 'sep-on'));
        const koPlate = await samplePlateCenter(koOut.outputPath, join(workDir, 'sep-off'));
        const passed =
          opPlate.cyan >= OVERPRINT_INK_MIN
          && opPlate.magenta >= OVERPRINT_INK_MIN
          && koPlate.cyan <= KNOCKOUT_INK_MAX
          && koPlate.magenta >= OVERPRINT_INK_MIN;
        add(
          label,
          passed,
          `overprint(C=${opPlate.cyan},M=${opPlate.magenta}) knockout(C=${koPlate.cyan},M=${koPlate.magenta})`,
        );
      } catch (error) {
        add(label, false, error instanceof Error ? error.message : String(error));
      }
    }

    // ---------- Optional user-supplied artwork ----------
    const extraPath = process.argv[2];
    if (extraPath !== undefined) {
      try {
        const abs = resolve(extraPath);
        const snippetPath = await imageToPdfSnippet(abs, {
          pageWidthMm: FIXTURE_PAGE_MM,
          pageHeightMm: FIXTURE_PAGE_MM,
          imageX: 0,
          imageY: 0,
          imageWidth: FIXTURE_PAGE_MM,
          imageHeight: FIXTURE_PAGE_MM,
        }, { artwork: artworkOptions(intentJc) });
        snippetPathsToClean.push(snippetPath);
        add(`Extra artwork ${abs}`, true, 'passed imageToPdfSnippet (RGB detection, normalization, lint, embedding)');
      } catch (error) {
        add(`Extra artwork ${extraPath}`, false, error instanceof Error ? error.message : String(error));
      }
    }

    const summary = [
      '# PDF/X-4 artwork verification (B4/B5)',
      '',
      `- Date: ${new Date().toISOString()}`,
      `- Ghostscript: ${gsVersion}`,
      `- ImageMagick: ${magickVersion}`,
      `- ICC dir: ${ICC_DIR}`,
      `- Profile IDs: JC200103=${profileIdJc}, FOGRA39=${profileIdFogra}`,
      `- GS probe args: \`${buildGhostscriptProbeArgs({ outputPath: '<out>', inputPath: '<in>' }).join(' ')}\``,
      `- GS X4 args (EPS): \`${buildGhostscriptPdfx4Args({ outputPath: '<out>', inputPath: '<in>.eps', outputIccPath: '<icc>' }).join(' ')}\``,
      `- GS X4 args (PDF): \`${buildGhostscriptPdfx4Args({ outputPath: '<out>', inputPath: '<in>.pdf', outputIccPath: '<icc>' }).join(' ')}\``,
      '',
      '| Check | Result | Detail |',
      '| --- | --- | --- |',
      ...results.map((r) => `| ${escapeMdCell(r.name)} | ${r.pass ? 'PASS' : 'FAIL'} | ${escapeMdCell(r.detail)} |`),
      '',
    ].join('\n');
    await writeFile(join(workDir, 'summary.md'), summary, 'utf-8');
    process.stdout.write(`\nSummary: ${join(workDir, 'summary.md')}\n`);
    const failed = results.filter((r) => !r.pass);
    process.stdout.write(`${results.length - failed.length}/${results.length} checks passed\n`);
    return failed.length === 0 ? 0 : 1;
  } finally {
    await Promise.all(snippetPathsToClean.map((p) => rm(p, { force: true })));
    if (workDirCreated) {
      const workEntries = await readdir(workDir);
      await Promise.all(
        workEntries
          .filter((entry) => entry !== 'summary.md')
          .map((entry) => rm(join(workDir, entry), { recursive: true, force: true })),
      );
    }
  }
};

process.exitCode = await main();
