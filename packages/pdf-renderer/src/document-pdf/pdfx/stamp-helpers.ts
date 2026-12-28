/**
 * Shared low-level helpers for PDF/X-4 and PDF/X-1a stamping.
 *
 * Parameterized by `prefix` and `label` so each stamper produces accurate
 * error prefixes and log labels without duplicating classic-xref logic.
 *
 * @module pdfx/stamp-helpers
 */

import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '@publix/core';
import { inspectIccProfile } from '@publix/imaging';
import { readObjectPrefix, type ClassicXrefInfo } from '../classic-xref-reader.js';
import { getDictEntry, parseTokensToObject, type PdfValue } from '../pdf-object-tree.js';
import { assertValidUtcDateYear } from '../pdfx4/pdf-strings.js';

const logger = createLogger('PdfxStamp');

/** Hex string width for each MD5 trailer `/ID` entry. */
export const PDFX_ID_HEX_LENGTH = 32;

/** Maximum nesting depth for recursive Catalog value serialization. */
export const MAX_CATALOG_SERIALIZE_DEPTH = 32;

const PDF_NAME_MIN_REGULAR_BYTE = 0x21;
const PDF_NAME_MAX_REGULAR_BYTE = 0x7e;
const PDF_NAME_HASH_BYTE = 0x23;
const PDF_STRING_PRINTABLE_MIN = 0x20;
const PDF_STRING_PRINTABLE_MAX = 0x7e;
const PDF_DELIMITER_CODES: ReadonlySet<number> = new Set([
  0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25,
]);
const PDF_EXPONENT_RE = /[eE]/;
const PDF_FIXED_DECIMAL_PLACES = 10;

/**
 * Encodes a decoded PDF name string as an ISO 32000-1 §7.3.5 Name token body
 * (without the leading slash), `#XX`-escaping whitespace, `#`, and delimiters.
 *
 * The decoded name is treated as latin1 bytes to stay byte-identical with the
 * classic xref tokenizer/object parser name representation.
 *
 * @param name - Decoded PDF name string (without leading `/`).
 * @returns Escaped token text safe to write after `/`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * encodePdfName('A B#/C'); // 'A#20B#23#2FC'
 * ```
 */
export const encodePdfName = (name: string): string => {
  const bytes = Buffer.from(name, 'latin1');
  let out = '';
  for (const byte of bytes) {
    if (
      byte < PDF_NAME_MIN_REGULAR_BYTE
      || byte > PDF_NAME_MAX_REGULAR_BYTE
      || byte === PDF_NAME_HASH_BYTE
      || PDF_DELIMITER_CODES.has(byte)
    ) {
      out += `#${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
};

/**
 * Encodes raw PDF string bytes as a literal string when all bytes are
 * printable ASCII, or as an uppercase hexadecimal string otherwise, so CR/LF,
 * NUL, and UTF-16BE bytes cannot be corrupted by EOL normalization.
 *
 * @param value - Raw PDF string bytes.
 * @returns ISO 32000-1 §7.3.4 string token text.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * encodePdfString(Buffer.from('a\\rb', 'latin1')); // '<610D62>'
 * ```
 */
export const encodePdfString = (value: Buffer): string => {
  let printable = true;
  for (const byte of value) {
    if (byte < PDF_STRING_PRINTABLE_MIN || byte > PDF_STRING_PRINTABLE_MAX) {
      printable = false;
      break;
    }
  }
  if (printable) {
    const escaped = value.toString('latin1').replace(/([()\\])/g, '\\$1');
    return `(${escaped})`;
  }
  return `<${value.toString('hex').toUpperCase()}>`;
};

/**
 * Formats a finite number using ISO 32000-1 §7.3.3 real-number syntax
 * (no exponent notation, no NaN/Infinity).
 *
 * @param value - Numeric value to format.
 * @returns PDF number token text, or `undefined` when the value is not finite.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * encodePdfNumber(1e-7); // '0.0000001'
 * encodePdfNumber(Number.NaN); // undefined
 * ```
 */
export const encodePdfNumber = (value: number): string | undefined => {
  if (!Number.isFinite(value)) return undefined;
  const text = String(value);
  if (!PDF_EXPONENT_RE.test(text)) return text;
  const fixed = value.toFixed(PDF_FIXED_DECIMAL_PLACES).replace(/0+$/, '').replace(/\.$/, '');
  if (!PDF_EXPONENT_RE.test(fixed)) return fixed.length === 0 || fixed === '-0' ? '0' : fixed;
  return expandPdfExponentText(text);
};

/**
 * Expands JavaScript scientific notation into a plain decimal string for
 * magnitudes where `Number.prototype.toFixed` itself emits exponent notation.
 *
 * @param text - Scientific-notation decimal string such as `-1.25e+21`.
 * @returns Plain decimal string without exponent notation.
 * @throws This function does not throw.
 */
const expandPdfExponentText = (text: string): string => {
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (match === null) return text;
  const sign = match[1] ?? '';
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? '';
  const exponent = Number(match[4] ?? '0');
  const digits = `${intPart}${fracPart}`;
  const decimalIndex = intPart.length + exponent;
  if (decimalIndex <= 0) {
    return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  }
  if (decimalIndex >= digits.length) {
    return `${sign}${digits}${'0'.repeat(decimalIndex - digits.length)}`;
  }
  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
};

/**
 * Recursively serializes a Catalog value, validating every nested indirect
 * reference against the input xref table and enforcing a nesting-depth limit.
 *
 * @param value - Parsed Catalog value.
 * @param xref - Input classic xref metadata used to validate reference targets.
 * @param depth - Current nesting depth (root is 0).
 * @returns Serialized PDF token text, or `undefined` when invalid/unsupported.
 * @throws This function does not throw.
 */
export const serializeCatalogValue = (
  value: PdfValue | undefined,
  xref: ClassicXrefInfo,
  depth = 0,
): string | undefined => {
  if (value === undefined || depth > MAX_CATALOG_SERIALIZE_DEPTH) return undefined;
  switch (value.kind) {
    case 'ref':
      if (value.gen !== 0 || !xref.offsets.has(value.target)) return undefined;
      return `${value.target} ${value.gen} R`;
    case 'name':
      return `/${encodePdfName(value.value)}`;
    case 'bool':
      return value.value ? 'true' : 'false';
    case 'num':
      return encodePdfNumber(value.value);
    case 'null':
      return 'null';
    case 'string':
      return encodePdfString(value.value);
    case 'array': {
      const items: string[] = [];
      for (const item of value.items) {
        const serialized = serializeCatalogValue(item, xref, depth + 1);
        if (serialized === undefined) return undefined;
        items.push(serialized);
      }
      return `[${items.join(' ')}]`;
    }
    case 'dict': {
      const pairs: string[] = [];
      for (const [key, entryValue] of value.entries) {
        const serialized = serializeCatalogValue(entryValue, xref, depth + 1);
        if (serialized === undefined) return undefined;
        pairs.push(`/${encodePdfName(key)} ${serialized}`);
      }
      return `<< ${pairs.join(' ')} >>`;
    }
  }
};

/** Catalog pages/outlines object numbers, preserved non-action entries, and extent bounds returned by {@link readCatalogInfo}. */
export type CatalogInfo = {
  pagesNum: number;
  outlinesNum: number | undefined;
  oldMetadataNum?: number;
  preservedEntries: Array<{ key: string; serialized: string }>;
  catalogOffset: number;
  catalogEnd: number;
};

/** Safe non-action catalog keys preserved verbatim during PDF/X-4 stamping (ISO 15930-7). */
const SAFE_PRESERVED_CATALOG_KEYS: ReadonlySet<string> = new Set([
  'OCProperties',
  'MarkInfo',
  'Lang',
  'ViewerPreferences',
  'PageLabels',
  'PageLayout',
  'PageMode',
]);

/** Options controlling diagnostic prefixes/labels in {@link readCatalogInfo}. */
export type ReadCatalogInfoOptions = {
  prefix?: string;
  label?: string;
};

/** Standard ICC characterization registry names that legitimately contain spaces. */
const KNOWN_REGISTRY_IDENTIFIER_WHITESPACE_EXCEPTIONS: ReadonlySet<string> = new Set([
  'sRGB IEC61966-2.1',
]);

/**
 * Heuristically checks whether an OutputConditionIdentifier looks like an ICC
 * registry reference name rather than a free-form description.
 *
 * This is a heuristic check (no full ICC Registry characterization table is
 * bundled): it rejects identifiers containing whitespace, `.icc`/`.icm` file
 * extensions, or measurement-file suffixes such as `FOGRA39L`, except for the
 * standard registry identifier `sRGB IEC61966-2.1`.
 *
 * @param identifier - OutputConditionIdentifier string.
 * @returns True when the identifier passes the heuristic registry-name check.
 * @throws This function does not throw.
 */
export const validateRegistryOutputConditionIdentifier = (identifier: string): boolean =>
  identifier.trim().length > 0
  && (
    KNOWN_REGISTRY_IDENTIFIER_WHITESPACE_EXCEPTIONS.has(identifier)
    || !(/\s/.test(identifier) || /\.(icc|icm)$/i.test(identifier) || /^FOGRA\d+L$/i.test(identifier))
  );

/**
 * Formats a timestamp as a PDF date string (`D:YYYYMMDDHHmmSSZ`, UTC).
 *
 * @param date - Timestamp (UTC year must be in 0..9999).
 * @returns PDF date string.
 * @throws {Error} When the date is invalid or its UTC year is outside 0..9999.
 */
export const formatPdfDateUtc = (date: Date): string => {
  assertValidUtcDateYear(date, 'PDF date');
  const iso = date.toISOString();
  const digits = iso.slice(0, 19).replace(/[-:T]/g, '');
  return `D:${digits}Z`;
};

/**
 * Validates that embedded OutputIntent ICC bytes are a valid `prtr`/`CMYK` output profile.
 *
 * @param iccProfile - Raw ICC profile bytes.
 * @returns Parsed ICC profile inspection info.
 * @throws {Error} When the profile is not a valid `prtr`/`CMYK` output profile.
 */
export const assertValidOutputIntentIcc = (
  iccProfile: Uint8Array,
): ReturnType<typeof inspectIccProfile> => {
  const info = inspectIccProfile(iccProfile);
  if (!info.isPdfx4CmykOutputProfile) {
    throw new Error(
      `OutputIntent ICC profile must be a prtr/CMYK output profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
    );
  }
  return info;
};

/**
 * Reads and validates the catalog object and its extent.
 *
 * @param handle - Open input file handle.
 * @param xref - Parsed classic xref info.
 * @param options - Optional diagnostic prefix (`stampPdfx4`/`stampPdfx1a`) and log label.
 * @returns Catalog Pages/Outlines object numbers and extent bounds.
 * @throws {Error} When the catalog is missing, malformed, or references are not gen 0.
 */
export const readCatalogInfo = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  options: ReadCatalogInfoOptions = {},
): Promise<CatalogInfo> => {
  const prefix = options.prefix ?? 'stampPdfx4';
  const label = options.label ?? 'PDF/X-4';
  if (!xref.offsets.has(xref.rootNum)) {
    throw new Error(`${prefix}: catalog object ${xref.rootNum} is not present in the xref table`);
  }
  const objPrefix = await readObjectPrefix(handle, xref, xref.rootNum);
  if (objPrefix.streamStart !== undefined) {
    throw new Error(`${prefix}: catalog object must not be a stream`);
  }
  const body = objPrefix.buf.subarray(objPrefix.bodyStart);
  const parsed = parseTokensToObject(objPrefix.tokens, body, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error(`${prefix}: catalog object is not a dictionary`);
  }
  const catalog = parsed.value;
  const type = getDictEntry(catalog, 'Type');
  if (type === undefined || type.kind !== 'name' || type.value !== 'Catalog') {
    throw new Error(`${prefix}: trailer /Root does not reference a /Catalog object`);
  }
  const pages = getDictEntry(catalog, 'Pages');
  if (pages === undefined || pages.kind !== 'ref' || pages.gen !== 0) {
    throw new Error(`${prefix}: catalog has no gen-0 /Pages reference`);
  }
  if (!xref.offsets.has(pages.target)) {
    throw new Error(`${prefix}: catalog /Pages target ${pages.target} is not present in the xref table`);
  }
  let outlinesNum: number | undefined;
  const outlines = getDictEntry(catalog, 'Outlines');
  if (outlines !== undefined) {
    if (outlines.kind !== 'ref' || outlines.gen !== 0) {
      throw new Error(`${prefix}: catalog /Outlines must be a gen-0 reference`);
    }
    if (!xref.offsets.has(outlines.target)) {
      throw new Error(`${prefix}: catalog /Outlines target ${outlines.target} is not present in the xref table`);
    }
    outlinesNum = outlines.target;
  }
  const metadata = getDictEntry(catalog, 'Metadata');
  let oldMetadataNum: number | undefined;
  if (
    metadata !== undefined
    && metadata.kind === 'ref'
    && metadata.gen === 0
    && xref.offsets.has(metadata.target)
  ) {
    oldMetadataNum = metadata.target;
  }
  const preservedEntries: Array<{ key: string; serialized: string }> = [];
  for (const [key, val] of catalog.entries) {
    if (key === 'Type' || key === 'Pages' || key === 'Outlines' || key === 'Metadata') continue;
    if (SAFE_PRESERVED_CATALOG_KEYS.has(key)) {
      const serialized = serializeCatalogValue(val, xref);
      if (serialized !== undefined) {
        preservedEntries.push({ key: encodePdfName(key), serialized });
        continue;
      }
      logger.warn(`Discarding unsupported or invalid catalog key /${key} during ${label} stamp`, { key });
      continue;
    }
    logger.warn(`Discarding unsupported catalog key during ${label} stamp`, { key });
  }
  return {
    pagesNum: pages.target,
    outlinesNum,
    ...(oldMetadataNum !== undefined && { oldMetadataNum }),
    preservedEntries,
    catalogOffset: objPrefix.offset,
    catalogEnd: objPrefix.extentEnd,
  };
};

/**
 * Builds the bytes of a PDF stream object with exact `/Length`.
 *
 * @param objectNumber - Object number.
 * @param dictLines - Extra dictionary lines (without `<<`/`>>`).
 * @param data - Stream payload bytes.
 * @returns Complete object bytes including trailing newline.
 * @throws This function does not throw.
 */
export const buildStreamObject = (objectNumber: number, dictLines: string[], data: Uint8Array): Buffer => {
  const dict = dictLines.join('\n');
  const prefix = Buffer.from(
    `${objectNumber} 0 obj\n<<\n${dict}\n/Length ${data.byteLength}\n>>\nstream\n`,
    'latin1',
  );
  const suffix = Buffer.from('\nendstream\nendobj\n', 'latin1');
  const view = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.concat([prefix, view, suffix]);
};

/**
 * Checks whether any non-excluded object still holds a gen-0 indirect reference
 * to a target input object (used for old `/Info` and old Catalog `/Metadata`).
 *
 * @param handle - Open input file handle.
 * @param xref - Parsed classic xref info.
 * @param targetObjNum - Object number to test for references.
 * @param excludedObjNums - Object numbers skipped while scanning (defaults to Catalog root and target).
 * @returns True when another kept object references `targetObjNum`.
 * @throws {Error} When reading or tokenizing an object prefix fails.
 */
export const isOldObjectReferenced = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  targetObjNum: number,
  excludedObjNums: ReadonlySet<number> = new Set([xref.rootNum, targetObjNum]),
): Promise<boolean> => {
  if (!xref.offsets.has(targetObjNum)) return false;
  for (const objNum of xref.offsets.keys()) {
    if (excludedObjNums.has(objNum)) continue;
    const prefix = await readObjectPrefix(handle, xref, objNum);
    if (prefix.tokens.some((tok) => tok.kind === 'ref' && tok.gen === 0 && tok.target === targetObjNum)) {
      return true;
    }
  }
  return false;
};

/**
 * Checks whether any kept non-catalog, non-info object still holds a gen-0
 * indirect reference to the input trailer's `/Info` object.
 *
 * @param handle - Open input file handle.
 * @param xref - Parsed classic xref info.
 * @returns True when another kept object references `xref.infoNum`.
 * @throws {Error} When reading or tokenizing an object prefix fails.
 */
export const isOldInfoReferenced = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
): Promise<boolean> => {
  if (xref.infoNum === undefined) return false;
  return isOldObjectReferenced(handle, xref, xref.infoNum);
};

/** Parameters for building a PDF/X classic trailer block. */
export type BuildTrailerParams = {
  newSize: number;
  rootNum: number;
  infoNum: number;
  xrefStart: number;
  idHex: string;
};

/**
 * Formats a classic PDF trailer with `/Size`, `/Root`, `/Info`, `/ID`, and `startxref`.
 *
 * @param params - Trailer fields.
 * @returns Encoded trailer bytes.
 * @throws This function does not throw.
 */
export const buildTrailer = (params: BuildTrailerParams): Buffer =>
  Buffer.from(
    `trailer\n<<\n/Size ${params.newSize}\n/Root ${params.rootNum} 0 R\n/Info ${params.infoNum} 0 R\n/ID [<${params.idHex}> <${params.idHex}>]\n>>\nstartxref\n${params.xrefStart}\n%%EOF\n`,
    'latin1',
  );

/**
 * Builds a fixed-width placeholder trailer for exact final byte-count calculation.
 *
 * @param params - Trailer fields excluding `idHex`.
 * @returns Placeholder trailer bytes with zeroed `/ID`.
 * @throws This function does not throw.
 */
export const placeholderTrailer = (params: Omit<BuildTrailerParams, 'idHex'>): Buffer =>
  buildTrailer({ ...params, idHex: '0'.repeat(PDFX_ID_HEX_LENGTH) });

/** Parameters for computing a deterministic MD5 trailer `/ID`. */
export type ComputeTrailerIdParams = {
  pdfDate: string;
  outputPath: string;
  finalByteCount: number;
  producer: string;
  conformance: string;
};

/**
 * Computes a deterministic 32-char lowercase hex MD5 trailer `/ID`.
 *
 * @param params - Seed inputs describing the stamped output file.
 * @returns 32-char hex digest.
 * @throws This function does not throw.
 */
export const computeTrailerId = (params: ComputeTrailerIdParams): string => {
  const idSeed = `${params.pdfDate}|${path.resolve(params.outputPath)}|${params.finalByteCount}|${params.producer}|${params.conformance}`;
  return createHash('md5').update(idSeed).digest('hex');
};
