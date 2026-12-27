/**
 * pdf-lib object model adapter for the shared PDF/X-4 resource walker.
 *
 * Used by snippet lint and original artwork RGB inspection (both operate on
 * bytes loaded through pdf-lib).
 *
 * @module document-pdf/pdf-lib-node-reader
 */

import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
} from 'pdf-lib';
import { createLogger } from '@publix/core';
import { MAX_OBJECT_NESTING_DEPTH } from './xref-tokenizer.js';
import type { PdfNodeReader } from './pdf-resource-walker.js';
import { decodePdfLiteralString, decodePdfName, decodePdfNameBytes } from './pdf-object-tree.js';
import {
  DEFAULT_MAX_DECODED_STREAM_BYTES,
  MAX_PDF_NAME_BYTES,
  decodePdfRawStreamBounded,
} from './pdfx4/pdf-stream-decode.js';
import type { RuleNode } from './pdfx4/rules.js';

const logger = createLogger('PdfLibNodeReader');

type StreamMapping = WeakMap<RuleNode, PDFStream>;

/** Optional hooks for {@link createPdfLibDocumentReader}. */
export type PdfLibReaderOptions = {
  /** Invoked whenever a dictionary key or PDF name exceeds {@link MAX_PDF_NAME_BYTES}. */
  onNameTooLong?: (name: string) => void;
  /** Invoked whenever two dictionary keys decode to the same PDF name (e.g. `/A` and `/#41`). */
  onDuplicateKey?: (key: string, rawKey: string, objectRef?: string) => void;
  /** Maximum permitted decoded stream payload size in bytes (default: {@link DEFAULT_MAX_DECODED_STREAM_BYTES}). */
  maxDecodedBytes?: number;
};

/**
 * Type guard for unsaved pdf-lib streams (e.g. `PDFContentStream`) that expose
 * `getUnencodedContents()` instead of storing raw encoded bytes.
 *
 * @param stream - Source `PDFStream` instance.
 * @returns True when `getUnencodedContents` is callable on the stream.
 * @throws This function does not throw.
 */
const hasUnencodedContents = (
  stream: PDFStream,
): stream is PDFStream & { getUnencodedContents: () => Uint8Array } =>
  'getUnencodedContents' in stream && typeof stream.getUnencodedContents === 'function';

/**
 * Returns the raw (`#XX`-escaped) string value of a `PDFName` without leading `/`.
 *
 * Note: `pdf-lib` normalizes certain escaped names inside `PDFName.of()` /
 * `PDFName.asString()`, so byte-level raw-token checks over `pdf-lib`-loaded
 * documents cannot reliably detect every original non-canonical `#XX` escape
 * (unlike the streaming validator backed by `xref-tokenizer.ts`).
 *
 * @param name - pdf-lib name object.
 * @returns Raw name token text.
 * @throws This function does not throw.
 */
const rawNameText = (name: PDFName): string => {
  const raw = name.asString();
  return raw.startsWith('/') ? raw.slice(1) : raw;
};

/**
 * Checks raw PDF name byte length against {@link MAX_PDF_NAME_BYTES}.
 *
 * @param raw - Raw escaped name text without leading slash.
 * @param onNameTooLong - Optional violation callback.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkNameByteLength = (raw: string, onNameTooLong?: (name: string) => void): void => {
  if (onNameTooLong === undefined) return;
  const byteLength = decodePdfNameBytes(raw).length;
  if (byteLength > MAX_PDF_NAME_BYTES) {
    onNameTooLong(raw);
  }
};

/**
 * Decodes a `pdf-lib` `PDFString` using {@link decodePdfLiteralString} to
 * bypass `pdf-lib@1.17.1`'s buggy `PDFString.asBytes()` implementation (which
 * checks `CharCodes.Backspace` instead of `BackSlash` and drops only `\r` on
 * `\\\r\n` line continuations).
 *
 * @param str - `pdf-lib` literal string object.
 * @returns Losslessly decoded raw bytes.
 * @throws {Error} When the raw literal string syntax is malformed.
 */
const decodePdfStringObject = (str: PDFString): Buffer => {
  const raw = str.asString();
  const wrapped = Buffer.from(`(${raw})`, 'latin1');
  const decoded = decodePdfLiteralString(wrapped, 0, wrapped.length);
  if (decoded === null) {
    throw new Error('pdfLibReader: malformed PDFString literal');
  }
  return decoded;
};

/**
 * Converts dictionary entries of a `PDFDict` or `PDFStream.dict` into normalized
 * `RuleNode` maps while warning on duplicate decoded keys (e.g. `/A` and `/#41`).
 *
 * @param dict - Source pdf-lib dictionary.
 * @param streamMap - Reverse mapping for lazy stream decoding.
 * @param childOptions - Optional name-limit and duplicate-key callbacks plus object reference.
 * @param depth - Child nesting depth.
 * @param ancestors - Active ancestor set for cycle detection.
 * @returns Normalized `entries` and `rawKeys` maps.
 * @throws {Error} When a nested entry exceeds depth limits or cycles.
 */
const convertDictEntries = (
  dict: PDFDict,
  streamMap: StreamMapping,
  childOptions: {
    onNameTooLong?: (name: string) => void;
    onDuplicateKey?: (key: string, rawKey: string, objectRef?: string) => void;
    streamId?: string;
  },
  depth: number,
  ancestors: WeakSet<PDFObject>,
): { entries: Map<string, RuleNode>; rawKeys: Map<string, string> } => {
  const entries = new Map<string, RuleNode>();
  const rawKeys = new Map<string, string>();
  for (const [key, value] of dict.entries()) {
    const rawKey = rawNameText(key);
    checkNameByteLength(rawKey, childOptions.onNameTooLong);
    const decodedKey = decodePdfName(rawKey);
    if (entries.has(decodedKey)) {
      logger.warn('Duplicate decoded dictionary key in pdf-lib object', {
        key: decodedKey,
        rawKey,
        ...(childOptions.streamId !== undefined && { objectRef: childOptions.streamId }),
      });
      childOptions.onDuplicateKey?.(decodedKey, rawKey, childOptions.streamId);
    }
    rawKeys.set(decodedKey, rawKey);
    entries.set(decodedKey, convertObject(value, streamMap, childOptions, depth, ancestors));
  }
  return { entries, rawKeys };
};

/**
 * Converts a pdf-lib object tree node into the shared {@link RuleNode} model.
 *
 * Uses enter/exit backtracking on `ancestors` so shared DAG nodes remain
 * valid while true ancestor reference cycles are rejected.
 *
 * @param obj - Source pdf-lib object (or undefined).
 * @param streamMap - Reverse mapping for lazy stream decoding.
 * @param options - Optional name-limit callback, duplicate-key callback, and indirect object ID (`streamId`).
 * @param depth - Current nesting depth.
 * @param ancestors - Active ancestor set for cycle detection.
 * @returns Equivalent {@link RuleNode}.
 * @throws {Error} When nesting exceeds {@link MAX_OBJECT_NESTING_DEPTH} or a cycle is detected.
 */
const convertObject = (
  obj: PDFObject | undefined,
  streamMap: StreamMapping,
  options: {
    onNameTooLong?: (name: string) => void;
    onDuplicateKey?: (key: string, rawKey: string, objectRef?: string) => void;
    streamId?: string;
  } = {},
  depth = 0,
  ancestors: WeakSet<PDFObject> = new WeakSet(),
): RuleNode => {
  const { onNameTooLong, onDuplicateKey, streamId } = options;
  if (obj === undefined) return { kind: 'null' };
  if (obj instanceof PDFRef) return { kind: 'ref', id: obj.toString() };
  if (obj instanceof PDFName) {
    const raw = rawNameText(obj);
    checkNameByteLength(raw, onNameTooLong);
    return { kind: 'name', value: decodePdfName(raw), raw };
  }
  if (obj instanceof PDFNumber) return { kind: 'number', value: obj.asNumber() };
  if (obj instanceof PDFBool) return { kind: 'boolean', value: obj.asBoolean() };
  if (obj === PDFNull) return { kind: 'null' };
  if (obj instanceof PDFString) return { kind: 'string', bytes: decodePdfStringObject(obj) };
  if (obj instanceof PDFHexString) return { kind: 'string', bytes: Buffer.from(obj.asBytes()) };

  if (depth > MAX_OBJECT_NESTING_DEPTH) {
    throw new Error(`pdfLibReader: PDF object nesting depth exceeds ${MAX_OBJECT_NESTING_DEPTH}`);
  }
  if (ancestors.has(obj)) {
    throw new Error('pdfLibReader: cyclic PDF object structure detected');
  }

  const dictChildOptions = {
    ...(onNameTooLong !== undefined && { onNameTooLong }),
    ...(onDuplicateKey !== undefined && { onDuplicateKey }),
    ...(streamId !== undefined && { streamId }),
  };
  if (obj instanceof PDFArray) {
    ancestors.add(obj);
    try {
      return {
        kind: 'array',
        items: obj.asArray().map((item) => convertObject(item, streamMap, dictChildOptions, depth + 1, ancestors)),
      };
    } finally {
      ancestors.delete(obj);
    }
  }
  if (obj instanceof PDFStream) {
    ancestors.add(obj);
    try {
      const { entries, rawKeys } = convertDictEntries(obj.dict, streamMap, dictChildOptions, depth + 1, ancestors);
      const node: Extract<RuleNode, { kind: 'stream' }> = {
        kind: 'stream',
        entries,
        ...(rawKeys.size > 0 && { rawKeys }),
        ...(streamId !== undefined && { id: streamId }),
      };
      streamMap.set(node, obj);
      return node;
    } finally {
      ancestors.delete(obj);
    }
  }
  if (obj instanceof PDFDict) {
    ancestors.add(obj);
    try {
      const { entries, rawKeys } = convertDictEntries(obj, streamMap, dictChildOptions, depth + 1, ancestors);
      return { kind: 'dict', entries, ...(rawKeys.size > 0 && { rawKeys }) };
    } finally {
      ancestors.delete(obj);
    }
  }
  throw new Error(`Unsupported PDFObject type: ${obj.constructor?.name ?? typeof obj}`);
};

/**
 * Enforces the decoded stream byte-length limit uniformly across all stream paths.
 *
 * @param bytes - Decoded or raw stream bytes.
 * @param maxDecodedBytes - Maximum permitted byte length.
 * @returns Nothing.
 * @throws {Error} When `bytes.byteLength` exceeds `maxDecodedBytes`.
 */
const assertMaxDecodedBytes = (bytes: Uint8Array, maxDecodedBytes: number): void => {
  if (bytes.byteLength > maxDecodedBytes) {
    throw new Error(`pdfLibReader: decoded stream size (${bytes.byteLength}) exceeded limit (${maxDecodedBytes})`);
  }
};

/**
 * Creates a walker reader and resolved catalog node from a pdf-lib document.
 *
 * Limitation: `pdf-lib` normalizes PDF name tokens in `PDFName.asString()`, so
 * raw `#XX` name-encoding diagnostics run through this adapter reflect
 * `pdf-lib`'s normalized form rather than the original file bytes.
 *
 * @param pdfDoc - Loaded pdf-lib document.
 * @param options - Optional callbacks (e.g. `onNameTooLong` for eager checks).
 * @returns Catalog node and {@link PdfNodeReader}.
 * @throws {Error} When catalog conversion exceeds depth limits or encounters a cycle.
 */
export const createPdfLibDocumentReader = (
  pdfDoc: PDFDocument,
  options: PdfLibReaderOptions = {},
): { catalog: RuleNode; reader: PdfNodeReader } => {
  const { onNameTooLong, onDuplicateKey, maxDecodedBytes = DEFAULT_MAX_DECODED_STREAM_BYTES } = options;
  const streamMap: StreamMapping = new WeakMap();
  const refCache = new Map<string, RuleNode>();

  const convertRefTarget = (refId: string): RuleNode => {
    const cached = refCache.get(refId);
    if (cached !== undefined) return cached;
    const match = /^(\d+) (\d+) R$/.exec(refId);
    if (match === null) return { kind: 'null', danglingRef: true };
    const objNum = Number(match[1]);
    const genNum = Number(match[2]);
    if (objNum < 1 || !Number.isSafeInteger(objNum) || !Number.isSafeInteger(genNum)) {
      return { kind: 'null', danglingRef: true };
    }
    const ref = PDFRef.of(objNum, genNum);
    const target = pdfDoc.context.lookup(ref);
    if (target === undefined) {
      const dangling: RuleNode = { kind: 'null', danglingRef: true };
      refCache.set(refId, dangling);
      return dangling;
    }
    const converted = convertObject(target, streamMap, {
      ...(onNameTooLong !== undefined && { onNameTooLong }),
      ...(onDuplicateKey !== undefined && { onDuplicateKey }),
      streamId: refId,
    });
    refCache.set(refId, converted);
    return converted;
  };

  const reader: PdfNodeReader = {
    resolve: async (node: RuleNode): Promise<RuleNode> => {
      if (node.kind !== 'ref') return node;
      return convertRefTarget(node.id);
    },
    decodeStream: async (node: Extract<RuleNode, { kind: 'stream' }>): Promise<Buffer> => {
      if (node.decodedBytes !== undefined) {
        assertMaxDecodedBytes(node.decodedBytes, maxDecodedBytes);
        return node.decodedBytes;
      }
      const original = streamMap.get(node);
      if (original === undefined) {
        throw new Error('pdfLibReader: unknown stream node');
      }
      if (original instanceof PDFRawStream) {
        const decoded = decodePdfRawStreamBounded(original, maxDecodedBytes);
        return Buffer.from(decoded);
      }
      if (hasUnencodedContents(original)) {
        const unencoded = original.getUnencodedContents();
        assertMaxDecodedBytes(unencoded, maxDecodedBytes);
        return Buffer.from(unencoded);
      }
      if (node.entries.has('Filter')) {
        throw new Error(`pdfLibReader: cannot decode filtered PDFStream subclass ${original.constructor.name}`);
      }
      const contents = original.getContents();
      if (!(contents instanceof Uint8Array)) {
        throw new Error(`pdfLibReader: unsupported PDFStream subclass ${original.constructor.name}`);
      }
      assertMaxDecodedBytes(contents, maxDecodedBytes);
      return Buffer.from(contents);
    },
    readRawStream: async (node: Extract<RuleNode, { kind: 'stream' }>): Promise<Buffer> => {
      const original = streamMap.get(node);
      if (original === undefined) {
        throw new Error('pdfLibReader: unknown stream node');
      }
      if (original instanceof PDFRawStream) {
        return Buffer.from(original.contents);
      }
      if (hasUnencodedContents(original)) {
        return Buffer.from(original.getUnencodedContents());
      }
      const contents = original.getContents();
      if (contents instanceof Uint8Array) return Buffer.from(contents);
      throw new Error(`pdfLibReader: unsupported raw stream subclass ${original.constructor.name}`);
    },
  };

  const catalog = convertObject(
    pdfDoc.catalog,
    streamMap,
    {
      ...(onNameTooLong !== undefined && { onNameTooLong }),
      ...(onDuplicateKey !== undefined && { onDuplicateKey }),
    },
  );
  return { catalog, reader };
};
