/**
 * Final PDF/X-4 validator (streaming, classic xref input).
 *
 * Reads objects/streams on demand from a file handle, applies pure rules via
 * the shared resource walker, and performs document-level checks (header,
 * xref/ID, OutputIntent/ICC, XMP metadata, Info crosswalk and boxes).
 *
 * @module pdfx4/validate-pdfx4
 */

import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { SaxesParser, type SaxesAttributeNS, type SaxesTagNS } from 'saxes';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { getIccProfileId, inspectIccProfile } from '@publix/imaging';
import {
  DEFAULT_PREFIX_INITIAL_BYTES,
  DEFAULT_PREFIX_MAX_BYTES,
  isEnoentError,
  isPdfEncryptError,
  readClassicXrefStreaming,
  readExact,
  readObjectPrefix,
  readStreamDataStart,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import {
  BYTE_BOM_UTF16BE_HI,
  BYTE_BOM_UTF16BE_LO,
  BYTE_CR,
  BYTE_LF,
  tokenizePdfObjectBody,
} from '../xref-tokenizer.js';
import {
  decodePdfName,
  decodePdfTextBytes,
  getDictEntry,
  parseTokensToObject,
  UTF8_FATAL_DECODER,
} from '../pdf-object-tree.js';
import {
  MAX_UTC_YEAR,
  MIN_UTC_YEAR,
} from './pdf-strings.js';
import {
  convertPdfValueToRuleNode,
  DEFAULT_MAX_DECODED_STREAM_BYTES,
  MAX_PDF_NAME_BYTES,
  readAndDecodeStreamPayload,
  resolveRefChain,
} from './pdf-stream-decode.js';
import { validateRegistryOutputConditionIdentifier } from './stamp-pdfx4.js';
import {
  CMYK_CHANNEL_COUNT,
  GTS_PDFX_VERSION,
  ICC_REGISTRY_URL,
  INDIRECT_REF_RE,
  UUID_RE,
  type SpotColorPolicy,
} from './types.js';
import { walkPdfDocument, collectPdfPages, type PdfNodeReader } from '../pdf-resource-walker.js';
import {
  evaluateStreamRules,
  getRuleEntry,
  getRuleName,
  getRuleNumber,
  type RuleNode,
  type RuleViolation,
} from './rules.js';

const logger = createLogger('ValidatePdfx4');
const execFileAsync = promisify(execFile);

/** PDF/X-4 validation violation. */
export type Pdfx4Violation = RuleViolation;

/** Result of validating a final PDF/X-4 file. */
export type Pdfx4ValidationReport = {
  passed: boolean;
  violations: Pdfx4Violation[];
};

/**
 * Formats validation violations into a single error message.
 *
 * @param violations - Violations from {@link validatePdfx4}.
 * @returns Human-readable summary including rule IDs and locations.
 * @throws This function does not throw.
 */
export const formatPdfx4Violations = (violations: readonly Pdfx4Violation[]): string =>
  `Pdfx4 validation failed: ${violations
    .map((v) => `${v.ruleId}: ${v.message}${v.objectRef !== undefined ? ` (${v.objectRef})` : ''}`)
    .join('; ')}`;

/** Options accepted by {@link validatePdfx4}. */
export type ValidatePdfx4Options = {
  /** Run `qpdf --check` auxiliary structural check (default: `false`; hosts inject env config per AD-11). */
  qpdfCheck?: boolean;
  /** Spot-colour policy used for validation (default: convert-to-process). */
  spotColorPolicy?: SpotColorPolicy;
  /** Injectable executor for qpdf tests. */
  qpdfExecFile?: (command: string, args: string[]) => Promise<unknown>;
};

const HEADER_16 = '%PDF-1.6';
const HEADER_VERSION_BYTES = HEADER_16.length;
const HEADER_CHECK_BYTES = HEADER_VERSION_BYTES + 1;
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
/** XML whitespace pattern per XMP packet rules (`SP`, `HT`, `CR`, `LF`). */
const XML_WHITESPACE_ONLY_RE = /^[ \t\r\n]*$/;

type ExecFileError = {
  code?: unknown;
  syscall?: unknown;
  stderr?: unknown;
  stdout?: unknown;
  message?: unknown;
  killed?: unknown;
};

/**
 * Type guard checking whether an unknown caught value is an object that may carry subprocess error fields.
 *
 * @param value - Caught error value.
 * @returns True when `value` is a non-null object.
 * @throws This function does not throw.
 */
const isExecFileError = (value: unknown): value is ExecFileError =>
  typeof value === 'object' && value !== null;

type StreamingObject = {
  node: RuleNode;
  streamDataStart?: number;
  streamExtentEnd?: number;
};

type StreamingPdfReader = {
  reader: PdfNodeReader;
  getCatalog: () => Promise<RuleNode>;
  getObject: (objNum: number) => Promise<RuleNode>;
  xref: ClassicXrefInfo;
};

const MAX_OBJECT_CACHE_ENTRIES = 10_000;

/**
 * Creates a streaming PDF object/stream reader backed by a read-only file handle.
 *
 * @param handle - Open readable PDF handle.
 * @param xref - Parsed classic xref metadata.
 * @param onViolation - Callback receiving structural-limit violations discovered while parsing names.
 * @returns Streaming reader helpers.
 * @throws This function does not throw.
 */
const createStreamingPdfReader = (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  onViolation: (violation: Pdfx4Violation) => void,
): StreamingPdfReader => {
  const objectCache = new Map<number, StreamingObject>();
  const streamNodes = new WeakMap<RuleNode, StreamingObject>();
  const cacheObject = (objNum: number, value: StreamingObject): void => {
    if (objectCache.has(objNum)) {
      objectCache.delete(objNum);
    } else if (objectCache.size >= MAX_OBJECT_CACHE_ENTRIES) {
      const oldestKey = objectCache.keys().next();
      if (oldestKey.done === false) objectCache.delete(oldestKey.value);
    }
    objectCache.set(objNum, value);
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

  const parseObject = async (objNum: number): Promise<StreamingObject> => {
    const cached = objectCache.get(objNum);
    if (cached !== undefined) {
      // Refresh LRU recency order on cache hit.
      objectCache.delete(objNum);
      objectCache.set(objNum, cached);
      return cached;
    }
    if (!xref.offsets.has(objNum)) {
      const free: StreamingObject = { node: { kind: 'null', danglingRef: true } };
      cacheObject(objNum, free);
      return free;
    }
    const prefix = await readObjectPrefix(handle, xref, objNum, {
      initialChunkBytes: DEFAULT_PREFIX_INITIAL_BYTES,
      maxBytes: DEFAULT_PREFIX_MAX_BYTES,
    });
    const body = prefix.buf.subarray(prefix.bodyStart);
    const parsed = parseTokensToObject(prefix.tokens, body, 0);
    if (parsed === null) {
      throw new Error(`streaming reader: object ${objNum} has a malformed value`);
    }
    const objectRef = `${objNum} 0 R`;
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
    cacheObject(objNum, result);
    return result;
  };

  const resolveNode = async (node: RuleNode): Promise<RuleNode> => {
    if (node.kind !== 'ref') return node;
    const match = INDIRECT_REF_RE.exec(node.id);
    if (match === null) return { kind: 'null', danglingRef: true };
    const gen = Number(match[2]);
    if (gen !== 0) return { kind: 'null', danglingRef: true };
    const parsed = await parseObject(Number(match[1]));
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
const resolveNodeRefChain = async (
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
const resolveEntry = async (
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
const pdfNodeText = (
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
 *
 * @param year - Four-digit year.
 * @param month - Month (1–12).
 * @param day - Day of month (1–31).
 * @param hour - Hour (0–23).
 * @param minute - Minute (0–59).
 * @param second - Second (0–59).
 * @returns True when the timestamp represents a valid calendar date/time.
 * @throws This function does not throw.
 */
const isValidCalendarDate = (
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
 * Converts validated calendar parts and a timezone offset (in minutes east of
 * UTC) into a normalized UTC ISO string (`YYYY-MM-DDThh:mm:ssZ`).
 *
 * @param year - Four-digit year.
 * @param month - Month (1–12).
 * @param day - Day of month (1–31).
 * @param hour - Hour (0–23).
 * @param minute - Minute (0–59).
 * @param second - Second (0–59).
 * @param offsetMinutes - Timezone offset from UTC in minutes.
 * @returns Normalized UTC ISO string, or `undefined` when invalid.
 * @throws This function does not throw.
 */
const buildUtcIsoFromParts = (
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
 *
 * @param zone - Captured timezone suffix from a PDF or XMP date regex.
 * @returns Offset in minutes east of UTC, or `undefined` when out of bounds.
 * @throws This function does not throw.
 */
const parseTimezoneOffsetMinutes = (zone: string | undefined): number | undefined => {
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
 * An explicit timezone suffix is required for PDF/X-4 Info↔XMP cross-validation
 * (ISO 32000-1 §7.9.4 leaves an omitted offset with unknown UT relation).
 *
 * @param value - PDF date string.
 * @returns ISO UTC string (`YYYY-MM-DDThh:mm:ssZ`), or `undefined` if invalid.
 * @throws This function does not throw.
 */
const parsePdfDateToIso = (value: string): string | undefined => {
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
 * Parses an ISO 8601 date-time with `Z` or `±HH:MM` offset into UTC ISO string
 * (`YYYY-MM-DDThh:mm:ssZ`), enforcing strict calendar and timezone bounds.
 *
 * Intentionally stricter than full ISO 8601 / XMP Date: only the pipeline
 * §3.8 contract format (`YYYY-MM-DDThh:mm:ss(Z|±HH:MM)`) is accepted —
 * date-only, hour/minute-only, and fractional-second forms are rejected.
 *
 * @param value - Candidate XMP timestamp string.
 * @returns Normalized UTC ISO string, or `undefined` when invalid.
 * @throws This function does not throw.
 */
const parseXmpDateToIsoUtc = (value: string): string | undefined => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2})$/.exec(value);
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
 * Checks whether a string is a valid ISO 8601 timestamp (`Z` or `±HH:MM`).
 *
 * @param value - Candidate timestamp string.
 * @returns True when valid.
 * @throws This function does not throw.
 */
const isValidIsoUtcDate = (value: string): boolean =>
  parseXmpDateToIsoUtc(value) !== undefined;

type XmpProperties = {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  producer?: string;
  creatorTool?: string;
  createDate?: string;
  modifyDate?: string;
  metadataDate?: string;
  trapped?: string;
  documentId?: string;
  versionId?: string;
  renditionClass?: string;
  gtsPdfxVersion?: string;
};

const NS = {
  x: 'adobe:ns:meta/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  pdf: 'http://ns.adobe.com/pdf/1.3/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  xmpMM: 'http://ns.adobe.com/xap/1.0/mm/',
  pdfxid: 'http://www.npes.org/pdfx/ns/id/',
  pdfxForbidden: 'http://ns.adobe.com/pdfx/1.3/',
  xml: 'http://www.w3.org/XML/1998/namespace',
} as const;

const REQUIRED_PREFIX_BY_URI: ReadonlyMap<string, string> = new Map([
  [NS.x, 'x'],
  [NS.rdf, 'rdf'],
  [NS.dc, 'dc'],
  [NS.pdf, 'pdf'],
  [NS.xmp, 'xmp'],
  [NS.xmpMM, 'xmpMM'],
  [NS.pdfxid, 'pdfxid'],
]);

const REQUIRED_URI_BY_PREFIX: ReadonlyMap<string, string> = new Map(
  [...REQUIRED_PREFIX_BY_URI.entries()].map(([uri, prefix]) => [prefix, uri]),
);

const ALLOWED_XMP_URIS: ReadonlySet<string> = new Set([
  NS.x,
  NS.rdf,
  NS.dc,
  NS.pdf,
  NS.xmp,
  NS.xmpMM,
  NS.pdfxid,
  NS.xml,
]);

type XmpNode = {
  name: string;
  prefix: string;
  local: string;
  uri: string;
  attrs: SaxesAttributeNS[];
  children: XmpNode[];
  text: string;
};

/**
 * Assigns a parsed scalar XMP property onto {@link XmpProperties}.
 *
 * @param props - Target property accumulator.
 * @param uri - Namespace URI of the attribute/element.
 * @param local - Local property name.
 * @param value - Property text value.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const assignXmpProperty = (
  props: XmpProperties,
  uri: string,
  local: string,
  value: string,
): void => {
  if (uri === NS.pdf && local === 'Producer') props.producer = value;
  else if (uri === NS.pdf && local === 'Keywords') props.keywords = value;
  else if (uri === NS.xmp && local === 'CreatorTool') props.creatorTool = value;
  else if (uri === NS.xmp && local === 'CreateDate') props.createDate = value;
  else if (uri === NS.xmp && local === 'ModifyDate') props.modifyDate = value;
  else if (uri === NS.xmp && local === 'MetadataDate') props.metadataDate = value;
  else if (uri === NS.pdf && local === 'Trapped') props.trapped = value;
  else if (uri === NS.xmpMM && local === 'DocumentID') props.documentId = value;
  else if (uri === NS.xmpMM && local === 'VersionID') props.versionId = value;
  else if (uri === NS.xmpMM && local === 'RenditionClass') props.renditionClass = value;
  else if (uri === NS.pdfxid && local === 'GTS_PDFXVersion') props.gtsPdfxVersion = value;
};

/**
 * Checks whether an XMP node contains non-whitespace direct text.
 *
 * @param node - Parsed XMP container node.
 * @returns True when direct text contains non-whitespace characters.
 * @throws This function does not throw.
 */
const hasStrayText = (node: XmpNode): boolean =>
  node.text.trim().length > 0;

/**
 * Extracts a single `rdf:Alt` / `rdf:li[@xml:lang="x-default"]` value, checking
 * for illegal sibling children, stray text, and duplicate `x-default` entries.
 *
 * @param propertyNode - XMP element expected to contain an `rdf:Alt` child.
 * @param propertyName - Display name for violation messages.
 * @param addViolation - Violation reporter.
 * @returns Extracted `x-default` text value, or `undefined` when invalid.
 * @throws This function does not throw.
 */
const extractAltXDefault = (
  propertyNode: XmpNode,
  propertyName: string,
  addViolation: (message: string) => void,
): string | undefined => {
  if (hasStrayText(propertyNode)) {
    addViolation(`${propertyName} must not contain direct text outside rdf:Alt`);
  }
  const alts = propertyNode.children.filter((c) => c.uri === NS.rdf && c.local === 'Alt');
  if (alts.length !== 1 || propertyNode.children.length !== 1) {
    addViolation(`${propertyName} must contain a single rdf:Alt element`);
    return undefined;
  }
  const alt = alts[0];
  if (alt === undefined) return undefined;
  if (hasStrayText(alt)) {
    addViolation(`${propertyName} rdf:Alt must not contain direct text outside rdf:li`);
  }
  const nonLi = alt.children.filter((c) => c.uri !== NS.rdf || c.local !== 'li');
  if (nonLi.length > 0) {
    addViolation(`${propertyName} rdf:Alt must contain only rdf:li elements`);
    return undefined;
  }
  const xDefaults = alt.children.filter((li) =>
    li.attrs.some((a) => a.uri === NS.xml && a.local === 'lang' && a.value === 'x-default'),
  );
  if (xDefaults.length !== 1) {
    addViolation(`${propertyName} must contain exactly one rdf:Alt/rdf:li xml:lang="x-default"`);
    return undefined;
  }
  const xDefault = xDefaults[0];
  if (xDefault === undefined) return undefined;
  if (xDefault.children.length > 0) {
    addViolation(`${propertyName} rdf:li must not contain nested elements`);
    return undefined;
  }
  return xDefault.text;
};

/**
 * Parses and validates an XMP metadata packet against PDF/X-4 requirements.
 *
 * @param bytes - Raw uncompressed XMP packet bytes.
 * @param violations - Output list receiving any `V-XMP` violations.
 * @returns Extracted XMP property values used for Info dictionary crosswalk checks.
 * @throws This function does not throw.
 */
const validateXmpMetadata = (
  bytes: Buffer,
  violations: Pdfx4Violation[],
): XmpProperties => {
  const props: XmpProperties = {};
  const addViolation = (message: string): void => {
    violations.push({ ruleId: 'V-XMP', message, objectRef: 'Catalog/Metadata' });
  };
  let text: string;
  try {
    text = UTF8_FATAL_DECODER.decode(bytes);
  } catch {
    addViolation('XMP metadata is not valid UTF-8');
    return props;
  }
  if (text.startsWith('\uFEFF')) {
    addViolation('XMP metadata must not start with a UTF-8 BOM');
  }

  const parser = new SaxesParser({ xmlns: true });
  const parseErrorState: { error: Error | null } = { error: null };
  const rootStack: XmpNode[] = [];
  let root: XmpNode | null = null;
  let sawCommentOutsideRoot = false;
  const xpacketPis: Array<{ target: string; body: string }> = [];

  parser.on('error', (err) => {
    if (parseErrorState.error === null) parseErrorState.error = err;
  });
  parser.on('doctype', () => {
    addViolation('XMP metadata must not contain DTD or entity declarations');
  });
  parser.on('comment', () => {
    if (rootStack.length === 0) {
      sawCommentOutsideRoot = true;
    }
  });
  parser.on('processinginstruction', (pi) => {
    if (pi.target === 'xpacket') {
      xpacketPis.push({ target: pi.target, body: pi.body });
    } else {
      addViolation(`XMP metadata must not contain processing instruction <?${pi.target}?>`);
    }
  });
  parser.on('opentag', (tag: SaxesTagNS) => {
    if (tag.uri === undefined || tag.uri === '') {
      addViolation(`XMP element ${tag.name} must be namespace-qualified`);
    } else if (!ALLOWED_XMP_URIS.has(tag.uri)) {
      addViolation(`XMP element ${tag.name} uses unsupported namespace ${tag.uri}`);
    }
    if (tag.uri !== undefined && REQUIRED_PREFIX_BY_URI.has(tag.uri)) {
      const expectedPrefix = REQUIRED_PREFIX_BY_URI.get(tag.uri);
      if (tag.prefix !== expectedPrefix) {
        addViolation(`XMP namespace ${tag.uri} must use prefix ${expectedPrefix ?? ''}`);
      }
    }
    if (tag.uri === NS.pdfxid && tag.local !== 'GTS_PDFXVersion') {
      addViolation(`Unexpected pdfxid property ${tag.name}`);
    }
    const attrs: SaxesAttributeNS[] = [];
    for (const attr of Object.values(tag.attributes)) {
      // Inspect declared xmlns attributes directly so violations fire once per declaration,
      // not repeatedly on every descendant element via `tag.ns`.
      if (attr.prefix === 'xmlns' || attr.name === 'xmlns') {
        const declaredPrefix = attr.prefix === 'xmlns' ? attr.local : '';
        const boundUri = attr.value;
        if (declaredPrefix !== '') {
          const expectedUri = REQUIRED_URI_BY_PREFIX.get(declaredPrefix);
          if (expectedUri !== undefined && boundUri !== expectedUri) {
            addViolation(`XMP namespace prefix ${declaredPrefix} is bound to wrong URI ${boundUri}`);
          }
        }
        if (boundUri === NS.pdfxForbidden) {
          addViolation('XMP pdfx namespace is prohibited in PDF/X-4');
        }
        continue;
      }
      if (attr.uri === '') {
        addViolation(`XMP element ${tag.name} must not contain unqualified attribute ${attr.name}`);
        continue;
      }
      if (!ALLOWED_XMP_URIS.has(attr.uri)) {
        addViolation(`XMP attribute ${attr.name} uses unsupported namespace ${attr.uri}`);
      }
      if (REQUIRED_PREFIX_BY_URI.has(attr.uri)) {
        const expectedPrefix = REQUIRED_PREFIX_BY_URI.get(attr.uri);
        if (attr.prefix !== expectedPrefix) {
          addViolation(`XMP namespace ${attr.uri} must use prefix ${expectedPrefix ?? ''}`);
        }
      }
      if (attr.uri === NS.pdfxid && attr.local !== 'GTS_PDFXVersion') {
        addViolation(`Unexpected pdfxid property/attribute ${attr.name}`);
      }
      attrs.push(attr);
    }
    const node: XmpNode = {
      name: tag.name,
      prefix: tag.prefix ?? '',
      local: tag.local ?? '',
      uri: tag.uri ?? '',
      attrs,
      children: [],
      text: '',
    };
    const parent = rootStack[rootStack.length - 1];
    if (parent !== undefined) parent.children.push(node);
    else if (root === null) {
      root = node;
    }
    rootStack.push(node);
  });
  parser.on('text', (data) => {
    const current = rootStack[rootStack.length - 1];
    if (current !== undefined) {
      current.text += data;
    } else if (!XML_WHITESPACE_ONLY_RE.test(data)) {
      addViolation('XMP packet must contain only whitespace outside x:xmpmeta');
    }
  });
  parser.on('cdata', () => {
    addViolation('XMP metadata must not contain CDATA sections');
  });
  parser.on('closetag', () => {
    rootStack.pop();
  });
  try {
    parser.write(text).close();
  } catch (error) {
    parseErrorState.error = error instanceof Error ? error : new Error(formatErrorMessage(error));
  }

  if (parseErrorState.error !== null) {
    addViolation(`XMP XML parse error: ${parseErrorState.error.message}`);
    return props;
  }

  if (xpacketPis.length !== 2) {
    addViolation(`XMP packet must have exactly 2 xpacket processing instructions (got ${xpacketPis.length})`);
  } else {
    const beginPi = xpacketPis[0];
    const endPi = xpacketPis[1];
    const beginLiteral = `<?xpacket ${beginPi?.body ?? ''}?>`;
    const endLiteral = `<?xpacket ${endPi?.body ?? ''}?>`;
    // Pipeline §3.8 strictness: requires exact attribute order and double quotes matching `buildPdfx4XmpMetadata`.
    if (beginPi?.body !== 'begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"') {
      addViolation('XMP begin processing instruction is invalid');
    }
    if (!/^end="[wr]"$/.test(endPi?.body ?? '')) {
      addViolation('XMP end processing instruction is invalid');
    }
    for (const pi of xpacketPis) {
      if (/\bbytes=|\bencoding=/.test(pi.body)) {
        addViolation('XMP packet must not specify bytes or encoding');
      }
    }
    const trimmedEnd = text.replace(/[ \t\r\n]+$/, '');
    if (!text.startsWith(beginLiteral) || !trimmedEnd.endsWith(endLiteral)) {
      addViolation('XMP packet processing instructions must be first and last');
    } else if (sawCommentOutsideRoot) {
      addViolation('XMP packet must contain only whitespace outside x:xmpmeta');
    }
  }

  if (root === null) {
    addViolation('XMP XML has no root element');
    return props;
  }
  const rootNode: XmpNode = root;
  if (rootNode.uri !== NS.x || rootNode.local !== 'xmpmeta') {
    addViolation('XMP root element must be x:xmpmeta');
    return props;
  }
  if (hasStrayText(rootNode)) {
    addViolation('XMP x:xmpmeta must not contain direct non-whitespace text');
  }
  const rdfRoot = rootNode.children[0];
  if (rootNode.children.length !== 1 || rdfRoot === undefined || rdfRoot.uri !== NS.rdf || rdfRoot.local !== 'RDF') {
    addViolation('XMP x:xmpmeta must contain exactly one rdf:RDF child element');
    return props;
  }
  if (hasStrayText(rdfRoot)) {
    addViolation('XMP rdf:RDF must not contain direct non-whitespace text');
  }
  const nonDescriptionChildren = rdfRoot.children.filter(
    (child) => child.uri !== NS.rdf || child.local !== 'Description',
  );
  if (nonDescriptionChildren.length > 0) {
    addViolation('XMP rdf:RDF must contain only rdf:Description elements');
  }
  const descriptions = rdfRoot.children.filter(
    (child) => child.uri === NS.rdf && child.local === 'Description',
  );
  if (descriptions.length === 0) {
    addViolation('XMP rdf:Description element is missing');
    return props;
  }

  const seen = new Set<string>();
  const record = (uri: string, local: string, display: string): boolean => {
    const key = `${uri}#${local}`;
    if (seen.has(key)) {
      addViolation(`Duplicate XMP property ${display}`);
      return false;
    }
    seen.add(key);
    return true;
  };

  for (const description of descriptions) {
    if (hasStrayText(description)) {
      addViolation('XMP rdf:Description must not contain direct non-whitespace text');
    }
    const aboutAttr = description.attrs.find((attr) => attr.uri === NS.rdf && attr.local === 'about');
    if (aboutAttr === undefined || aboutAttr.value !== '') {
      addViolation('XMP rdf:Description must have rdf:about=""');
    }
    for (const attr of description.attrs) {
      if (attr.uri === NS.rdf && attr.local === 'about') continue;
      if (attr.uri === NS.dc && (attr.local === 'title' || attr.local === 'description' || attr.local === 'creator')) {
        addViolation(`XMP dc:${attr.local} must be encoded as a child element, not an attribute`);
        continue;
      }
      if (!record(attr.uri, attr.local, attr.name)) continue;
      assignXmpProperty(props, attr.uri, attr.local, attr.value);
    }
    for (const child of description.children) {
      if (!record(child.uri, child.local, child.name)) continue;
      if (child.uri === NS.dc && child.local === 'title') {
        const extracted = extractAltXDefault(child, 'dc:title', addViolation);
        if (extracted !== undefined) props.title = extracted;
        continue;
      }
      if (child.uri === NS.dc && child.local === 'description') {
        const extracted = extractAltXDefault(child, 'dc:description', addViolation);
        if (extracted !== undefined) props.subject = extracted;
        continue;
      }
      if (child.uri === NS.dc && child.local === 'creator') {
        if (hasStrayText(child)) {
          addViolation('dc:creator must not contain direct text outside rdf:Seq');
        }
        const seq = child.children[0];
        if (child.children.length !== 1 || seq === undefined || seq.uri !== NS.rdf || seq.local !== 'Seq') {
          addViolation('dc:creator must contain a single rdf:Seq element');
          continue;
        }
        if (hasStrayText(seq)) {
          addViolation('dc:creator rdf:Seq must not contain direct text outside rdf:li');
        }
        const nonLi = seq.children.filter((c) => c.uri !== NS.rdf || c.local !== 'li');
        if (nonLi.length > 0 || seq.children.length === 0) {
          addViolation('dc:creator rdf:Seq must contain at least one rdf:li element');
          continue;
        }
        const authors: string[] = [];
        let hasNested = false;
        for (const li of seq.children) {
          if (li.children.length > 0) {
            addViolation('dc:creator rdf:li must not contain nested elements');
            hasNested = true;
            break;
          }
          authors.push(li.text);
        }
        if (!hasNested) {
          props.author = authors.join(', ');
        }
        continue;
      }
      const isScalar = (child.uri === NS.pdf && (child.local === 'Producer' || child.local === 'Trapped' || child.local === 'Keywords'))
        || (child.uri === NS.xmp && (
          child.local === 'CreatorTool'
          || child.local === 'CreateDate'
          || child.local === 'ModifyDate'
          || child.local === 'MetadataDate'
        ))
        || (child.uri === NS.xmpMM && (
          child.local === 'DocumentID'
          || child.local === 'VersionID'
          || child.local === 'RenditionClass'
        ))
        || (child.uri === NS.pdfxid && child.local === 'GTS_PDFXVersion');
      if (isScalar && child.children.length > 0) {
        addViolation(`XMP scalar property ${child.name} must not contain nested elements`);
        continue;
      }
      assignXmpProperty(props, child.uri, child.local, child.text);
    }
  }

  if (props.title === undefined || props.title.trim().length === 0) addViolation('dc:title x-default value is missing or empty');
  if (props.producer === undefined || props.producer.trim().length === 0) addViolation('pdf:Producer is missing or empty');
  if (props.creatorTool === undefined || props.creatorTool.trim().length === 0) addViolation('xmp:CreatorTool is missing or empty');
  for (const [key, label] of [
    ['createDate', 'xmp:CreateDate'],
    ['modifyDate', 'xmp:ModifyDate'],
    ['metadataDate', 'xmp:MetadataDate'],
  ] as const) {
    const value = props[key];
    if (value === undefined || !isValidIsoUtcDate(value)) {
      addViolation(`${label} is missing or invalid`);
    }
  }
  const xmpModifyIso = props.modifyDate !== undefined ? parseXmpDateToIsoUtc(props.modifyDate) : undefined;
  const xmpMetaIso = props.metadataDate !== undefined ? parseXmpDateToIsoUtc(props.metadataDate) : undefined;
  if (xmpModifyIso !== undefined && xmpMetaIso !== undefined && xmpMetaIso !== xmpModifyIso) {
    addViolation('XMP xmp:MetadataDate does not match xmp:ModifyDate');
  }
  // XMP checks the ISO 15930-7 §6.9 enum (True | False); V-INFO enforces the pipeline contract (/False).
  if (props.trapped !== 'True' && props.trapped !== 'False') {
    addViolation('pdf:Trapped must be True or False');
  }
  if (props.documentId === undefined || !props.documentId.startsWith('uuid:') || !UUID_RE.test(props.documentId.slice('uuid:'.length))) {
    addViolation('xmpMM:DocumentID is missing or invalid');
  }
  if (props.versionId === undefined || props.versionId.trim().length === 0) addViolation('xmpMM:VersionID is missing or empty');
  if (props.renditionClass === undefined || props.renditionClass.trim().length === 0) addViolation('xmpMM:RenditionClass is missing or empty');
  if (props.gtsPdfxVersion !== GTS_PDFX_VERSION) addViolation(`pdfxid:GTS_PDFXVersion must be ${GTS_PDFX_VERSION}`);
  return props;
};

/**
 * Validates page box presence, positivity, and containment relationships.
 *
 * Distinguishes absent boxes from present-but-malformed boxes so a malformed
 * `/ArtBox` beside a valid `/TrimBox` is always rejected.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateBoxes = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  violations: Pdfx4Violation[],
): Promise<void> => {
  let pages: Awaited<ReturnType<typeof collectPdfPages>>;
  try {
    pages = await collectPdfPages(reader, catalog);
  } catch (error) {
    violations.push({
      ruleId: 'V-BOXES',
      message: `Cannot collect pages for box validation: ${formatErrorMessage(error)}`,
    });
    return;
  }
  if (pages.length === 0) {
    violations.push({ ruleId: 'V-BOXES', message: 'Document must contain at least one page' });
    return;
  }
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
    // ISO 32000-1 §7.3.9: explicit `null` for an optional dictionary entry is equivalent to omission.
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
};

/**
 * Validates the trailer `/ID` array structure, hex-string encoding, and minimum 16-byte entry length.
 *
 * @param xref - Parsed classic xref info.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateTrailerId = (xref: ClassicXrefInfo, violations: Pdfx4Violation[]): void => {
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
    // Enforce hex-string syntax strictly on top-level trailer dictionary key positions (plan §3.12).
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

/**
 * Validates trailer `/Info` required entries and ISO 15930-7 Table 3 XMP crosswalk.
 *
 * @param reader - Streaming PDF node reader.
 * @param infoNum - Trailer `/Info` object number (if present).
 * @param xmp - Parsed XMP properties from the document metadata stream.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateInfo = async (
  reader: PdfNodeReader,
  infoNum: number | undefined,
  xmp: XmpProperties,
  violations: Pdfx4Violation[],
): Promise<void> => {
  if (infoNum === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Trailer /Info is missing' });
    return;
  }
  let info: RuleNode;
  try {
    info = await resolveNodeRefChain(reader, { kind: 'ref', id: `${infoNum} 0 R` }, 'Trailer /Info');
  } catch (error) {
    violations.push({
      ruleId: 'V-INFO',
      message: `Info dictionary cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return;
  }
  const entries = info.kind === 'dict' ? info.entries : undefined;
  if (entries === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info dictionary is missing' });
    return;
  }
  const recordInfoError = (key: string): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({
      ruleId: 'V-INFO',
      message: `Info ${key} error: ${formatErrorMessage(error)}`,
    });
  };
  let producerError = false;
  let creationDateError = false;
  let modDateError = false;
  let trappedError = false;
  let gtsVersionError = false;
  const producer = pdfNodeText(
    await resolveEntry(reader, info, 'Producer', (e) => { producerError = true; recordInfoError('Producer')(e); }),
    (e) => { producerError = true; recordInfoError('Producer')(e); },
  );
  const creationDate = pdfNodeText(
    await resolveEntry(reader, info, 'CreationDate', (e) => { creationDateError = true; recordInfoError('CreationDate')(e); }),
    (e) => { creationDateError = true; recordInfoError('CreationDate')(e); },
  );
  const modDate = pdfNodeText(
    await resolveEntry(reader, info, 'ModDate', (e) => { modDateError = true; recordInfoError('ModDate')(e); }),
    (e) => { modDateError = true; recordInfoError('ModDate')(e); },
  );
  const trapped = getRuleName(await resolveEntry(reader, info, 'Trapped', (e) => {
    trappedError = true;
    recordInfoError('Trapped')(e);
  }));
  const gtsVersionNode = await resolveEntry(reader, info, 'GTS_PDFXVersion', (e) => {
    gtsVersionError = true;
    recordInfoError('GTS_PDFXVersion')(e);
  });
  if (
    gtsVersionNode?.kind === 'string'
    && ((gtsVersionNode.bytes[0] === BYTE_BOM_UTF16BE_HI && gtsVersionNode.bytes[1] === BYTE_BOM_UTF16BE_LO)
      || (gtsVersionNode.bytes[0] === BYTE_BOM_UTF16BE_LO && gtsVersionNode.bytes[1] === BYTE_BOM_UTF16BE_HI))
  ) {
    violations.push({ ruleId: 'V-INFO', message: 'Info GTS_PDFXVersion must be PDFDocEncoding (not Unicode)' });
  }
  const gtsVersion = pdfNodeText(gtsVersionNode, (e) => {
    gtsVersionError = true;
    recordInfoError('GTS_PDFXVersion')(e);
  });
  if (!producerError && (producer === undefined || producer.trim().length === 0)) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Producer is missing' });
  }
  if (!creationDateError && creationDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate is missing' });
  }
  if (!modDateError && modDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info ModDate is missing' });
  }
  if (!trappedError && trapped !== 'False') violations.push({ ruleId: 'V-INFO', message: 'Info Trapped must be /False' });
  if (!gtsVersionError && gtsVersion !== GTS_PDFX_VERSION) {
    violations.push({ ruleId: 'V-INFO', message: `Info GTS_PDFXVersion must be ${GTS_PDFX_VERSION}` });
  }
  if (entries.has('GTS_PDFXConformance')) {
    violations.push({ ruleId: 'V-INFO', message: 'Info must not contain GTS_PDFXConformance' });
  }
  if (producer !== undefined && xmp.producer !== undefined && producer !== xmp.producer) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Producer does not match XMP pdf:Producer' });
  }
  if (creationDate !== undefined) {
    const iso = parsePdfDateToIso(creationDate);
    const xmpCreateIso = xmp.createDate !== undefined ? parseXmpDateToIsoUtc(xmp.createDate) : undefined;
    if (iso === undefined) {
      violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate has invalid PDF date syntax' });
    } else if (xmpCreateIso !== undefined && iso !== xmpCreateIso) {
      violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate does not match XMP xmp:CreateDate' });
    }
  }
  const xmpModifyIso = xmp.modifyDate !== undefined ? parseXmpDateToIsoUtc(xmp.modifyDate) : undefined;
  if (modDate !== undefined) {
    const iso = parsePdfDateToIso(modDate);
    if (iso === undefined) {
      violations.push({ ruleId: 'V-INFO', message: 'Info ModDate has invalid PDF date syntax' });
    } else if (xmpModifyIso !== undefined && iso !== xmpModifyIso) {
      violations.push({ ruleId: 'V-INFO', message: 'Info ModDate does not match XMP xmp:ModifyDate' });
    }
  }
  if (trapped !== undefined && xmp.trapped !== undefined && trapped !== xmp.trapped) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Trapped does not match XMP pdf:Trapped' });
  }
  if (gtsVersion !== undefined && xmp.gtsPdfxVersion !== undefined && gtsVersion !== xmp.gtsPdfxVersion) {
    violations.push({ ruleId: 'V-INFO', message: 'Info GTS_PDFXVersion does not match XMP pdfxid:GTS_PDFXVersion' });
  }

  for (const [infoKey, xmpValue, xmpLabel] of [
    ['Title', xmp.title, 'dc:title'],
    ['Creator', xmp.creatorTool, 'xmp:CreatorTool'],
    ['Author', xmp.author, 'dc:creator'],
    ['Subject', xmp.subject, 'dc:description'],
    ['Keywords', xmp.keywords, 'pdf:Keywords'],
  ] as const) {
    if (!entries.has(infoKey)) continue;
    let entryError = false;
    const onEntryError = (e: unknown): void => {
      entryError = true;
      recordInfoError(infoKey)(e);
    };
    const resolved = await resolveEntry(reader, info, infoKey, onEntryError);
    if (entryError) continue;
    // ISO 32000-1 §7.3.9: explicit `null` for an optional dictionary entry is equivalent to omission.
    if (resolved === undefined || resolved.kind === 'null') continue;
    const infoValue = pdfNodeText(resolved, onEntryError);
    if (!entryError && (infoValue === undefined || xmpValue === undefined || infoValue !== xmpValue)) {
      violations.push({ ruleId: 'V-INFO', message: `Info ${infoKey} does not match XMP ${xmpLabel}` });
    }
  }
};

/**
 * Validates the catalog `/OutputIntents` entry and embedded `DestOutputProfile`.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param violations - Output violation list.
 * @returns ICC Profile ID of the output intent when valid, otherwise `undefined`.
 * @throws This function does not throw.
 */
const validateOutputIntent = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  violations: Pdfx4Violation[],
): Promise<string | undefined> => {
  let oiArrayError = false;
  const oiArray = await resolveEntry(reader, catalog, 'OutputIntents', (error) => {
    oiArrayError = true;
    violations.push({
      ruleId: 'V-CATALOG-OI',
      message: `Catalog /OutputIntents cannot be resolved: ${formatErrorMessage(error)}`,
    });
  });
  if (oiArrayError) {
    return undefined;
  }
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
  const intent = pdfxIntents[0];
  if (intent === undefined) return undefined;
  const recordOiError = (entry: string, ruleId: string = 'V-CATALOG-OI'): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({ ruleId, message: `OutputIntent /${entry}: ${formatErrorMessage(error)}` });
  };
  let identifierError = false;
  const identifier = pdfNodeText(
    await resolveEntry(reader, intent, 'OutputConditionIdentifier', (e) => {
      identifierError = true;
      recordOiError('OutputConditionIdentifier')(e);
    }),
    (e) => {
      identifierError = true;
      recordOiError('OutputConditionIdentifier')(e);
    },
  );
  if (!identifierError && (identifier === undefined || identifier.trim().length === 0)) {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputConditionIdentifier is missing or empty' });
  }
  const profileRefNode = await resolveEntry(reader, intent, 'DestOutputProfileRef', recordOiError('DestOutputProfileRef'));
  if (profileRefNode !== undefined && profileRefNode.kind !== 'null') {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'DestOutputProfileRef is prohibited (PDF/X-4p only)' });
  }
  let registryNameError = false;
  const registryNameNode = await resolveEntry(reader, intent, 'RegistryName', (e) => {
    registryNameError = true;
    recordOiError('RegistryName')(e);
  });
  if (!registryNameError) {
    const hasRegistryEntry = registryNameNode !== undefined && registryNameNode.kind !== 'null';
    if (!hasRegistryEntry) {
      let infoError = false;
      const onInfoError = (e: unknown): void => {
        infoError = true;
        recordOiError('Info')(e);
      };
      const info = pdfNodeText(
        await resolveEntry(reader, intent, 'Info', onInfoError),
        onInfoError,
      );
      if (!infoError && (info === undefined || info.trim().length === 0)) {
        violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent /Info is required when RegistryName is absent' });
      }
    } else {
      let registryTextError = false;
      const registryName = pdfNodeText(registryNameNode, (e) => {
        registryTextError = true;
        recordOiError('RegistryName')(e);
      });
      if (!registryTextError) {
        if (registryName !== ICC_REGISTRY_URL) {
          violations.push({
            ruleId: 'V-CATALOG-OI',
            message: `OutputIntent RegistryName must be ${ICC_REGISTRY_URL} (got ${registryName ?? 'invalid'})`,
          });
        } else if (identifier !== undefined && !validateRegistryOutputConditionIdentifier(identifier)) {
          violations.push({
            ruleId: 'V-CATALOG-OI',
            message: `OutputConditionIdentifier must be an ICC registry reference name (got "${identifier}")`,
          });
        }
      }
    }
  }

  const profileRef = getRuleEntry(intent, 'DestOutputProfile');
  if (profileRef === undefined) {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent DestOutputProfile is missing' });
    return undefined;
  }
  let profileNode: RuleNode;
  try {
    profileNode = await resolveNodeRefChain(reader, profileRef, 'OutputIntent /DestOutputProfile');
  } catch (error) {
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return undefined;
  }
  if (profileNode.kind !== 'stream') {
    violations.push({ ruleId: 'V-ICC', message: 'DestOutputProfile must be a stream' });
    return undefined;
  }
  violations.push(...evaluateStreamRules(profileNode, 'OutputIntent/DestOutputProfile'));
  let nError = false;
  const nNode = await resolveEntry(reader, profileNode, 'N', (e) => {
    nError = true;
    recordOiError('DestOutputProfile/N', 'V-ICC')(e);
  });
  const n = getRuleNumber(nNode);
  if (!nError && n !== CMYK_CHANNEL_COUNT) {
    const got = n !== undefined ? String(n) : (nNode !== undefined ? nNode.kind : 'missing');
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile /N must be ${CMYK_CHANNEL_COUNT} (got ${got})`,
    });
  }
  try {
    const bytes = await reader.decodeStream(profileNode);
    const info = inspectIccProfile(bytes);
    if (!info.isPdfx4CmykOutputProfile) {
      violations.push({
        ruleId: 'V-ICC',
        message: `DestOutputProfile must be a valid prtr/CMYK profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
      });
    }
    return getIccProfileId(bytes);
  } catch (error) {
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile is invalid: ${formatErrorMessage(error)}`,
    });
    return undefined;
  }
};

/**
 * Optionally runs `qpdf --check` as a secondary structural sanity check.
 *
 * @param inputPath - Absolute path of the PDF file.
 * @param options - Validation options including optional `qpdfExecFile` hook.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const runQpdfCheck = async (
  inputPath: string,
  options: ValidatePdfx4Options,
  violations: Pdfx4Violation[],
): Promise<void> => {
  const enabled = options.qpdfCheck === true;
  if (!enabled) return;
  const executor = options.qpdfExecFile
    ?? ((command: string, args: string[]): Promise<unknown> =>
      execFileAsync(command, args, { timeout: QPDF_TIMEOUT_MS, maxBuffer: QPDF_MAX_BUFFER_BYTES }));
  try {
    await executor('qpdf', ['--check', inputPath]);
  } catch (error) {
    const err = isExecFileError(error) ? error : {};
    const syscall = typeof err.syscall === 'string' ? err.syscall : undefined;
    if (isEnoentError(error) && syscall?.startsWith('spawn') === true) {
      logger.warn('qpdf is not installed; skipping PDFX4_QPDF_CHECK', { inputPath });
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
    // qpdf --check exit codes: 0 = OK, 2 = errors, 3 = succeeded with warnings.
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
 * Validates a final PDF/X-4 file without loading it wholly into memory.
 *
 * XMP contract: enforces the exact §3.8 packet wrapper emitted by
 * `buildPdfx4XmpMetadata` (`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`).
 *
 * @param inputPath - Absolute path to the stamped PDF/X-4 file.
 * @param options - Validation options (`qpdfCheck`, spot policy, qpdf executor hook).
 * @returns Validation report (`passed` only when there are zero violations).
 * @throws {Error} When `inputPath` cannot be opened or stat'd.
 */
export const validatePdfx4 = async (
  inputPath: string,
  options: ValidatePdfx4Options = {},
): Promise<Pdfx4ValidationReport> => {
  const violations: Pdfx4Violation[] = [];
  const handle = await open(inputPath, 'r');
  try {
    const { size: fileSize } = await handle.stat();
    const headerLen = Math.min(HEADER_CHECK_BYTES, fileSize);
    const header = headerLen > 0 ? await readExact(handle, headerLen, 0) : Buffer.alloc(0);
    const headerVersion = header.subarray(0, HEADER_VERSION_BYTES).toString('latin1');
    const headerEol = header[HEADER_VERSION_BYTES];
    if (headerVersion !== HEADER_16 || (headerEol !== BYTE_CR && headerEol !== BYTE_LF)) {
      violations.push({
        ruleId: 'V-HEADER',
        message: `PDF header must be %PDF-1.6 followed by EOL (got "${header.toString('latin1')}")`,
      });
    }

    let xref: ClassicXrefInfo;
    try {
      xref = await readClassicXrefStreaming(handle);
    } catch (error) {
      const message = formatErrorMessage(error);
      violations.push({ ruleId: 'V-XREF', message });
      if (isPdfEncryptError(error)) {
        violations.push({ ruleId: 'R-ENCRYPT', message: 'Encrypted PDF files are prohibited' });
      }
      return { passed: false, violations };
    }

    validateTrailerId(xref, violations);
    const streaming = createStreamingPdfReader(handle, xref, (v) => violations.push(v));
    let catalog: RuleNode;
    try {
      catalog = await streaming.getCatalog();
    } catch (error) {
      violations.push({
        ruleId: 'V-XREF',
        message: `Catalog object cannot be parsed: ${formatErrorMessage(error)}`,
      });
      return { passed: false, violations };
    }
    const catalogType = await resolveEntry(streaming.reader, catalog, 'Type');
    if (getRuleName(catalogType) !== 'Catalog') {
      violations.push({ ruleId: 'V-CATALOG-OI', message: 'Trailer /Root is not a /Catalog' });
      if (catalog.kind !== 'dict') {
        return { passed: false, violations };
      }
    }

    // V-XMP before V-INFO so Info can compare against parsed XMP values.
    let xmpProps: XmpProperties = {};
    const recordMetadataError = (entry: string): ((error: unknown) => void) => (error: unknown): void => {
      violations.push({ ruleId: 'V-XMP', message: `Catalog /Metadata${entry}: ${formatErrorMessage(error)}` });
    };
    const metadataNode = await resolveEntry(streaming.reader, catalog, 'Metadata', recordMetadataError(''));
    if (metadataNode === undefined || metadataNode.kind !== 'stream') {
      violations.push({ ruleId: 'V-XMP', message: 'Catalog /Metadata stream is missing' });
    } else {
      let metadataTypeError = false;
      const metadataType = getRuleName(await resolveEntry(streaming.reader, metadataNode, 'Type', (e) => {
        metadataTypeError = true;
        recordMetadataError('/Type')(e);
      }));
      if (!metadataTypeError && metadataType !== 'Metadata') {
        violations.push({ ruleId: 'V-XMP', message: 'Metadata /Type must be /Metadata' });
      }
      let metadataSubtypeError = false;
      const metadataSubtype = getRuleName(await resolveEntry(streaming.reader, metadataNode, 'Subtype', (e) => {
        metadataSubtypeError = true;
        recordMetadataError('/Subtype')(e);
      }));
      if (!metadataSubtypeError && metadataSubtype !== 'XML') {
        violations.push({ ruleId: 'V-XMP', message: 'Metadata /Subtype must be /XML' });
      }
      if (metadataNode.entries.has('Filter')) {
        violations.push({ ruleId: 'V-XMP', message: 'Metadata stream must not contain /Filter' });
      }
      violations.push(...evaluateStreamRules(metadataNode, 'Catalog/Metadata'));
      try {
        const bytes = await streaming.reader.decodeStream(metadataNode);
        xmpProps = validateXmpMetadata(bytes, violations);
      } catch (error) {
        violations.push({ ruleId: 'V-XMP', message: `Cannot decode XMP metadata: ${formatErrorMessage(error)}` });
      }
    }

    const outputIntentProfileId = await validateOutputIntent(streaming.reader, catalog, violations);
    await validateInfo(streaming.reader, xref.infoNum, xmpProps, violations);
    await validateBoxes(streaming.reader, catalog, violations);

    let walkResult: Awaited<ReturnType<typeof walkPdfDocument>>;
    try {
      walkResult = await walkPdfDocument(catalog, streaming.reader, {
        mode: 'final',
        ...(outputIntentProfileId !== undefined && { outputIntentProfileId }),
        spotColorPolicy: options.spotColorPolicy ?? 'convert-to-process',
      });
    } catch (error) {
      violations.push({
        ruleId: 'V-XREF',
        message: `Page tree traversal failed: ${formatErrorMessage(error)}`,
      });
      return { passed: false, violations };
    }
    violations.push(...walkResult.violations);
    for (const warning of walkResult.spotRegistry.warnings) {
      logger.warn('PDF/X-4 spot colour warning', warning);
    }

    await runQpdfCheck(inputPath, options, violations);
    return { passed: violations.length === 0, violations };
  } finally {
    await handle.close().catch((error: unknown) => {
      logger.warn('Failed to close validated PDF input handle', { inputPath, error });
    });
  }
};

