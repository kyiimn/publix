/**
 * Shared streaming-reader, date, box, trailer-ID, OutputIntent, qpdf, and
 * `pdf-lib` indirect-`/Length` stream repair helpers for PDF/X validators.
 *
 * @module pdfx/validate-helpers
 */

import { execFile } from 'node:child_process';
import type { FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import {
  DEFAULT_PREFIX_INITIAL_BYTES,
  DEFAULT_PREFIX_MAX_BYTES,
  assertStreamEndBoundary,
  getObjectExtentEnd,
  isEnoentError,
  parseClassicXrefFromBuffer,
  readObjectPrefix,
  readStreamDataStart,
  skipStreamEol,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import {
  BYTE_CR,
  BYTE_LF,
  tokenizePdfObjectBody,
} from '../xref-tokenizer.js';
import {
  decodePdfName,
  decodePdfTextBytes,
  getDictEntry,
  parseTokensToObject,
} from '../pdf-object-tree.js';
import {
  MAX_UTC_YEAR,
  MIN_UTC_YEAR,
} from '../pdfx4/pdf-strings.js';
import {
  convertPdfValueToRuleNode,
  DEFAULT_MAX_DECODED_STREAM_BYTES,
  MAX_PDF_NAME_BYTES,
  readAndDecodeStreamPayload,
  resolveRefChain,
} from '../pdfx4/pdf-stream-decode.js';
import { INDIRECT_REF_RE } from '../pdfx4/types.js';
import {
  getRuleEntry,
  getRuleName,
  type RuleNode,
  type RuleViolation,
} from '../pdfx4/rules.js';
import { collectPdfPages, type PdfNodeReader } from '../pdf-resource-walker.js';

const logger = createLogger('PdfxValidate');
const execFileAsync = promisify(execFile);

const MAX_OBJECT_CACHE_ENTRIES = 10_000;
const MIN_TRAILER_ID_BYTES = 16;
const TRAILER_ID_ENTRY_COUNT = 2;
const MS_PER_MINUTE = 60_000;
const BOX_RECT_LENGTH = 4;
/** Tolerance in points when comparing PDF page box containment. */
const BOX_TOLERANCE_PT = 1e-6;
/** Safety limits for optional `qpdf --check` subprocess. */
const QPDF_TIMEOUT_MS = 30_000;
const QPDF_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
/** `qpdf --check` exit code indicating success with warnings. */
const QPDF_EXIT_WARNING = 3;
const ENDSTREAM_KEYWORD_BYTES = Buffer.from('endstream', 'latin1');
const MAX_STREAM_TAIL_CHECK_BYTES = 16;

type ExecFileError = {
  code?: unknown;
  syscall?: unknown;
  stderr?: unknown;
  stdout?: unknown;
  message?: unknown;
  killed?: unknown;
};

const isExecFileError = (value: unknown): value is ExecFileError =>
  typeof value === 'object' && value !== null;

type StreamingObject = {
  node: RuleNode;
  streamDataStart?: number;
  streamExtentEnd?: number;
};

/** Streaming reader helpers returned by {@link createStreamingPdfReader}. */
export type StreamingPdfReader = {
  reader: PdfNodeReader;
  getCatalog: () => Promise<RuleNode>;
  getObject: (objNum: number) => Promise<RuleNode>;
  xref: ClassicXrefInfo;
};

/**
 * Creates a streaming PDF object/stream reader backed by a read-only file handle.
 *
 * @param handle - Open readable PDF handle.
 * @param xref - Parsed classic xref metadata.
 * @param onViolation - Callback receiving structural-limit violations discovered while parsing names.
 * @returns Streaming reader helpers.
 * @throws This function does not throw.
 */
export const createStreamingPdfReader = (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  onViolation: (violation: RuleViolation) => void,
): StreamingPdfReader => {
  const objectCache = new Map<string, StreamingObject>();
  const streamNodes = new WeakMap<RuleNode, StreamingObject>();
  const cacheObject = (cacheKey: string, value: StreamingObject): void => {
    if (objectCache.has(cacheKey)) {
      objectCache.delete(cacheKey);
    } else if (objectCache.size >= MAX_OBJECT_CACHE_ENTRIES) {
      const oldestKey = objectCache.keys().next();
      if (oldestKey.done === false) objectCache.delete(oldestKey.value);
    }
    objectCache.set(cacheKey, value);
  };

  const createReportLongName = (objectRef: string): ((name: string, byteLength: number) => void) => (
    _name: string,
    byteLength: number,
  ): void => {
    onViolation({
      ruleId: 'R-STRUCT-LIMIT',
      message: `PDF name length in object dictionary exceeds ${MAX_PDF_NAME_BYTES} bytes (${byteLength})`,
      objectRef,
    });
  };

  const createReportKeyCollision = (objectRef: string): ((decodedKey: string, rawKeys: readonly string[]) => void) => (
    decodedKey: string,
    rawKeys: readonly string[],
  ): void => {
    onViolation({
      ruleId: 'V-XREF',
      message: `PDF dictionary key collision after decoding "${decodedKey}" from distinct raw keys (${rawKeys.join(', ')})`,
      objectRef,
    });
  };

  const parseObject = async (objNum: number, expectedGen = 0): Promise<StreamingObject> => {
    const cacheKey = `${objNum}:${expectedGen}`;
    const cached = objectCache.get(cacheKey);
    if (cached !== undefined) {
      objectCache.delete(cacheKey);
      objectCache.set(cacheKey, cached);
      return cached;
    }
    const entry = xref.entries.get(objNum);
    if (entry === undefined || entry.inUse !== true || entry.gen !== expectedGen) {
      const dangling: StreamingObject = { node: { kind: 'null', danglingRef: true } };
      cacheObject(cacheKey, dangling);
      return dangling;
    }
    const prefix = await readObjectPrefix(handle, xref, objNum, {
      initialChunkBytes: DEFAULT_PREFIX_INITIAL_BYTES,
      maxBytes: DEFAULT_PREFIX_MAX_BYTES,
      allowNonZeroGeneration: true,
      expectedGen,
    });
    const body = prefix.buf.subarray(prefix.bodyStart);
    const parsed = parseTokensToObject(prefix.tokens, body, 0);
    if (parsed === null) {
      throw new Error(`streaming reader: object ${objNum} has a malformed value`);
    }
    const objectRef = `${objNum} ${expectedGen} R`;
    const reportLongName = createReportLongName(objectRef);
    const reportKeyCollision = createReportKeyCollision(objectRef);
    let result: StreamingObject;
    if (prefix.streamStart !== undefined) {
      if (parsed.value.kind !== 'dict') {
        throw new Error(`streaming reader: stream object ${objNum} has a non-dictionary header`);
      }
      const converted = convertPdfValueToRuleNode(parsed.value, reportLongName, reportKeyCollision);
      if (converted.kind !== 'dict') {
        throw new Error(`streaming reader: stream object ${objNum} dictionary conversion failed`);
      }
      const streamDataStart = await readStreamDataStart(handle, prefix);
      result = {
        node: {
          kind: 'stream',
          entries: converted.entries,
          ...(converted.rawKeys !== undefined && { rawKeys: converted.rawKeys }),
          id: objectRef,
        },
        streamDataStart,
        streamExtentEnd: prefix.extentEnd,
      };
      streamNodes.set(result.node, result);
    } else {
      result = { node: convertPdfValueToRuleNode(parsed.value, reportLongName, reportKeyCollision) };
    }
    cacheObject(cacheKey, result);
    return result;
  };

  const resolveNode = async (node: RuleNode): Promise<RuleNode> => {
    if (node.kind !== 'ref') return node;
    const match = INDIRECT_REF_RE.exec(node.id);
    if (match === null) return { kind: 'null', danglingRef: true };
    const gen = Number(match[2]);
    const parsed = await parseObject(Number(match[1]), gen);
    return parsed.node;
  };

  const handleExtent = (meta: StreamingObject): number =>
    meta.streamExtentEnd ?? xref.xrefStart;

  const reader: PdfNodeReader = {
    resolve: resolveNode,
    decodeStream: async (node): Promise<Buffer> => {
      const meta = streamNodes.get(node);
      if (meta === undefined) {
        if (node.decodedBytes !== undefined) return node.decodedBytes;
        throw new Error('streaming reader: unknown stream node');
      }
      if (meta.streamDataStart === undefined) {
        throw new Error('streaming reader: stream has no resolvable data start');
      }
      return readAndDecodeStreamPayload({
        handle,
        streamDataStart: meta.streamDataStart,
        extentEnd: handleExtent(meta),
        lengthNode: node.entries.get('Length'),
        filterNode: node.entries.get('Filter'),
        decodeParmsNode: node.entries.get('DecodeParms'),
        resolveRef: resolveNode,
        label: `streaming reader${node.id !== undefined ? ` (${node.id})` : ''}`,
        maxDecodedBytes: DEFAULT_MAX_DECODED_STREAM_BYTES,
      });
    },
    readRawStream: async (node): Promise<Buffer> => {
      const meta = streamNodes.get(node);
      if (meta === undefined) {
        throw new Error('streaming reader: unknown stream node');
      }
      if (meta.streamDataStart === undefined) {
        throw new Error('streaming reader: stream has no resolvable data start');
      }
      return readAndDecodeStreamPayload({
        handle,
        streamDataStart: meta.streamDataStart,
        extentEnd: handleExtent(meta),
        lengthNode: node.entries.get('Length'),
        filterNode: undefined,
        decodeParmsNode: undefined,
        resolveRef: resolveNode,
        label: `streaming reader raw${node.id !== undefined ? ` (${node.id})` : ''}`,
        maxDecodedBytes: DEFAULT_MAX_DECODED_STREAM_BYTES,
      });
    },
  };

  return {
    reader,
    xref,
    getObject: async (objNum: number): Promise<RuleNode> => (await parseObject(objNum)).node,
    getCatalog: async (): Promise<RuleNode> => (await parseObject(xref.rootNum)).node,
  };
};

/**
 * Resolves a {@link RuleNode} indirect reference chain using the shared
 * {@link resolveRefChain} helper.
 *
 * @param reader - Streaming PDF node reader.
 * @param node - Starting direct value or indirect reference node.
 * @param label - Context label included in thrown error messages.
 * @returns Resolved non-reference node.
 * @throws {Error} When the chain exceeds depth limits, cycles, references a
 *   dangling object, or `reader.resolve` throws.
 */
export const resolveNodeRefChain = async (
  reader: PdfNodeReader,
  node: RuleNode,
  label: string,
): Promise<RuleNode> => {
  const resolved = await resolveRefChain(node, {
    getRefId: (value) => (value.kind === 'ref' ? value.id : undefined),
    resolve: async (_refId, refNode) => reader.resolve(refNode),
    isDangling: (value) => value.kind === 'null' && value.danglingRef === true,
    label,
  });
  if (resolved === undefined) {
    throw new Error(`dangling indirect reference for ${label}`);
  }
  return resolved;
};

/**
 * Resolves a dictionary entry via `reader`, returning `undefined` when missing
 * or unresolvable (and notifying `onError` on resolution failure).
 *
 * @param reader - Streaming PDF node reader.
 * @param node - Dictionary or stream node.
 * @param key - Entry name.
 * @param onError - Optional callback receiving the underlying resolution error.
 * @returns Resolved node, or `undefined`.
 * @throws This function does not throw.
 */
export const resolveEntry = async (
  reader: PdfNodeReader,
  node: RuleNode,
  key: string,
  onError?: (error: unknown) => void,
): Promise<RuleNode | undefined> => {
  const value = getRuleEntry(node, key);
  if (value === undefined) return undefined;
  try {
    return await resolveNodeRefChain(reader, value, `/${key}`);
  } catch (error) {
    onError?.(error);
    return undefined;
  }
};

/**
 * Decodes a PDF string node into a Unicode string.
 *
 * @param node - Node to inspect.
 * @param onError - Optional callback receiving the underlying decoding error.
 * @returns Decoded text, or `undefined` when the node is not a string or cannot be decoded.
 * @throws This function does not throw.
 */
export const pdfNodeText = (
  node: RuleNode | undefined,
  onError?: (error: unknown) => void,
): string | undefined => {
  if (node === undefined || node.kind !== 'string') return undefined;
  try {
    return decodePdfTextBytes(node.bytes);
  } catch (error) {
    onError?.(error);
    return undefined;
  }
};

/**
 * Verifies calendar and clock bounds without allowing Date rollover.
 */
export const isValidCalendarDate = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  check.setUTCHours(hour, minute, second, 0);
  return check.getUTCFullYear() === year
    && check.getUTCMonth() === month - 1
    && check.getUTCDate() === day
    && check.getUTCHours() === hour
    && check.getUTCMinutes() === minute
    && check.getUTCSeconds() === second;
};

/**
 * Converts validated calendar parts and a timezone offset (minutes east of UTC)
 * into a normalized UTC ISO string (`YYYY-MM-DDThh:mm:ssZ`).
 */
export const buildUtcIsoFromParts = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes: number,
): string | undefined => {
  if (!isValidCalendarDate(year, month, day, hour, minute, second)) return undefined;
  const base = new Date(0);
  base.setUTCFullYear(year, month - 1, day);
  base.setUTCHours(hour, minute, second, 0);
  const date = new Date(base.getTime() - offsetMinutes * MS_PER_MINUTE);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < MIN_UTC_YEAR || date.getUTCFullYear() > MAX_UTC_YEAR) {
    return undefined;
  }
  return `${date.toISOString().slice(0, 19)}Z`;
};

/**
 * Parses a timezone suffix (`Z`, `±HH'mm'`, `±HHmm`, or `±HH:MM`) into minutes
 * east of UTC, validating hour/minute bounds.
 */
export const parseTimezoneOffsetMinutes = (zone: string | undefined): number | undefined => {
  if (zone === undefined || zone === 'Z') return 0;
  const sign = zone.startsWith('-') ? -1 : 1;
  const digits = zone.slice(1).replaceAll(/[':]/g, '');
  const zoneHours = Number(digits.slice(0, 2));
  const zoneMinutes = Number(digits.slice(2, 4));
  if (zoneHours > 23 || zoneMinutes > 59) return undefined;
  return sign * (zoneHours * 60 + zoneMinutes);
};

/**
 * Parses a PDF date string (`D:YYYYMMDDHHmmSS(Z|±HH'mm'|±HHmm)`) into ISO UTC.
 *
 * @param value - PDF date string.
 * @returns ISO UTC string (`YYYY-MM-DDThh:mm:ssZ`), or `undefined` if invalid.
 * @throws This function does not throw.
 */
export const parsePdfDateToIso = (value: string): string | undefined => {
  const match = /^D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(Z|[+-]\d{2}'\d{2}'|[+-]\d{4})$/.exec(value);
  if (match === null) return undefined;
  const offsetMinutes = parseTimezoneOffsetMinutes(match[7]);
  if (offsetMinutes === undefined) return undefined;
  return buildUtcIsoFromParts(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    offsetMinutes,
  );
};

/**
 * Resolves the catalog `/OutputIntents` array, validates `/S` and `/Type`
 * (when present) on every `GTS_PDFX` intent, and enforces exactly one
 * `GTS_PDFX` output intent.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param violations - Output violation list.
 * @returns The first `GTS_PDFX` output intent dictionary node, or `undefined`.
 * @throws This function does not throw.
 */
export const resolveGtsPdfxOutputIntent = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  violations: RuleViolation[],
): Promise<RuleNode | undefined> => {
  let oiArrayError = false;
  const oiArray = await resolveEntry(reader, catalog, 'OutputIntents', (error) => {
    oiArrayError = true;
    violations.push({
      ruleId: 'V-CATALOG-OI',
      message: `Catalog /OutputIntents cannot be resolved: ${formatErrorMessage(error)}`,
    });
  });
  if (oiArrayError) return undefined;
  if (oiArray === undefined || oiArray.kind !== 'array') {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'Catalog /OutputIntents array is missing' });
    return undefined;
  }
  const pdfxIntents: RuleNode[] = [];
  for (const item of oiArray.items) {
    let intent: RuleNode;
    try {
      intent = await resolveNodeRefChain(reader, item, 'Catalog /OutputIntents entry');
    } catch (error) {
      violations.push({
        ruleId: 'V-CATALOG-OI',
        message: `Catalog /OutputIntents entry cannot be resolved: ${formatErrorMessage(error)}`,
      });
      continue;
    }
    if (intent.kind !== 'dict') {
      violations.push({
        ruleId: 'V-CATALOG-OI',
        message: `Catalog /OutputIntents entry must be a dictionary (got ${intent.kind})`,
      });
      continue;
    }
    const sNode = await resolveEntry(reader, intent, 'S', (error) => {
      violations.push({
        ruleId: 'V-CATALOG-OI',
        message: `OutputIntent /S: ${formatErrorMessage(error)}`,
      });
    });
    if (getRuleName(sNode) === 'GTS_PDFX') {
      let typeError = false;
      const typeNode = await resolveEntry(reader, intent, 'Type', (error) => {
        typeError = true;
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: `OutputIntent /Type: ${formatErrorMessage(error)}`,
        });
      });
      if (!typeError && typeNode !== undefined && typeNode.kind !== 'null' && getRuleName(typeNode) !== 'OutputIntent') {
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: 'OutputIntent /Type must be /OutputIntent when present',
        });
      }
      pdfxIntents.push(intent);
    }
  }
  if (pdfxIntents.length !== 1) {
    violations.push({
      ruleId: 'V-CATALOG-OI',
      message: `Catalog /OutputIntents must contain exactly one GTS_PDFX output intent (got ${pdfxIntents.length})`,
    });
    if (pdfxIntents.length === 0) return undefined;
  }
  return pdfxIntents[0];
};

/**
 * Validates page box presence, positivity, and containment relationships.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param violations - Output violation list.
 * @returns Whether every page in the document defines a BleedBox.
 * @throws This function does not throw.
 */
export const validateBoxes = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  violations: RuleViolation[],
): Promise<{ allPagesHaveBleedBox: boolean }> => {
  let pages: Awaited<ReturnType<typeof collectPdfPages>>;
  try {
    pages = await collectPdfPages(reader, catalog);
  } catch (error) {
    violations.push({
      ruleId: 'V-BOXES',
      message: `Cannot collect pages for box validation: ${formatErrorMessage(error)}`,
    });
    return { allPagesHaveBleedBox: false };
  }
  if (pages.length === 0) {
    violations.push({ ruleId: 'V-BOXES', message: 'Document must contain at least one page' });
    return { allPagesHaveBleedBox: false };
  }
  let validBleedBoxPages = 0;
  const parseResolvedBox = async (
    name: string,
    resolved: RuleNode,
    loc: string,
  ): Promise<[number, number, number, number] | null> => {
    if (resolved.kind !== 'array' || resolved.items.length !== BOX_RECT_LENGTH) {
      violations.push({ ruleId: 'V-BOXES', message: `${name} must be an array of four numbers`, objectRef: loc });
      return null;
    }
    const nums: number[] = [];
    for (const item of resolved.items) {
      let v: RuleNode;
      try {
        v = await resolveNodeRefChain(reader, item, `${name} entry`);
      } catch (error) {
        violations.push({
          ruleId: 'V-BOXES',
          message: `${name} contains an unresolvable entry: ${formatErrorMessage(error)}`,
          objectRef: loc,
        });
        return null;
      }
      if (v.kind !== 'number' || !Number.isFinite(v.value)) {
        violations.push({ ruleId: 'V-BOXES', message: `${name} entries must be finite numbers`, objectRef: loc });
        return null;
      }
      nums.push(v.value);
    }
    return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
  };
  const parseBox = async (
    name: string,
    node: RuleNode | undefined,
    loc: string,
  ): Promise<[number, number, number, number] | null> => {
    if (node === undefined) return null;
    let resolved: RuleNode;
    try {
      resolved = await resolveNodeRefChain(reader, node, name);
    } catch (error) {
      violations.push({
        ruleId: 'V-BOXES',
        message: `${name} cannot be resolved: ${formatErrorMessage(error)}`,
        objectRef: loc,
      });
      return null;
    }
    return parseResolvedBox(name, resolved, loc);
  };
  const contains = (
    outer: [number, number, number, number],
    inner: [number, number, number, number],
  ): boolean =>
    inner[0] >= outer[0] - BOX_TOLERANCE_PT
    && inner[1] >= outer[1] - BOX_TOLERANCE_PT
    && inner[2] <= outer[2] + BOX_TOLERANCE_PT
    && inner[3] <= outer[3] + BOX_TOLERANCE_PT;
  const normalizeBox = (box: [number, number, number, number]): [number, number, number, number] => [
    Math.min(box[0], box[2]),
    Math.min(box[1], box[3]),
    Math.max(box[0], box[2]),
    Math.max(box[1], box[3]),
  ];
  const isDegenerateBox = (box: [number, number, number, number]): boolean =>
    box[2] - box[0] <= BOX_TOLERANCE_PT || box[3] - box[1] <= BOX_TOLERANCE_PT;

  for (const page of pages) {
    const loc = page.location;
    const mediaNode = page.effectiveEntries.get('MediaBox');
    if (mediaNode === undefined) {
      violations.push({ ruleId: 'V-BOXES', message: 'Page MediaBox is missing or invalid', objectRef: loc });
      continue;
    }
    const rawMedia = await parseBox('MediaBox', mediaNode, loc);
    if (rawMedia === null) continue;
    const media = normalizeBox(rawMedia);
    if (isDegenerateBox(media)) {
      violations.push({ ruleId: 'V-BOXES', message: 'Page MediaBox must have positive width and height', objectRef: loc });
      continue;
    }
    const resolveOptionalBoxNode = async (
      name: string,
      node: RuleNode | undefined,
    ): Promise<RuleNode | undefined | 'error'> => {
      if (node === undefined) return undefined;
      try {
        const resolved = await resolveNodeRefChain(reader, node, name);
        return resolved.kind === 'null' ? undefined : resolved;
      } catch (error) {
        violations.push({
          ruleId: 'V-BOXES',
          message: `${name} cannot be resolved: ${formatErrorMessage(error)}`,
          objectRef: loc,
        });
        return 'error';
      }
    };
    const parseOptionalNormalized = async (
      name: string,
      resolved: RuleNode | undefined | 'error',
    ): Promise<[number, number, number, number] | null> => {
      if (resolved === undefined || resolved === 'error') return null;
      const raw = await parseResolvedBox(name, resolved, loc);
      if (raw === null) return null;
      const box = normalizeBox(raw);
      if (isDegenerateBox(box)) {
        violations.push({ ruleId: 'V-BOXES', message: `${name} must have positive width and height`, objectRef: loc });
        return null;
      }
      return box;
    };
    const trimResolved = await resolveOptionalBoxNode('TrimBox', getRuleEntry(page.page, 'TrimBox'));
    const artResolved = await resolveOptionalBoxNode('ArtBox', getRuleEntry(page.page, 'ArtBox'));
    const bleedResolved = await resolveOptionalBoxNode('BleedBox', getRuleEntry(page.page, 'BleedBox'));
    const cropResolved = await resolveOptionalBoxNode('CropBox', page.effectiveEntries.get('CropBox'));
    const trim = await parseOptionalNormalized('TrimBox', trimResolved);
    const art = await parseOptionalNormalized('ArtBox', artResolved);
    const bleed = await parseOptionalNormalized('BleedBox', bleedResolved);
    if (bleed !== null) validBleedBoxPages += 1;
    const crop = await parseOptionalNormalized('CropBox', cropResolved);
    if (trimResolved !== 'error' && artResolved !== 'error' && (trimResolved === undefined) === (artResolved === undefined)) {
      violations.push({ ruleId: 'V-BOXES', message: 'Page must have exactly one of TrimBox or ArtBox', objectRef: loc });
    }
    for (const [name, box] of [
      ['TrimBox', trim],
      ['ArtBox', art],
      ['BleedBox', bleed],
      ['CropBox', crop],
    ] as const) {
      if (box !== null && !contains(media, box)) {
        violations.push({ ruleId: 'V-BOXES', message: `${name} must be contained by MediaBox`, objectRef: loc });
      }
    }
    const trimOrArt = trim ?? art;
    if (crop !== null) {
      if (bleed !== null && !contains(crop, bleed)) {
        violations.push({ ruleId: 'V-BOXES', message: 'CropBox must contain BleedBox', objectRef: loc });
      }
      if (trimOrArt !== null && !contains(crop, trimOrArt)) {
        violations.push({ ruleId: 'V-BOXES', message: 'CropBox must contain TrimBox/ArtBox', objectRef: loc });
      }
    }
    if (bleed !== null && trimOrArt !== null && !contains(bleed, trimOrArt)) {
      violations.push({ ruleId: 'V-BOXES', message: 'BleedBox must contain TrimBox/ArtBox', objectRef: loc });
    }
  }
  return { allPagesHaveBleedBox: validBleedBoxPages === pages.length };
};

/**
 * Validates the trailer `/ID` array structure, hex-string encoding, and minimum 16-byte entry length.
 *
 * @param xref - Parsed classic xref info.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
export const validateTrailerId = (xref: ClassicXrefInfo, violations: RuleViolation[]): void => {
  try {
    const { tokens } = tokenizePdfObjectBody(xref.trailerBytes);
    const parsed = parseTokensToObject(tokens, xref.trailerBytes, 0);
    if (parsed === null || parsed.value.kind !== 'dict') {
      violations.push({ ruleId: 'V-ID', message: 'Trailer dictionary is malformed' });
      return;
    }
    const id = getDictEntry(parsed.value, 'ID');
    if (id?.kind !== 'array' || id.items.length !== TRAILER_ID_ENTRY_COUNT) {
      violations.push({ ruleId: 'V-ID', message: 'Trailer /ID must be an array of two strings' });
      return;
    }
    let depth = 0;
    let arrayDepth = 0;
    let expectingKey = false;
    let idCount = 0;
    let idItemsAreHex = true;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === undefined) break;
      if (tok.kind === 'punct' && tok.text === '<<') {
        depth++;
        if (depth === 1) expectingKey = true;
        continue;
      }
      if (tok.kind === 'punct' && tok.text === '>>') {
        depth--;
        if (depth === 0) break;
        if (depth === 1 && arrayDepth === 0) expectingKey = true;
        continue;
      }
      if (tok.kind === 'punct' && tok.text === '[') {
        arrayDepth++;
        continue;
      }
      if (tok.kind === 'punct' && tok.text === ']') {
        arrayDepth--;
        if (depth === 1 && arrayDepth === 0) expectingKey = true;
        continue;
      }
      if (depth !== 1 || arrayDepth !== 0) continue;
      if (expectingKey) {
        if (tok.kind === 'name' && decodePdfName(tok.text) === 'ID') {
          idCount++;
          const openArr = tokens[i + 1];
          const first = tokens[i + 2];
          const second = tokens[i + 3];
          const closeArr = tokens[i + 4];
          const entryIsHex = openArr?.kind === 'punct' && openArr.text === '['
            && first?.kind === 'hexstring'
            && second?.kind === 'hexstring'
            && closeArr?.kind === 'punct' && closeArr.text === ']';
          idItemsAreHex = idItemsAreHex && entryIsHex;
        }
        expectingKey = false;
      } else {
        const next1 = tokens[i + 1];
        const next2 = tokens[i + 2];
        if (tok.kind === 'num' && next1?.kind === 'num' && next2?.kind === 'keyword' && next2.text === 'R') {
          i += 2;
        }
        expectingKey = true;
      }
    }
    if (idCount > 1) {
      violations.push({ ruleId: 'V-ID', message: 'Trailer contains duplicate /ID entries' });
    }
    if (idCount === 0 || !idItemsAreHex) {
      violations.push({ ruleId: 'V-ID', message: 'Trailer /ID entries must be hex strings' });
      return;
    }
    for (const item of id.items) {
      if (item.kind !== 'string' || item.value.length < MIN_TRAILER_ID_BYTES) {
        violations.push({ ruleId: 'V-ID', message: `Trailer /ID entries must each be at least ${MIN_TRAILER_ID_BYTES} bytes` });
        return;
      }
    }
  } catch (error) {
    violations.push({ ruleId: 'V-ID', message: `Trailer parse failed: ${formatErrorMessage(error)}` });
  }
};

/** Options accepted by {@link runQpdfCheck}. */
export type QpdfCheckOptions = {
  qpdfCheck?: boolean;
  qpdfExecFile?: (command: string, args: string[]) => Promise<unknown>;
  envName?: 'PDFX4_QPDF_CHECK' | 'PDFX1A_QPDF_CHECK';
};

/**
 * Optionally runs `qpdf --check` as a secondary structural sanity check.
 *
 * @param inputPath - Absolute path of the PDF file.
 * @param options - Validation options including optional `qpdfExecFile` hook and `envName` label.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
export const runQpdfCheck = async (
  inputPath: string,
  options: QpdfCheckOptions,
  violations: RuleViolation[],
): Promise<void> => {
  const enabled = options.qpdfCheck === true;
  if (!enabled) return;
  const envName = options.envName ?? 'PDFX4_QPDF_CHECK';
  const executor = options.qpdfExecFile
    ?? ((command: string, args: string[]): Promise<unknown> =>
      execFileAsync(command, args, { timeout: QPDF_TIMEOUT_MS, maxBuffer: QPDF_MAX_BUFFER_BYTES }));
  try {
    await executor('qpdf', ['--check', inputPath]);
  } catch (error) {
    const err = isExecFileError(error) ? error : {};
    const syscall = typeof err.syscall === 'string' ? err.syscall : undefined;
    if (isEnoentError(error) && syscall?.startsWith('spawn') === true) {
      logger.warn(`qpdf is not installed; skipping ${envName}`, { inputPath });
      return;
    }
    if (err.killed === true) {
      violations.push({
        ruleId: 'V-QPDF-CHECK',
        message: `qpdf --check timed out after ${QPDF_TIMEOUT_MS}ms`,
      });
      return;
    }
    const detailCandidates: unknown[] = [err.stderr, err.stdout, err.message, formatErrorMessage(error)];
    const detail = detailCandidates
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.trim() ?? '';
    if (err.code === QPDF_EXIT_WARNING) {
      logger.warn('qpdf --check completed with warnings', { inputPath, detail });
      return;
    }
    violations.push({
      ruleId: 'V-QPDF-CHECK',
      message: `qpdf --check failed: ${detail}`,
    });
  }
};

/**
 * Finds the start offset of the indirect object `<objNum> <gen> obj` in raw PDF bytes.
 */
const findIndirectObjectOffset = (source: Buffer, objNum: number, gen: number): number => {
  const header = `${objNum} ${gen} obj`;
  let searchFrom = 0;
  while (searchFrom < source.length) {
    const idx = source.indexOf(header, searchFrom, 'latin1');
    if (idx < 0) return -1;
    const before = idx > 0 ? source[idx - 1] : BYTE_LF;
    const after = source[idx + header.length];
    const validBefore = before === BYTE_LF || before === BYTE_CR || before === 0x20 || before === 0x09;
    const validAfter = after === BYTE_LF || after === BYTE_CR || after === 0x20 || after === 0x09 || after === 0x3c;
    if (validBefore && validAfter) return idx + header.length;
    searchFrom = idx + 1;
  }
  return -1;
};

/**
 * Repairs `PDFRawStream` entries inside a `pdf-lib` document that were truncated
 * by `pdf-lib@1.17.1`'s `findEndOfStreamFallback` bug when `/Length` is an
 * indirect reference and the payload ends with `\r` (or `\n`) directly before
 * `endstream`.
 *
 * When `/Length` resolves to an exact integer and `endstream` immediately
 * follows `dataStart + declaredLength`, replaces the truncated stream with exact
 * `/Length` bytes from `sourceBytes` via `pdfDoc.context.assign`.
 *
 * @param pdfDoc - Loaded `pdf-lib` document.
 * @param sourceBytes - Original PDF bytes passed to `PDFDocument.load`.
 * @returns Number of streams repaired.
 * @throws This function does not throw.
 */
export const repairIndirectLengthStreamsForPdfLib = (
  pdfDoc: PDFDocument,
  sourceBytes: Uint8Array,
): number => {
  const candidates: Array<{ ref: PDFRef; obj: PDFRawStream; declaredLength: number }> = [];
  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const rawLength = obj.dict.get(PDFName.of('Length'));
    if (!(rawLength instanceof PDFRef)) continue;
    const resolvedLength = pdfDoc.context.lookup(rawLength);
    if (!(resolvedLength instanceof PDFNumber)) continue;
    const declaredLength = resolvedLength.asNumber();
    if (!Number.isInteger(declaredLength) || declaredLength < 0) continue;
    if (obj.contents.byteLength >= declaredLength) continue;
    candidates.push({ ref, obj, declaredLength });
  }
  if (candidates.length === 0) return 0;

  const source = Buffer.from(sourceBytes.buffer, sourceBytes.byteOffset, sourceBytes.byteLength);
  let xref: ClassicXrefInfo | undefined;
  try {
    xref = parseClassicXrefFromBuffer(source);
  } catch {
    xref = undefined;
  }

  let repaired = 0;
  for (const { ref, obj, declaredLength } of candidates) {
    const xrefOffset = ref.generationNumber === 0 ? xref?.offsets.get(ref.objectNumber) : undefined;
    const extentEnd = xref !== undefined && xrefOffset !== undefined
      ? getObjectExtentEnd(xref, ref.objectNumber)
      : source.length;
    const objBodyStart = xrefOffset !== undefined
      ? findIndirectObjectOffset(source.subarray(xrefOffset, extentEnd), ref.objectNumber, ref.generationNumber)
      : findIndirectObjectOffset(source, ref.objectNumber, ref.generationNumber);
    if (objBodyStart < 0) continue;
    const absBodyStart = xrefOffset !== undefined ? xrefOffset + objBodyStart : objBodyStart;

    let streamStart: number | undefined;
    try {
      streamStart = tokenizePdfObjectBody(source.subarray(absBodyStart, extentEnd)).streamStart;
    } catch {
      continue;
    }
    if (streamStart === undefined) continue;
    const streamKwPos = absBodyStart + streamStart;
    let dataStart: number;
    try {
      dataStart = skipStreamEol(source, streamKwPos);
    } catch {
      continue;
    }
    const endPos = dataStart + declaredLength;
    if (endPos > extentEnd || endPos + ENDSTREAM_KEYWORD_BYTES.length > source.length) continue;
    const tail = source.subarray(endPos, Math.min(source.length, endPos + MAX_STREAM_TAIL_CHECK_BYTES));
    try {
      assertStreamEndBoundary(tail, `${ref.objectNumber} ${ref.generationNumber} R`);
    } catch {
      continue;
    }
    const exactPayload = new Uint8Array(source.subarray(dataStart, endPos));
    pdfDoc.context.assign(ref, PDFRawStream.of(obj.dict, exactPayload));
    repaired++;
  }
  return repaired;
};
