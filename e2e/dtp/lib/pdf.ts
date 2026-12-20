import { inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cmykPercentToByte } from '../../../packages/core/src/lib/cmyk-percent';

type PdfName = { decodeText(): string; asString(): string };
type PdfDict = {
  get(key: PdfName): unknown;
  lookup(key: PdfName): unknown;
  entries?: () => Array<[PdfName, unknown]>;
};
type PdfArray = { size(): number; get(index: number): unknown };
type PdfHexString = { decodeText(): string };
type PdfNumber = { asNumber(): number };
type PdfStream = {
  getContentsString?: () => string;
  getContents?: () => Uint8Array;
  contents?: Uint8Array;
  dict?: unknown;
};
type PdfPage = {
  ref: unknown;
  node: {
    Contents(): unknown;
    lookup(key: PdfName): unknown;
    Resources?(): PdfDict | undefined;
  };
  getMediaBox(): { width: number; height: number };
};
type PdfContext = {
  lookup(value: unknown): unknown;
  enumerateIndirectObjects(): Array<[unknown, unknown]>;
};
type PdfDoc = {
  getPageCount(): number;
  getPages(): PdfPage[];
  catalog: PdfDict;
  context: PdfContext;
};
type PdfNames = { of(name: string): PdfName };
type PdfLibModule = {
  PDFDocument: { load(bytes: Uint8Array | Buffer): Promise<PdfDoc> };
  PDFName: PdfNames;
};

const here = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(here, '../../..');
const requireFromDtpPdfGen = createRequire(
  resolve(workspaceRoot, 'apps/dtp/pdf-gen/package.json'),
);
const pdfLib = requireFromDtpPdfGen('pdf-lib') as PdfLibModule;
const NAMES = pdfLib.PDFName;
const MM_PER_PT = 25.4 / 72;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isPdfName = (value: unknown): value is PdfName =>
  isRecord(value) && typeof value.decodeText === 'function' && typeof value.asString === 'function';

const isPdfDict = (value: unknown): value is PdfDict =>
  isRecord(value) && typeof value.get === 'function' && typeof value.lookup === 'function';

const isPdfArray = (value: unknown): value is PdfArray =>
  isRecord(value) && typeof value.size === 'function' && typeof value.get === 'function';

const isPdfHexString = (value: unknown): value is PdfHexString =>
  isRecord(value) && typeof value.decodeText === 'function' && typeof value.asString !== 'function';

const isPdfNumber = (value: unknown): value is PdfNumber =>
  isRecord(value) && typeof value.asNumber === 'function';

const isPdfStream = (value: unknown): value is PdfStream =>
  isRecord(value) &&
  (typeof value.getContentsString === 'function' ||
    typeof value.getContents === 'function' ||
    value.contents instanceof Uint8Array);

const readDictValue = (ctx: PdfContext, dict: PdfDict, key: string): unknown => {
  const raw = dict.get(NAMES.of(key));
  return raw === undefined ? undefined : ctx.lookup(raw);
};

const decodeText = (value: unknown): string => {
  if (isPdfName(value)) return value.decodeText();
  if (isPdfHexString(value)) return value.decodeText();
  return '';
};

const decodePageContent = (doc: PdfDoc, pageIndex: number): string => {
  const page = doc.getPages()[pageIndex];
  if (page === undefined) return '';
  const contents = page.node.Contents();
  if (contents === undefined) return '';

  const parts: string[] = [];
  const pushStream = (value: unknown): void => {
    const stream = doc.context.lookup(value);
    if (!isPdfStream(stream)) return;
    const rawBytes =
      stream.contents instanceof Uint8Array
        ? stream.contents
        : typeof stream.getContents === 'function'
          ? stream.getContents()
          : undefined;
    if (rawBytes !== undefined) {
      const buffer = Buffer.from(rawBytes);
      try {
        parts.push(inflateSync(buffer).toString('latin1'));
      } catch {
        parts.push(buffer.toString('latin1'));
      }
      return;
    }
    if (typeof stream.getContentsString === 'function') {
      parts.push(stream.getContentsString());
    }
  };

  if (isPdfArray(contents)) {
    for (let i = 0; i < contents.size(); i += 1) {
      pushStream(contents.get(i));
    }
  } else {
    pushStream(contents);
  }
  return parts.join('\n');
};

export type PdfLink = { source: number; target: number };
export type PdfOutlineEntry = { title: string; page: number };
export type PdfImageSize = { width: number; height: number };

export type PdfSummary = {
  pageCount: number;
  pageWidthsMm: number[];
  links: PdfLink[];
  outlines: PdfOutlineEntry[];
  embeddedFonts: string[];
  imageSizes: PdfImageSize[];
  content: string;
};

/**
 * Loads a PDF buffer and extracts the structural facts asserted by DTP E2E
 * parity tests: page count/sizes, `/Link /GoTo` annotations, `/Outlines`
 * bookmarks, embedded font names, image XObject sizes and decoded content.
 *
 * @param buffer - PDF file bytes.
 * @returns Parsed structural summary.
 * @throws {Error} When pdf-lib cannot parse the buffer.
 *
 * @example
 * ```ts
 * const summary = await readPdfSummary(downloadedPdf);
 * expect(summary.pageCount).toBe(9);
 * ```
 */
export const readPdfSummary = async (buffer: Buffer): Promise<PdfSummary> => {
  const doc = await pdfLib.PDFDocument.load(buffer);
  const pages = doc.getPages();
  const pageRefs = pages.map((page) => page.ref);
  const pageIndexOf = (ref: unknown): number => pageRefs.findIndex((candidate) => candidate === ref);

  const links: PdfLink[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const annotsRaw = doc.context.lookup(page.node.lookup(NAMES.of('Annots')));
    if (!isPdfArray(annotsRaw)) continue;
    for (let a = 0; a < annotsRaw.size(); a += 1) {
      const annot = doc.context.lookup(annotsRaw.get(a));
      if (!isPdfDict(annot)) continue;
      const action = readDictValue(doc.context, annot, 'A');
      if (!isPdfDict(action)) continue;
      const subtype = readDictValue(doc.context, action, 'S');
      if (!isPdfName(subtype) || subtype.decodeText() !== 'GoTo') continue;
      const dest = readDictValue(doc.context, action, 'D');
      if (!isPdfArray(dest)) continue;
      const target = pageIndexOf(dest.get(0));
      links.push({ source: i, target });
    }
  }

  const outlines: PdfOutlineEntry[] = [];
  const outlinesRaw = doc.catalog.get(NAMES.of('Outlines'));
  const outlinesDict = outlinesRaw === undefined ? undefined : doc.context.lookup(outlinesRaw);
  if (isPdfDict(outlinesDict)) {
    let itemRaw = readDictValue(doc.context, outlinesDict, 'First');
    while (itemRaw !== undefined) {
      const item = doc.context.lookup(itemRaw);
      if (!isPdfDict(item)) break;
      const title = decodeText(readDictValue(doc.context, item, 'Title'));
      const dest = readDictValue(doc.context, item, 'Dest');
      const page = isPdfArray(dest) ? pageIndexOf(dest.get(0)) : -1;
      outlines.push({ title, page });
      itemRaw = readDictValue(doc.context, item, 'Next');
    }
  }

  const embeddedFonts = new Set<string>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!isPdfDict(obj)) continue;
    const baseFont = readDictValue(doc.context, obj, 'BaseFont');
    if (isPdfName(baseFont)) {
      embeddedFonts.add(baseFont.decodeText());
    }
  }

  const imageSizes: PdfImageSize[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = isPdfDict(obj)
      ? obj
      : isPdfStream(obj) &&
          typeof obj.dict === 'object' &&
          obj.dict !== null &&
          isPdfDict(obj.dict)
        ? obj.dict
        : undefined;
    if (dict === undefined) continue;
    const subtype = readDictValue(doc.context, dict, 'Subtype');
    if (!isPdfName(subtype) || subtype.decodeText() !== 'Image') continue;
    const width = readDictValue(doc.context, dict, 'Width');
    const height = readDictValue(doc.context, dict, 'Height');
    if (isPdfNumber(width) && isPdfNumber(height)) {
      imageSizes.push({ width: width.asNumber(), height: height.asNumber() });
    }
  }

  const content = pages.map((_, index) => decodePageContent(doc, index)).join('\n');

  return {
    pageCount: pages.length,
    pageWidthsMm: pages.map((page) => page.getMediaBox().width * MM_PER_PT),
    links,
    outlines,
    embeddedFonts: [...embeddedFonts].sort(),
    imageSizes,
    content,
  };
};

export type CmykOperator = {
  c: number;
  m: number;
  y: number;
  k: number;
  operator: 'k' | 'K';
};

const CMYK_OPERATOR_PATTERN =
  /(-?\d*\.?\d+(?:e[-+]?\d+)?)\s+(-?\d*\.?\d+(?:e[-+]?\d+)?)\s+(-?\d*\.?\d+(?:e[-+]?\d+)?)\s+(-?\d*\.?\d+(?:e[-+]?\d+)?)\s+([kK])(?![A-Za-z])/g;

/**
 * Extracts every 4-channel CMYK operator (`c m y k k|K`) from decoded page content.
 *
 * @param content - Decoded content stream text from {@link readPdfSummary}.
 * @returns All CMYK operators with normalized 0–1 channel values.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const ops = extractCmykOperators(summary.content);
 * expect(ops.some((op) => Math.abs(op.c - 0.92) < 0.01)).toBe(true);
 * ```
 */
export const extractCmykOperators = (content: string): CmykOperator[] => {
  const out: CmykOperator[] = [];
  for (const match of content.matchAll(CMYK_OPERATOR_PATTERN)) {
    const [, c, m, y, k, operator] = match;
    if (c === undefined || m === undefined || y === undefined || k === undefined) continue;
    out.push({
      c: Number(c),
      m: Number(m),
      y: Number(y),
      k: Number(k),
      operator: operator === 'K' ? 'K' : 'k',
    });
  }
  return out;
};

/**
 * Converts a DTP CMYK percentage (0–100) to the expected PDF operator value
 * (0–1) using the same byte rounding as the editor and PDF daemon.
 *
 * @param percent - Channel percentage in the 0–100 DTP domain.
 * @returns Expected operator channel value (`cmykPercentToByte(percent) / 255`).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * expectedCmykOperatorChannel(100); // 1
 * ```
 */
export const expectedCmykOperatorChannel = (percent: number): number =>
  cmykPercentToByte(percent) / 255;

/**
 * Strips the 6-letter subset prefix pdf-lib adds to embedded font names.
 *
 * @param fontName - Raw `/BaseFont` name.
 * @returns Font name without the subset prefix.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * normalizeEmbeddedFontName("ABCDEF+Myoungjo"); // "Myoungjo"
 * ```
 */
export const normalizeEmbeddedFontName = (fontName: string): string =>
  fontName.replace(/^[A-Z]{6}\+/, '');
