/**
 * Shared pdf-lib helpers for decoding raw PDF stream payloads.
 *
 * The streaming validator and the ICC deduplicator both need to decode stream
 * bytes with pdf-lib's `decodePDFRawStream` (Filter/DecodeParms handling),
 * so the object-model converters and the decode step live in one place.
 *
 * @module pdfx4/pdf-stream-decode
 */

import type { FileHandle } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { formatErrorMessage } from '@publix/dto';
import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
  type PDFObject,
} from 'pdf-lib';
import {
  assertStreamEndBoundary,
  readExact,
  STREAM_END_SCAN_BYTES,
} from '../classic-xref-reader.js';
import { isPdfDelimiterCode } from '../xref-tokenizer.js';
import {
  decodePdfNameBytes,
  getPdfDictKeyCollisions,
  getPdfDictRawKey,
  getPdfNameRaw,
  type PdfValue,
} from '../pdf-object-tree.js';
import type { RuleNode } from './rules.js';

const BYTE_HASH = 0x23;
const PDF_NAME_REGULAR_MIN = 0x21;
const PDF_NAME_REGULAR_MAX = 0x7e;

/**
 * Escapes a decoded PDF name string using `#XX` hex notation for any byte
 * outside printable non-delimiter ASCII (`0x21`–`0x7E`, excluding `#` and
 * PDF delimiters per ISO 32000-1 §7.3.5).
 *
 * @param name - Decoded PDF name string.
 * @returns Escaped PDF name token text (without leading slash).
 * @throws This function does not throw.
 */
const escapePdfNameForPdfLib = (name: string): string => {
  const bytes = Buffer.from(name, 'utf8');
  let out = '';
  for (const byte of bytes) {
    if (
      byte < PDF_NAME_REGULAR_MIN
      || byte > PDF_NAME_REGULAR_MAX
      || byte === BYTE_HASH
      || isPdfDelimiterCode(byte)
    ) {
      out += `#${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
};

/** PDF Reference 1.6 Appendix C.1 maximum name length in bytes. */
export const MAX_PDF_NAME_BYTES = 127;
/** Maximum recursion depth when resolving nested indirect references. */
export const MAX_INDIRECT_REF_DEPTH = 32;
/** Shared mutable node-visit budget guarding against exponential DAG expansion. */
export const MAX_DEEP_RESOLVE_NODES = 50_000;
/** Default upper bound on decoded PDF stream payload bytes (64 MiB). */
export const DEFAULT_MAX_DECODED_STREAM_BYTES = 64 * 1024 * 1024;
/** Upper bound multiplier for encoded stream `/Length` (covers ASCIIHex 2x / ASCII85 1.25x expansion). */
const MAX_ENCODED_STREAM_MULTIPLIER = 2;
/** Maximum consecutive incremental `readBlock()` calls with no buffer growth before aborting. */
const MAX_DECODE_STALL_ITERATIONS = 16;

/** Mutable visit budget shared across a recursive resolution or conversion traversal. */
export type ResolveBudget = {
  remaining: number;
};

/** Options for {@link resolveRefChain}. */
export type ResolveRefChainOptions<TNode> = {
  getRefId: (value: TNode) => string | undefined;
  resolve: (refId: string, value: TNode) => Promise<TNode | undefined>;
  label: string;
  isDangling?: (value: TNode) => boolean;
  allowDangling?: boolean;
  onVisit?: (refId: string) => void;
};

/**
 * Decrements a shared traversal budget and throws once exhausted so diamond
 * DAGs cannot trigger exponential expansion ("billion laughs" DoS).
 *
 * @param budget - Shared mutable budget.
 * @param context - Operation label included in the error message.
 * @returns Nothing when budget remains.
 * @throws {Error} When the visit budget is exhausted.
 */
const consumeResolveBudget = (budget: ResolveBudget, context: string): void => {
  budget.remaining--;
  if (budget.remaining < 0) {
    throw new Error(`${context} exceeded node visit budget (${MAX_DEEP_RESOLVE_NODES})`);
  }
};

/**
 * Follows a chain of indirect references up to {@link MAX_INDIRECT_REF_DEPTH}
 * hops with cycle and optional dangling-reference checks.
 *
 * @param value - Starting direct value or indirect reference node.
 * @param options - Reference extraction, single-hop resolver, and strictness callbacks.
 * @returns Resolved non-reference value (or `undefined` when `allowDangling` is true and a target is absent).
 * @throws {Error} When the chain exceeds {@link MAX_INDIRECT_REF_DEPTH}, cycles,
 *   hits a dangling reference (unless `allowDangling` is true), or `resolve` throws.
 */
export const resolveRefChain = async <TNode>(
  value: TNode,
  options: ResolveRefChainOptions<TNode>,
): Promise<TNode | undefined> => {
  let current: TNode | undefined = value;
  const seen = new Set<string>();
  let depth = 0;
  while (current !== undefined) {
    const refId = options.getRefId(current);
    if (refId === undefined) break;
    if (depth++ >= MAX_INDIRECT_REF_DEPTH) {
      throw new Error(
        `indirect reference nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH}) for ${options.label}`,
      );
    }
    if (seen.has(refId)) {
      throw new Error(`cyclic ${options.label} detected at ${refId}`);
    }
    seen.add(refId);
    options.onVisit?.(refId);
    const resolved = await options.resolve(refId, current);
    if (resolved === undefined || (options.isDangling?.(resolved) === true)) {
      if (options.allowDangling === true) return undefined;
      throw new Error(`dangling indirect reference ${refId}`);
    }
    current = resolved;
  }
  return current;
};

/**
 * Checks whether an unknown error is Node's `ERR_BUFFER_TOO_LARGE` error code.
 *
 * @param error - Caught error value.
 * @returns True when `error` has `code === 'ERR_BUFFER_TOO_LARGE'`.
 * @throws This function does not throw.
 */
const isBufferTooLargeError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE';

/**
 * Returns true when a `/DecodeParms` entry is absent, `PDFNull`, an empty dict,
 * or `{ /Predictor 1 }` (no-op predictor per ISO 32000-1 Table 10).
 *
 * @param parm - Candidate `/DecodeParms` entry for a single `FlateDecode` filter.
 * @returns True when no predictor transform needs to run after `inflateSync`.
 * @throws This function does not throw.
 */
const isNoOpFlateDecodeParms = (parm: PDFObject | undefined): boolean => {
  if (parm === undefined || parm === PDFNull) return true;
  if (!(parm instanceof PDFDict)) return false;
  const entries = parm.entries();
  if (entries.length === 0) return true;
  if (entries.length === 1) {
    const firstEntry = entries[0];
    if (firstEntry === undefined) return false;
    const [key, value] = firstEntry;
    return key.decodeText() === 'Predictor' && value instanceof PDFNumber && value.asNumber() === 1;
  }
  return false;
};

type IncrementalDecodeStream = {
  eof: boolean;
  bufferLength: number;
  buffer: Uint8Array;
  readBlock: () => void;
};

/**
 * Type guard checking whether a pdf-lib decode stream exposes incremental block reading.
 *
 * @param value - Value returned by `decodePDFRawStream`.
 * @returns True when `value` implements {@link IncrementalDecodeStream}.
 * @throws This function does not throw.
 */
const isIncrementalDecodeStream = (value: unknown): value is IncrementalDecodeStream =>
  typeof value === 'object'
  && value !== null
  && 'eof' in value && typeof value.eof === 'boolean'
  && 'bufferLength' in value && typeof value.bufferLength === 'number'
  && 'buffer' in value && value.buffer instanceof Uint8Array
  && 'readBlock' in value && typeof value.readBlock === 'function';

/**
 * Recursively resolves indirect references inside a {@link RuleNode} tree with
 * cycle protection (backtracking so DAG diamond references are permitted) and
 * a shared visit budget against exponential DAG expansion.
 *
 * @param resolveRef - Single-step resolver invoked for each indirect reference node.
 * @param node - Root node to resolve.
 * @param seen - Active indirect reference ancestor chain used for cycle detection.
 * @param depth - Current recursion depth.
 * @param budget - Shared mutable visit budget (defaults to {@link MAX_DEEP_RESOLVE_NODES}).
 * @returns Node tree with no indirect references.
 * @throws {Error} When recursion exceeds {@link MAX_INDIRECT_REF_DEPTH}, the visit
 *   budget is exhausted, a cycle is found, or a dangling indirect reference is encountered.
 */
export const resolveNodeDeep = async (
  resolveRef: (node: Extract<RuleNode, { kind: 'ref' }>) => Promise<RuleNode>,
  node: RuleNode,
  seen: ReadonlySet<string> = new Set(),
  depth = 0,
  budget: ResolveBudget = { remaining: MAX_DEEP_RESOLVE_NODES },
): Promise<RuleNode> => {
  consumeResolveBudget(budget, 'indirect reference resolution');
  if (depth >= MAX_INDIRECT_REF_DEPTH) {
    throw new Error(`indirect reference nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH})`);
  }
  const nextSeen = new Set(seen);
  let current = node;
  let hops = 0;
  while (current.kind === 'ref') {
    consumeResolveBudget(budget, 'indirect reference resolution');
    if (depth + hops >= MAX_INDIRECT_REF_DEPTH) {
      throw new Error(`indirect reference nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH})`);
    }
    hops++;
    const refId = current.id;
    if (nextSeen.has(refId)) {
      throw new Error(`cyclic indirect reference detected at ${refId}`);
    }
    nextSeen.add(refId);
    const resolved = await resolveRef(current);
    if (resolved.kind === 'null' && resolved.danglingRef === true) {
      throw new Error(`dangling indirect reference ${refId}`);
    }
    current = resolved;
  }
  if (current.kind === 'array') {
    const items: RuleNode[] = [];
    for (const item of current.items) {
      items.push(await resolveNodeDeep(resolveRef, item, nextSeen, depth + hops + 1, budget));
    }
    return { kind: 'array', items };
  }
  if (current.kind === 'dict') {
    const entries = new Map<string, RuleNode>();
    for (const [key, item] of current.entries) {
      entries.set(key, await resolveNodeDeep(resolveRef, item, nextSeen, depth + hops + 1, budget));
    }
    return { kind: 'dict', entries };
  }
  return current;
};

/**
 * Converts a parsed object-tree value into the shared rule-node model.
 *
 * @param value - Parsed PDF value from `parseTokensToObject`.
 * @param onNameTooLong - Optional callback invoked for names longer than 127 bytes.
 * @param onKeyCollision - Optional callback invoked when distinct raw-byte dictionary
 *   keys collide after UTF-8/latin1 string decoding.
 * @returns Equivalent {@link RuleNode}.
 * @throws This function does not throw.
 */
export const convertPdfValueToRuleNode = (
  value: PdfValue,
  onNameTooLong?: (name: string, byteLength: number) => void,
  onKeyCollision?: (decodedKey: string, rawKeys: readonly string[]) => void,
): RuleNode => {
  switch (value.kind) {
    case 'name': {
      const raw = getPdfNameRaw(value);
      const byteLength = raw !== undefined
        ? decodePdfNameBytes(raw).length
        : Buffer.byteLength(value.value, 'utf8');
      if (byteLength > MAX_PDF_NAME_BYTES) onNameTooLong?.(raw ?? value.value, byteLength);
      return { kind: 'name', value: value.value, ...(raw !== undefined && { raw }) };
    }
    case 'num':
      return { kind: 'number', value: value.value };
    case 'bool':
      return { kind: 'boolean', value: value.value };
    case 'null':
      return { kind: 'null' };
    case 'string':
      return { kind: 'string', bytes: value.value };
    case 'ref':
      return { kind: 'ref', id: `${value.target} ${value.gen} R` };
    case 'array':
      return {
        kind: 'array',
        items: value.items.map((item) => convertPdfValueToRuleNode(item, onNameTooLong, onKeyCollision)),
      };
    case 'dict': {
      const entries = new Map<string, RuleNode>();
      const rawKeys = new Map<string, string>();
      const collisions = getPdfDictKeyCollisions(value.entries);
      for (const collision of collisions) {
        onKeyCollision?.(collision.decodedKey, [collision.previousRaw, collision.currentRaw]);
      }
      for (const [key, item] of value.entries) {
        const rawKey = getPdfDictRawKey(value.entries, key);
        if (rawKey !== undefined) rawKeys.set(key, rawKey);
        const keyByteLength = rawKey !== undefined
          ? decodePdfNameBytes(rawKey).length
          : Buffer.byteLength(key, 'utf8');
        if (keyByteLength > MAX_PDF_NAME_BYTES) onNameTooLong?.(rawKey ?? key, keyByteLength);
        entries.set(key, convertPdfValueToRuleNode(item, onNameTooLong, onKeyCollision));
      }
      return { kind: 'dict', entries, ...(rawKeys.size > 0 && { rawKeys }) };
    }
  }
};

/**
 * Converts a rule-node value into a pdf-lib object (used for stream decoding).
 *
 * Raw byte strings are encoded directly as hex (`PDFHexString.of`) so bytes
 * are never altered into UTF-16BE with a BOM. Name nodes pass their `#XX`-escaped
 * `raw` text when available so `PDFName.of` decodes escapes exactly once (note:
 * pdf-lib stores name bytes as latin1). Nested indirect references are resolved
 * via `resolveRef` when provided, or rejected with an Error so refs never
 * silently degrade into `PDFNull`. A shared visit budget guards against
 * exponential DAG expansion.
 *
 * @param value - Rule-node value to convert.
 * @param ctx - Target pdf-lib context.
 * @param resolveRef - Optional synchronous resolver for indirect reference nodes.
 * @param seenRefs - Cycle guard tracking visited reference IDs.
 * @param depth - Current nesting/indirection recursion depth.
 * @param budget - Shared mutable visit budget (defaults to {@link MAX_DEEP_RESOLVE_NODES}).
 * @returns Equivalent pdf-lib object.
 * @throws {Error} When nesting exceeds {@link MAX_INDIRECT_REF_DEPTH}, the visit
 *   budget is exhausted, or an unresolved/cyclic indirect reference is encountered.
 */
export const convertRuleNodeToPdfObject = (
  value: RuleNode,
  ctx: PDFContext,
  resolveRef?: (ref: Extract<RuleNode, { kind: 'ref' }>) => RuleNode,
  seenRefs: ReadonlySet<string> = new Set(),
  depth = 0,
  budget: ResolveBudget = { remaining: MAX_DEEP_RESOLVE_NODES },
): PDFObject => {
  consumeResolveBudget(budget, 'PDF object conversion');
  if (value.kind === 'name') return PDFName.of(value.raw ?? escapePdfNameForPdfLib(value.value));
  if (value.kind === 'number') return PDFNumber.of(value.value);
  if (value.kind === 'boolean') return value.value ? PDFBool.True : PDFBool.False;
  if (value.kind === 'null') return PDFNull;
  if (value.kind === 'string') return PDFHexString.of(Buffer.from(value.bytes).toString('hex'));
  if (value.kind === 'array') {
    if (depth >= MAX_INDIRECT_REF_DEPTH) {
      throw new Error(`PDF object conversion nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH})`);
    }
    const array = PDFArray.withContext(ctx);
    for (const item of value.items) {
      array.push(convertRuleNodeToPdfObject(item, ctx, resolveRef, seenRefs, depth + 1, budget));
    }
    return array;
  }
  if (value.kind === 'dict') {
    if (depth >= MAX_INDIRECT_REF_DEPTH) {
      throw new Error(`PDF object conversion nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH})`);
    }
    const dict = PDFDict.withContext(ctx);
    for (const [key, item] of value.entries) {
      const rawKey = value.rawKeys?.get(key) ?? escapePdfNameForPdfLib(key);
      dict.set(PDFName.of(rawKey), convertRuleNodeToPdfObject(item, ctx, resolveRef, seenRefs, depth + 1, budget));
    }
    return dict;
  }
  if (value.kind === 'ref') {
    if (depth >= MAX_INDIRECT_REF_DEPTH) {
      throw new Error(`PDF object conversion nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH})`);
    }
    if (resolveRef === undefined) {
      throw new Error(`Cannot convert unresolved indirect reference ${value.id} to pdf-lib object`);
    }
    if (seenRefs.has(value.id)) {
      throw new Error(`Cyclic indirect reference detected while converting ${value.id}`);
    }
    const nextSeen = new Set(seenRefs);
    nextSeen.add(value.id);
    const resolved = resolveRef(value);
    return convertRuleNodeToPdfObject(resolved, ctx, resolveRef, nextSeen, depth + 1, budget);
  }
  throw new Error(`Cannot convert stream node ${value.id ?? '<anonymous>'} into stream Filter/DecodeParms object`);
};

/**
 * Computes the Paeth predictor byte per PNG specification §9.4 / ISO 32000-1 §7.4.4.4.
 *
 * @param a - Left byte.
 * @param b - Above byte.
 * @param c - Upper-left byte.
 * @returns Predicted byte value.
 * @throws This function does not throw.
 */
const paethPredictor = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
};

/**
 * Applies a PNG (10–15) or 8-bit TIFF (2) predictor after bounded Flate inflation.
 *
 * @param data - Already-bounded inflated bytes.
 * @param parm - `/DecodeParms` dictionary for the `FlateDecode` stage.
 * @param maxDecodedBytes - Maximum permitted decoded payload size in bytes.
 * @returns Unpredicted bytes, or `null` when an unsupported predictor/BPC should fall back to pdf-lib.
 * @throws {Error} When predictor parameters are invalid or output exceeds `maxDecodedBytes`.
 */
const applyFlatePredictorBounded = (
  data: Uint8Array,
  parm: PDFObject | undefined,
  maxDecodedBytes: number,
): Uint8Array | null => {
  if (isNoOpFlateDecodeParms(parm)) return data;
  if (!(parm instanceof PDFDict)) return null;
  const predictorObj = parm.lookup(PDFName.of('Predictor'));
  const predictor = predictorObj instanceof PDFNumber ? predictorObj.asNumber() : 1;
  if (predictor === 1) return data;
  const colorsObj = parm.lookup(PDFName.of('Colors'));
  const bpcObj = parm.lookup(PDFName.of('BitsPerComponent'));
  const colsObj = parm.lookup(PDFName.of('Columns'));
  const colors = colorsObj instanceof PDFNumber ? colorsObj.asNumber() : 1;
  const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
  const columns = colsObj instanceof PDFNumber ? colsObj.asNumber() : 1;
  if (
    !Number.isInteger(colors) || colors <= 0
    || !Number.isInteger(bpc) || bpc <= 0
    || !Number.isInteger(columns) || columns <= 0
  ) {
    throw new Error(`Invalid FlateDecode /DecodeParms (Colors=${colors}, BitsPerComponent=${bpc}, Columns=${columns})`);
  }
  const bytesPerPixel = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) {
    if (bpc !== 8) return null;
    if (data.byteLength > maxDecodedBytes) {
      throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
    }
    const out = new Uint8Array(data.byteLength);
    out.set(data);
    for (let rowStart = 0; rowStart < out.byteLength; rowStart += rowBytes) {
      const rowEnd = Math.min(rowStart + rowBytes, out.byteLength);
      for (let i = rowStart + bytesPerPixel; i < rowEnd; i++) {
        out[i] = ((out[i] ?? 0) + (out[i - bytesPerPixel] ?? 0)) & 0xff;
      }
    }
    return out;
  }
  if (predictor < 10 || predictor > 15) return null;
  const stride = rowBytes + 1;
  const rowCount = Math.ceil(data.byteLength / stride);
  const maxOut = rowCount * rowBytes;
  if (maxOut > maxDecodedBytes + rowBytes) {
    throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
  }
  const chunks: Uint8Array[] = [];
  let prevRow = new Uint8Array(rowBytes);
  let totalOut = 0;
  for (let offset = 0; offset < data.byteLength; offset += stride) {
    const filterType = data[offset] ?? 0;
    const rawLen = Math.min(rowBytes, data.byteLength - offset - 1);
    if (rawLen <= 0) break;
    totalOut += rawLen;
    if (totalOut > maxDecodedBytes) {
      throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
    }
    const outRow = new Uint8Array(rawLen);
    for (let i = 0; i < rawLen; i++) {
      const raw = data[offset + 1 + i] ?? 0;
      const left = i >= bytesPerPixel ? (outRow[i - bytesPerPixel] ?? 0) : 0;
      const up = prevRow[i] ?? 0;
      const upLeft = i >= bytesPerPixel ? (prevRow[i - bytesPerPixel] ?? 0) : 0;
      switch (filterType) {
        case 0:
          outRow[i] = raw;
          break;
        case 1:
          outRow[i] = (raw + left) & 0xff;
          break;
        case 2:
          outRow[i] = (raw + up) & 0xff;
          break;
        case 3:
          outRow[i] = (raw + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          outRow[i] = (raw + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG predictor filter type: ${filterType}`);
      }
    }
    chunks.push(outRow);
    if (rawLen === rowBytes) {
      prevRow = outRow;
    } else {
      prevRow = new Uint8Array(rowBytes);
      prevRow.set(outRow);
    }
  }
  const merged = new Uint8Array(totalOut);
  let cursor = 0;
  for (const chunk of chunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return merged;
};

/**
 * Extracts normalized filter names and aligned `/DecodeParms` entries from a raw stream.
 *
 * @param stream - Raw pdf-lib stream.
 * @returns Aligned filter names and parms, or `null` when `/Filter` is missing/malformed.
 * @throws This function does not throw.
 */
const getFilterPipeline = (
  stream: PDFRawStream,
): { filters: string[]; parms: Array<PDFObject | undefined> } | null => {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  const decodeParms = stream.dict.lookup(PDFName.of('DecodeParms'));
  if (filter instanceof PDFName) {
    return { filters: [filter.decodeText()], parms: [decodeParms] };
  }
  if (filter instanceof PDFArray) {
    const filters: string[] = [];
    const parms: Array<PDFObject | undefined> = [];
    const parmsArray = decodeParms instanceof PDFArray ? decodeParms : undefined;
    for (let i = 0; i < filter.size(); i++) {
      const entry = filter.lookup(i);
      if (!(entry instanceof PDFName)) return null;
      filters.push(entry.decodeText());
      parms.push(parmsArray !== undefined && i < parmsArray.size() ? parmsArray.lookup(i) : undefined);
    }
    return filters.length > 0 ? { filters, parms } : null;
  }
  return null;
};

/**
 * Decodes a single non-Flate PDF stream stage via pdf-lib with incremental size bounds.
 *
 * @param stream - Raw pdf-lib stream for a single filter stage.
 * @param maxDecodedBytes - Maximum permitted output size in bytes.
 * @returns Decoded bytes for the stage.
 * @throws {Error} When decoding fails, stalls, or exceeds `maxDecodedBytes`.
 */
const decodeSingleStageWithPdfLib = (
  stream: PDFRawStream,
  maxDecodedBytes: number,
): Uint8Array => {
  const decodedStream = decodePDFRawStream(stream);
  if (isIncrementalDecodeStream(decodedStream)) {
    let stallIterations = 0;
    while (!decodedStream.eof) {
      const prevLen = decodedStream.bufferLength;
      decodedStream.readBlock();
      if (decodedStream.bufferLength > maxDecodedBytes) {
        throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
      }
      if (!decodedStream.eof && decodedStream.bufferLength === prevLen) {
        stallIterations++;
        if (stallIterations >= MAX_DECODE_STALL_ITERATIONS) {
          throw new Error(
            `Decoded PDF stream made no forward progress after ${MAX_DECODE_STALL_ITERATIONS} iterations`,
          );
        }
      } else {
        stallIterations = 0;
      }
    }
    return new Uint8Array(decodedStream.buffer.subarray(0, decodedStream.bufferLength));
  }
  const decoded = decodedStream.decode();
  if (decoded.byteLength > maxDecodedBytes) {
    throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
  }
  return new Uint8Array(decoded);
};

/**
 * Decodes a pdf-lib {@link PDFRawStream} while enforcing an upper bound on
 * decoded output size so decompression bombs fail fast.
 *
 * Every `FlateDecode` (or `Fl`) stage — including multi-filter chains and
 * `/DecodeParms` predictors — uses Node's native `zlib.inflateSync` with
 * `maxOutputLength` so decompression stops immediately at the limit before
 * buffering an unbounded bomb.
 *
 * @param stream - Raw pdf-lib stream object to decode.
 * @param maxDecodedBytes - Maximum permitted decoded payload size in bytes (default: 64 MiB).
 * @returns Decoded payload bytes.
 * @throws {Error} When `maxDecodedBytes` is invalid, decoding fails, or decoded
 *   bytes exceed `maxDecodedBytes`.
 */
export const decodePdfRawStreamBounded = (
  stream: PDFRawStream,
  maxDecodedBytes: number = DEFAULT_MAX_DECODED_STREAM_BYTES,
): Uint8Array => {
  if (!Number.isFinite(maxDecodedBytes) || maxDecodedBytes < 0) {
    throw new Error(`Invalid maxDecodedBytes limit: ${maxDecodedBytes}`);
  }
  const inflateLimit = maxDecodedBytes === 0 ? 1 : Math.floor(maxDecodedBytes);
  const pipeline = getFilterPipeline(stream);
  if (pipeline !== null && pipeline.filters.some((f) => f === 'FlateDecode' || f === 'Fl')) {
    let current = stream.contents;
    for (let i = 0; i < pipeline.filters.length; i++) {
      const filterName = pipeline.filters[i];
      const parm = pipeline.parms[i];
      if (filterName === 'FlateDecode' || filterName === 'Fl') {
        let inflated: Buffer;
        try {
          inflated = inflateSync(current, { maxOutputLength: inflateLimit });
        } catch (error) {
          if (isBufferTooLargeError(error)) {
            throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`, { cause: error });
          }
          throw error;
        }
        if (inflated.byteLength > maxDecodedBytes) {
          throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
        }
        const boundedInflated = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
        const unpredicted = applyFlatePredictorBounded(boundedInflated, parm, maxDecodedBytes);
        if (unpredicted !== null) {
          current = unpredicted;
        } else {
          // Bounded inflation already succeeded; apply unsupported predictor via pdf-lib on the single stage.
          const stageCtx = PDFContext.create();
          const stageDict = PDFDict.withContext(stageCtx);
          stageDict.set(PDFName.of('Filter'), PDFName.of(filterName));
          if (parm !== undefined) stageDict.set(PDFName.of('DecodeParms'), parm);
          current = decodeSingleStageWithPdfLib(PDFRawStream.of(stageDict, current), maxDecodedBytes);
        }
      } else if (filterName !== undefined) {
        const stageCtx = PDFContext.create();
        const stageDict = PDFDict.withContext(stageCtx);
        stageDict.set(PDFName.of('Filter'), PDFName.of(filterName));
        if (parm !== undefined) stageDict.set(PDFName.of('DecodeParms'), parm);
        current = decodeSingleStageWithPdfLib(PDFRawStream.of(stageDict, current), maxDecodedBytes);
      }
    }
    return current;
  }
  return decodeSingleStageWithPdfLib(stream, maxDecodedBytes);
};

/**
 * Decodes raw stream payload bytes using the declared Filter/DecodeParms.
 *
 * @param filter - Stream `/Filter` entry (name or name array), if any.
 * @param decodeParms - Stream `/DecodeParms` entry, if any.
 * @param raw - Raw (still encoded) stream payload bytes.
 * @param resolveRef - Optional synchronous resolver for nested indirect references.
 * @param maxDecodedBytes - Maximum permitted decoded payload size in bytes (default: 64 MiB).
 * @returns Decoded payload bytes (identity when no filter is declared).
 * @throws {Error} When a declared filter is unsupported, a reference cannot be resolved,
 *   or decoded bytes exceed `maxDecodedBytes`.
 */
export const decodePdfStreamBytes = (
  filter: RuleNode | undefined,
  decodeParms: RuleNode | undefined,
  raw: Uint8Array,
  resolveRef?: (ref: Extract<RuleNode, { kind: 'ref' }>) => RuleNode,
  maxDecodedBytes: number = DEFAULT_MAX_DECODED_STREAM_BYTES,
): Uint8Array => {
  if (!Number.isFinite(maxDecodedBytes) || maxDecodedBytes < 0) {
    throw new Error(`Invalid maxDecodedBytes limit: ${maxDecodedBytes}`);
  }
  let resolvedFilter = filter;
  if (resolveRef !== undefined && resolvedFilter?.kind === 'ref') {
    const seen = new Set<string>();
    let depth = 0;
    while (resolvedFilter.kind === 'ref' && depth < MAX_INDIRECT_REF_DEPTH) {
      if (seen.has(resolvedFilter.id)) {
        throw new Error(`Cyclic reference while resolving stream /Filter ${resolvedFilter.id}`);
      }
      seen.add(resolvedFilter.id);
      resolvedFilter = resolveRef(resolvedFilter);
      depth += 1;
    }
    if (resolvedFilter.kind === 'ref') {
      throw new Error(`indirect reference nesting exceeded limit (${MAX_INDIRECT_REF_DEPTH}) for stream /Filter`);
    }
  }
  if (
    resolvedFilter === undefined
    || resolvedFilter.kind === 'null'
    || (resolvedFilter.kind === 'array' && resolvedFilter.items.length === 0)
  ) {
    if (raw.byteLength > maxDecodedBytes) {
      throw new Error(`Decoded PDF stream exceeded limit (${maxDecodedBytes} bytes)`);
    }
    return raw;
  }
  const ctx = PDFContext.create();
  const dict = PDFDict.withContext(ctx);
  dict.set(PDFName.of('Filter'), convertRuleNodeToPdfObject(resolvedFilter, ctx, resolveRef));
  if (decodeParms !== undefined) {
    dict.set(PDFName.of('DecodeParms'), convertRuleNodeToPdfObject(decodeParms, ctx, resolveRef));
  }
  const stream = PDFRawStream.of(dict, raw);
  return decodePdfRawStreamBounded(stream, maxDecodedBytes);
};

/** Parameters for {@link readAndDecodeStreamPayload}. */
export type ReadAndDecodeStreamPayloadParams = {
  handle: FileHandle;
  streamDataStart: number;
  extentEnd: number;
  lengthNode: RuleNode | undefined;
  filterNode: RuleNode | undefined;
  decodeParmsNode: RuleNode | undefined;
  resolveRef: (node: Extract<RuleNode, { kind: 'ref' }>) => Promise<RuleNode>;
  label: string;
  maxDecodedBytes?: number;
};

/**
 * Reads a bounded stream payload from disk, validates its `endstream`
 * boundary, resolves indirect `/Filter` and `/DecodeParms`, and decodes it.
 *
 * Filtered streams allow an encoded read cap of `maxDecodedBytes * 2` (to
 * accommodate ASCIIHex 2x / ASCII85 1.25x expansion while bounding read memory),
 * while unfiltered streams strictly enforce `maxDecodedBytes`. The decoded
 * output is always strictly bounded by `maxDecodedBytes`.
 *
 * @param params - Stream bounds, dictionary entries, and indirect ref resolver.
 * @returns Decoded stream payload bytes.
 * @throws {Error} When `/Length` is missing/invalid/oversized/truncated, the
 *   `endstream` boundary is invalid, or stream decoding fails.
 */
export const readAndDecodeStreamPayload = async (
  params: ReadAndDecodeStreamPayloadParams,
): Promise<Buffer> => {
  const {
    handle,
    streamDataStart,
    extentEnd,
    lengthNode,
    filterNode,
    decodeParmsNode,
    resolveRef,
    label,
    maxDecodedBytes = DEFAULT_MAX_DECODED_STREAM_BYTES,
  } = params;
  if (!Number.isFinite(maxDecodedBytes) || maxDecodedBytes < 0) {
    throw new Error(`${label}: maxDecodedBytes must be a finite non-negative number`);
  }
  const resolvedLength = lengthNode === undefined ? undefined : await resolveNodeDeep(resolveRef, lengthNode);
  const length = resolvedLength?.kind === 'number' ? resolvedLength.value : undefined;
  if (length === undefined || !Number.isInteger(length) || length < 0) {
    throw new Error(`${label}: stream has no resolvable integer /Length`);
  }
  const filterResolved = filterNode === undefined ? undefined : await resolveNodeDeep(resolveRef, filterNode);
  const hasFilter = filterResolved !== undefined
    && filterResolved.kind !== 'null'
    && !(filterResolved.kind === 'array' && filterResolved.items.length === 0);
  const maxEncodedBytes = hasFilter ? maxDecodedBytes * MAX_ENCODED_STREAM_MULTIPLIER : maxDecodedBytes;
  if (length > maxEncodedBytes) {
    throw new Error(`${label}: stream length ${length} exceeds limit ${maxEncodedBytes}`);
  }
  const endPos = streamDataStart + length;
  if (endPos > extentEnd) {
    throw new Error(`${label}: stream /Length exceeds object extent (truncated)`);
  }
  const tailLen = Math.min(STREAM_END_SCAN_BYTES, extentEnd - endPos);
  const tail = tailLen > 0 ? await readExact(handle, tailLen, endPos) : Buffer.alloc(0);
  assertStreamEndBoundary(tail, label);
  const raw = await readExact(handle, length, streamDataStart);
  const parmsResolved = decodeParmsNode === undefined ? undefined : await resolveNodeDeep(resolveRef, decodeParmsNode);
  try {
    const decoded = decodePdfStreamBytes(filterResolved, parmsResolved, raw, undefined, maxDecodedBytes);
    return Buffer.from(decoded.buffer, decoded.byteOffset, decoded.byteLength);
  } catch (error) {
    throw new Error(`${label}: failed to decode stream: ${formatErrorMessage(error)}`, { cause: error });
  }
};

