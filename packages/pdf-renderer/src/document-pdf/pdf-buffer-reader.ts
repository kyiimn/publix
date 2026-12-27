/**
 * Byte-exact in-memory PDF document reader supporting classic xref tables,
 * incremental `/Prev` chains, hybrid `/XRefStm`, PDF 1.5+ xref streams
 * (`/Type /XRef`), and compressed object streams (`/Type /ObjStm`).
 *
 * Replaces `pdf-lib`-based reading in `lintPdfx4ArtworkFile` and
 * `findRgbInArtworkFile` so that all three PDF inspection paths
 * (`validatePdfx4`, `lintPdfx4ArtworkFile`, `findRgbInArtworkFile`) share the
 * exact same byte-accurate tokenizer/parser (`xref-tokenizer.ts` +
 * `pdf-object-tree.ts` + `pdf-stream-decode.ts`).
 *
 * @module document-pdf/pdf-buffer-reader
 */

import {
  PdfEncryptError,
  findLastStartxrefOffset,
  parseTrailerSection,
  parseXrefTableWithTrailerOffset,
  skipPdfWhitespace,
  skipStreamEol,
} from './classic-xref-reader.js';
import { parseObjectHeader, tokenizePdfObjectBody } from './xref-tokenizer.js';
import {
  getPdfDictDuplicates,
  parseTokensToObject,
  type PdfValue,
} from './pdf-object-tree.js';
import {
  DEFAULT_MAX_DECODED_STREAM_BYTES,
  MAX_INDIRECT_REF_DEPTH,
  convertPdfValueToRuleNode,
  decodePdfStreamBytes,
  resolveRefChain,
} from './pdfx4/pdf-stream-decode.js';
import type { PdfNodeReader } from './pdf-resource-walker.js';
import type { RuleNode } from './pdfx4/rules.js';

type RuleNodeStream = Extract<RuleNode, { kind: 'stream' }>;

const MAX_XREF_CHAIN_DEPTH = 64;
const MAX_XREF_FIELD_BYTES = 8;
const STREAM_KEYWORD = 'stream';
const ENDSTREAM_KEYWORD = 'endstream';
const ENDOBJ_KEYWORD = 'endobj';
const XREF_KEYWORD = 'xref';
const STREAM_KEYWORD_BUF = Buffer.from(STREAM_KEYWORD, 'latin1');

type XrefEntry =
  | { kind: 'offset'; offset: number; gen: number }
  | { kind: 'compressed'; objStmNum: number; index: number };

type ParsedObjectStream = {
  entries: Map<number, { offset: number; length: number }>;
  data: Buffer;
};

/** Options for {@link createPdfBufferDocumentReader}. */
export type PdfBufferReaderOptions = {
  /** Maximum permitted decoded stream payload size in bytes (default: 64 MiB). */
  maxDecodedBytes?: number;
  /** Optional callback fired for every duplicate dictionary key (including identical raw keys). */
  onDuplicateKey?: (key: string, rawKey: string, objectRef: string) => void;
  /** Optional callback fired when a PDF name exceeds {@link MAX_PDF_NAME_BYTES}. */
  onNameTooLong?: (name: string, byteLength: number, objectRef: string) => void;
};

/** Result of loading a PDF buffer through {@link createPdfBufferDocumentReader}. */
export type PdfBufferDocumentReaderResult = {
  catalog: RuleNode;
  reader: PdfNodeReader;
  rootNum: number;
};

const getDictNum = (dict: Map<string, PdfValue>, key: string): number | undefined => {
  const val = dict.get(key);
  return val?.kind === 'num' && Number.isFinite(val.value) ? val.value : undefined;
};

const getDictRef = (dict: Map<string, PdfValue>, key: string): { target: number; gen: number } | undefined => {
  const val = dict.get(key);
  return val?.kind === 'ref' ? { target: val.target, gen: val.gen } : undefined;
};

const readBigEndianUint = (buf: Buffer, offset: number, width: number): number => {
  let value = 0;
  for (let i = 0; i < width; i++) {
    value = value * 256 + (buf[offset + i] ?? 0);
  }
  return value;
};

const isAtKeyword = (buf: Buffer, offset: number, keyword: string): boolean => {
  if (offset < 0 || offset + keyword.length > buf.length) return false;
  return buf.subarray(offset, offset + keyword.length).toString('latin1') === keyword;
};

/**
 * Finds the end index of an object body starting at `bodyStart` up to the next
 * `stream` or `endobj` token at bracket/dict depth 0.
 */
const scanIndirectObject = (
  buf: Buffer,
  offset: number,
  expectedObjNum: number,
): { headerGen: number; bodyBytes: Buffer; streamStart: number | undefined; parsed: PdfValue } => {
  if (offset < 0 || offset >= buf.length) {
    throw new Error(`Object ${expectedObjNum} offset ${offset} is out of bounds`);
  }
  const headerSlice = buf.subarray(offset, Math.min(buf.length, offset + 64));
  const header = parseObjectHeader(headerSlice);
  if (header === null) {
    throw new Error(`Invalid object header at offset ${offset} for object ${expectedObjNum}`);
  }
  if (header.objNum !== expectedObjNum) {
    throw new Error(`Expected object ${expectedObjNum} at offset ${offset}, found ${header.objNum}`);
  }
  const bodyStart = skipPdfWhitespace(buf, offset + header.bodyStart);
  // Find object terminator (`endobj` or `stream` after `>>`).
  let pos = bodyStart;
  let dictDepth = 0;
  let arrayDepth = 0;
  let streamKeywordPos: number | undefined;
  let endPos = buf.length;
  while (pos < buf.length) {
    const ch = buf[pos] ?? 0;
    if (ch === 0x25) { // '%' comment
      while (pos < buf.length && buf[pos] !== 0x0a && buf[pos] !== 0x0d) pos++;
      continue;
    }
    if (ch === 0x28) { // '(' literal string
      pos++;
      let parenDepth = 1;
      while (pos < buf.length && parenDepth > 0) {
        const b = buf[pos] ?? 0;
        if (b === 0x5c) {
          pos += 2;
          continue;
        }
        if (b === 0x28) parenDepth++;
        else if (b === 0x29) parenDepth--;
        pos++;
      }
      continue;
    }
    if (ch === 0x3c && buf[pos + 1] === 0x3c) { // '<<'
      dictDepth++;
      pos += 2;
      continue;
    }
    if (ch === 0x3e && buf[pos + 1] === 0x3e) { // '>>'
      if (dictDepth > 0) dictDepth--;
      pos += 2;
      continue;
    }
    if (ch === 0x5b) { // '['
      arrayDepth++;
      pos++;
      continue;
    }
    if (ch === 0x5d) { // ']'
      if (arrayDepth > 0) arrayDepth--;
      pos++;
      continue;
    }
    if (dictDepth === 0 && arrayDepth === 0) {
      if (ch === STREAM_KEYWORD_BUF[0] && isAtKeyword(buf, pos, STREAM_KEYWORD)) {
        const after = buf[pos + STREAM_KEYWORD.length];
        if (after === 0x0a || after === 0x0d) {
          streamKeywordPos = pos;
          endPos = pos;
          break;
        }
      }
      if (ch === 0x65 && isAtKeyword(buf, pos, ENDOBJ_KEYWORD)) {
        endPos = pos;
        break;
      }
    }
    pos++;
  }

  const bodyBytes = buf.subarray(bodyStart, endPos);
  const { tokens } = tokenizePdfObjectBody(bodyBytes);
  const tree = parseTokensToObject(tokens, bodyBytes, 0);
  if (tree === null) {
    throw new Error(`Failed to parse object ${expectedObjNum} body at offset ${offset}`);
  }
  const streamStart = streamKeywordPos !== undefined ? skipStreamEol(buf, streamKeywordPos) : undefined;
  return { headerGen: 0, bodyBytes, streamStart, parsed: tree.value };
};

const collectDuplicates = (
  value: PdfValue,
  objectRef: string,
  onDuplicateKey: ((key: string, rawKey: string, objectRef: string) => void) | undefined,
): void => {
  if (onDuplicateKey === undefined) return;
  if (value.kind === 'array') {
    for (const item of value.items) collectDuplicates(item, objectRef, onDuplicateKey);
    return;
  }
  if (value.kind === 'dict') {
    for (const dup of getPdfDictDuplicates(value.entries)) {
      onDuplicateKey(dup.decodedKey, dup.currentRaw, objectRef);
    }
    for (const [, child] of value.entries) {
      collectDuplicates(child, objectRef, onDuplicateKey);
    }
  }
};

/**
 * Finds the slice end of a stream starting at `streamStart`, preferring the
 * resolved `/Length` when valid and falling back to scanning for `endstream`.
 */
const extractRawStreamBytes = (
  buf: Buffer,
  streamStart: number,
  declaredLength: number | undefined,
): Buffer => {
  if (
    declaredLength !== undefined
    && Number.isInteger(declaredLength)
    && declaredLength >= 0
    && streamStart + declaredLength <= buf.length
  ) {
    return buf.subarray(streamStart, streamStart + declaredLength);
  }
  // Fallback when /Length is missing or invalid: find nearest `endstream`
  const marker = buf.indexOf(ENDSTREAM_KEYWORD, streamStart, 'latin1');
  if (marker === -1) {
    throw new Error(`Unterminated PDF stream at offset ${streamStart}`);
  }
  let end = marker;
  if (end > streamStart && buf[end - 1] === 0x0a) end--;
  if (end > streamStart && buf[end - 1] === 0x0d) end--;
  return buf.subarray(streamStart, end);
};

/**
 * Creates a byte-exact {@link PdfNodeReader} over an in-memory PDF buffer.
 * Supports classic xref tables, incremental `/Prev` updates, hybrid `/XRefStm`,
 * PDF 1.5+ xref streams (`/Type /XRef`), and compressed object streams
 * (`/Type /ObjStm`).
 *
 * @param bytes - Complete PDF file bytes.
 * @param options - Optional decoding limits and duplicate/name-length hooks.
 * @returns Catalog node, reader adapter, and root object number.
 * @throws {PdfEncryptError} When the PDF trailer or xref stream contains `/Encrypt`.
 * @throws {Error} When xref tables, root catalog, or object streams are malformed.
 */
export const createPdfBufferDocumentReader = async (
  bytes: Uint8Array,
  options: PdfBufferReaderOptions = {},
): Promise<PdfBufferDocumentReaderResult> => {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const maxDecodedBytes = options.maxDecodedBytes ?? DEFAULT_MAX_DECODED_STREAM_BYTES;
  const entries = new Map<number, XrefEntry>();
  const visitedXrefOffsets = new Set<number>();
  let rootRef: { target: number; gen: number } | undefined;

  const parseXrefStreamAt = (xrefOffset: number): number | undefined => {
    const headerSlice = buf.subarray(xrefOffset, Math.min(buf.length, xrefOffset + 64));
    const header = parseObjectHeader(headerSlice);
    if (header === null) {
      throw new Error(`Invalid xref stream header at offset ${xrefOffset}`);
    }
    const obj = scanIndirectObject(buf, xrefOffset, header.objNum);
    if (obj.parsed.kind !== 'dict' || obj.streamStart === undefined) {
      throw new Error(`XRef object ${header.objNum} at offset ${xrefOffset} is not a stream`);
    }
    const dict = obj.parsed.entries;
    if (dict.has('Encrypt')) {
      throw new PdfEncryptError('Encrypted PDF is not allowed');
    }
    if (rootRef === undefined) {
      rootRef = getDictRef(dict, 'Root');
    }
    const wVal = dict.get('W');
    if (wVal?.kind !== 'array' || wVal.items.length !== 3) {
      throw new Error(`XRef stream ${header.objNum} has invalid /W array`);
    }
    const widths: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const item = wVal.items[i];
      if (item?.kind !== 'num' || !Number.isInteger(item.value) || item.value < 0 || item.value > MAX_XREF_FIELD_BYTES) {
        throw new Error(`XRef stream ${header.objNum} has invalid /W field width`);
      }
      widths[i] = item.value;
    }
    const entrySize = widths[0] + widths[1] + widths[2];
    if (entrySize <= 0) {
      throw new Error(`XRef stream ${header.objNum} has zero entry width`);
    }
    const size = getDictNum(dict, 'Size');
    if (size === undefined || !Number.isInteger(size) || size < 0) {
      throw new Error(`XRef stream ${header.objNum} is missing valid /Size`);
    }
    const indexVal = dict.get('Index');
    const sections: Array<[number, number]> = [];
    if (indexVal === undefined) {
      sections.push([0, size]);
    } else if (indexVal.kind === 'array' && indexVal.items.length % 2 === 0) {
      for (let i = 0; i < indexVal.items.length; i += 2) {
        const startItem = indexVal.items[i];
        const countItem = indexVal.items[i + 1];
        if (
          startItem?.kind !== 'num'
          || countItem?.kind !== 'num'
          || !Number.isInteger(startItem.value)
          || !Number.isInteger(countItem.value)
          || startItem.value < 0
          || countItem.value < 0
        ) {
          throw new Error(`XRef stream ${header.objNum} has invalid /Index entry`);
        }
        sections.push([startItem.value, countItem.value]);
      }
    } else {
      throw new Error(`XRef stream ${header.objNum} has invalid /Index array`);
    }

    const declaredLength = getDictNum(dict, 'Length');
    const rawStream = extractRawStreamBytes(buf, obj.streamStart, declaredLength);
    const streamRuleNode = convertPdfValueToRuleNode(obj.parsed);
    const streamEntries = streamRuleNode.kind === 'dict' ? streamRuleNode.entries : new Map<string, RuleNode>();
    const decoded = Buffer.from(
      decodePdfStreamBytes(
        streamEntries.get('Filter'),
        streamEntries.get('DecodeParms'),
        rawStream,
        undefined,
        maxDecodedBytes,
      ),
    );

    let cursor = 0;
    for (const [firstObj, count] of sections) {
      for (let idx = 0; idx < count; idx++) {
        if (cursor + entrySize > decoded.length) {
          throw new Error(`XRef stream ${header.objNum} truncated at object ${firstObj + idx}`);
        }
        const type = widths[0] === 0 ? 1 : readBigEndianUint(decoded, cursor, widths[0]);
        const field1 = widths[1] === 0 ? 0 : readBigEndianUint(decoded, cursor + widths[0], widths[1]);
        const field2 = widths[2] === 0 ? 0 : readBigEndianUint(decoded, cursor + widths[0] + widths[1], widths[2]);
        cursor += entrySize;
        const objNum = firstObj + idx;
        // Incremental update rule: newer xref section wins.
        if (entries.has(objNum)) continue;
        if (type === 1) {
          entries.set(objNum, { kind: 'offset', offset: field1, gen: field2 });
        } else if (type === 2) {
          entries.set(objNum, { kind: 'compressed', objStmNum: field1, index: field2 });
        }
      }
    }
    return getDictNum(dict, 'Prev');
  };

  const parseXrefAt = (xrefOffset: number): number | undefined => {
    const start = skipPdfWhitespace(buf, xrefOffset);
    if (isAtKeyword(buf, start, XREF_KEYWORD)) {
      const section = buf.subarray(start);
      const { offsets, trailerOffset } = parseXrefTableWithTrailerOffset(section, 0);
      for (const [objNum, off] of offsets) {
        if (!entries.has(objNum)) {
          entries.set(objNum, { kind: 'offset', offset: off, gen: 0 });
        }
      }
      const afterTrailer = section.subarray(trailerOffset);
      // Bound the slice to the current section's `startxref` so earlier `/Prev`
      // sections never read a later incremental update's trailer dictionary.
      const sectionStartxref = afterTrailer.indexOf('startxref', 0, 'latin1');
      const boundedTrailer = sectionStartxref >= 0
        ? afterTrailer.subarray(0, sectionStartxref)
        : afterTrailer;
      const { trailerBytes } = parseTrailerSection(boundedTrailer);
      const { tokens: trailerTokens } = tokenizePdfObjectBody(trailerBytes);
      const trailerTree = parseTokensToObject(trailerTokens, trailerBytes, 0);
      if (trailerTree === null || trailerTree.value.kind !== 'dict') {
        throw new Error(`Invalid trailer dictionary at xref offset ${xrefOffset}`);
      }
      const trailerDict = trailerTree.value.entries;
      if (trailerDict.has('Encrypt')) {
        throw new PdfEncryptError('Encrypted PDF is not allowed');
      }
      if (rootRef === undefined) {
        rootRef = getDictRef(trailerDict, 'Root');
      }
      const xrefStmOffset = getDictNum(trailerDict, 'XRefStm');
      if (xrefStmOffset !== undefined && !visitedXrefOffsets.has(xrefStmOffset)) {
        visitedXrefOffsets.add(xrefStmOffset);
        parseXrefStreamAt(xrefStmOffset);
      }
      return getDictNum(trailerDict, 'Prev');
    }
    return parseXrefStreamAt(start);
  };

  const { xrefStart: startOffset } = findLastStartxrefOffset(buf);
  let nextOffset: number | undefined = startOffset;
  let chainDepth = 0;
  while (nextOffset !== undefined) {
    if (++chainDepth > MAX_XREF_CHAIN_DEPTH) {
      throw new Error(`XRef /Prev chain exceeded maximum depth (${MAX_XREF_CHAIN_DEPTH})`);
    }
    if (visitedXrefOffsets.has(nextOffset)) {
      throw new Error(`Cyclic xref /Prev reference detected at offset ${nextOffset}`);
    }
    visitedXrefOffsets.add(nextOffset);
    nextOffset = parseXrefAt(nextOffset);
  }

  if (rootRef === undefined) {
    throw new Error('PDF trailer/xref stream is missing /Root');
  }

  const parsedCache = new Map<number, RuleNode>();
  const streamBytesCache = new WeakMap<RuleNodeStream, Buffer>();
  const objStmCache = new Map<number, ParsedObjectStream>();
  const loadingObjStm = new Set<number>();

  const toRuleNode = (value: PdfValue, objectRef: string): RuleNode => {
    collectDuplicates(value, objectRef, options.onDuplicateKey);
    return convertPdfValueToRuleNode(
      value,
      options.onNameTooLong !== undefined
        ? (name, byteLength) => options.onNameTooLong?.(name, byteLength, objectRef)
        : undefined,
    );
  };

  const resolveNumericValue = async (value: PdfValue | undefined): Promise<number | undefined> => {
    if (value === undefined) return undefined;
    if (value.kind === 'num') return Number.isFinite(value.value) ? value.value : undefined;
    if (value.kind === 'ref') {
      const target = await readObjectNode(value.target, value.gen);
      return target.kind === 'number' && Number.isFinite(target.value) ? target.value : undefined;
    }
    return undefined;
  };

  const loadObjectStream = async (objStmNum: number): Promise<ParsedObjectStream> => {
    const cached = objStmCache.get(objStmNum);
    if (cached !== undefined) return cached;
    if (loadingObjStm.has(objStmNum)) {
      throw new Error(`Cyclic /ObjStm reference involving object ${objStmNum}`);
    }
    loadingObjStm.add(objStmNum);
    try {
      const node = await readObjectNode(objStmNum, 0);
      if (node.kind !== 'stream') {
        throw new Error(`Object ${objStmNum} referenced as /ObjStm is not a stream`);
      }
      const nVal = node.entries.get('N');
      const firstVal = node.entries.get('First');
      const count = nVal?.kind === 'number' ? nVal.value : undefined;
      const first = firstVal?.kind === 'number' ? firstVal.value : undefined;
      if (count === undefined || !Number.isInteger(count) || count < 0 || first === undefined || !Number.isInteger(first) || first < 0) {
        throw new Error(`Invalid /ObjStm ${objStmNum} /N or /First`);
      }
      const decoded = await decodeStreamNode(node);
      if (first > decoded.length) {
        throw new Error(`/ObjStm ${objStmNum} /First (${first}) exceeds decoded stream length (${decoded.length})`);
      }
      const { tokens: headerTokens } = tokenizePdfObjectBody(decoded.subarray(0, first));
      const pairs: Array<{ objNum: number; relOffset: number }> = [];
      for (let i = 0; i < count; i++) {
        const numTok = headerTokens[i * 2];
        const offTok = headerTokens[i * 2 + 1];
        if (numTok?.kind !== 'num' || offTok?.kind !== 'num') {
          throw new Error(`/ObjStm ${objStmNum} header truncated at entry ${i}`);
        }
        pairs.push({ objNum: numTok.value, relOffset: offTok.value });
      }
      const sorted = [...pairs].sort((a, b) => a.relOffset - b.relOffset);
      const map = new Map<number, { offset: number; length: number }>();
      for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i]!;
        const nextOff = i + 1 < sorted.length ? sorted[i + 1]!.relOffset : decoded.length - first;
        const absStart = first + cur.relOffset;
        const len = Math.max(0, nextOff - cur.relOffset);
        if (absStart < first || absStart + len > decoded.length) {
          throw new Error(`/ObjStm ${objStmNum} entry ${cur.objNum} out of range`);
        }
        map.set(cur.objNum, { offset: absStart, length: len });
      }
      const result: ParsedObjectStream = { entries: map, data: decoded };
      objStmCache.set(objStmNum, result);
      return result;
    } finally {
      loadingObjStm.delete(objStmNum);
    }
  };

  const readObjectNode = async (objNum: number, _gen: number): Promise<RuleNode> => {
    const cached = parsedCache.get(objNum);
    if (cached !== undefined) return cached;
    const entry = entries.get(objNum);
    if (entry === undefined) {
      return { kind: 'null' };
    }
    const objectRef = `${objNum} 0 obj`;
    if (entry.kind === 'compressed') {
      const objStm = await loadObjectStream(entry.objStmNum);
      const sliceInfo = objStm.entries.get(objNum);
      if (sliceInfo === undefined) {
        return { kind: 'null' };
      }
      const bodyBytes = objStm.data.subarray(sliceInfo.offset, sliceInfo.offset + sliceInfo.length);
      const { tokens } = tokenizePdfObjectBody(bodyBytes);
      const tree = parseTokensToObject(tokens, bodyBytes, 0);
      if (tree === null) {
        throw new Error(`Failed to parse compressed object ${objNum} inside /ObjStm ${entry.objStmNum}`);
      }
      const ruleNode = toRuleNode(tree.value, objectRef);
      parsedCache.set(objNum, ruleNode);
      return ruleNode;
    }

    const scanned = scanIndirectObject(buf, entry.offset, objNum);
    if (scanned.streamStart !== undefined && scanned.parsed.kind === 'dict') {
      const ruleDict = toRuleNode(scanned.parsed, objectRef);
      if (ruleDict.kind !== 'dict') {
        throw new Error(`Stream object ${objNum} dictionary did not convert to dict`);
      }
      const lengthVal = scanned.parsed.entries.get('Length');
      const declaredLength = await resolveNumericValue(lengthVal);
      const rawBytes = extractRawStreamBytes(buf, scanned.streamStart, declaredLength);
      const streamNode: RuleNodeStream = {
        kind: 'stream',
        entries: ruleDict.entries,
        ...(ruleDict.rawKeys !== undefined && { rawKeys: ruleDict.rawKeys }),
      };
      streamBytesCache.set(streamNode, rawBytes);
      parsedCache.set(objNum, streamNode);
      return streamNode;
    }
    const ruleNode = toRuleNode(scanned.parsed, objectRef);
    parsedCache.set(objNum, ruleNode);
    return ruleNode;
  };

  const decodeStreamNode = async (node: RuleNodeStream): Promise<Buffer> => {
    const raw = streamBytesCache.get(node);
    if (raw === undefined) {
      throw new Error('Missing raw bytes for stream node');
    }
    const decoded = decodePdfStreamBytes(
      node.entries.get('Filter'),
      node.entries.get('DecodeParms'),
      raw,
      undefined,
      maxDecodedBytes,
    );
    return Buffer.from(decoded.buffer, decoded.byteOffset, decoded.byteLength);
  };

  const reader: PdfNodeReader = {
    resolve: async (node: RuleNode): Promise<RuleNode> =>
      (await resolveRefChain(node, {
        getRefId: (value) => (value.kind === 'ref' ? value.id : undefined),
        resolve: async (refId) => {
          const match = /^(\d+)\s+(\d+)\s+R$/.exec(refId);
          if (match === null) return { kind: 'null' };
          return readObjectNode(Number(match[1]), Number(match[2]));
        },
        label: `pdfBufferReader (max depth ${MAX_INDIRECT_REF_DEPTH})`,
        allowDangling: true,
      })) ?? { kind: 'null' },
    decodeStream: decodeStreamNode,
    readRawStream: async (node) => {
      const raw = streamBytesCache.get(node);
      if (raw === undefined) {
        throw new Error('pdfBufferReader: missing raw bytes for stream node');
      }
      return Buffer.from(raw);
    },
  };

  const catalog = await readObjectNode(rootRef.target, rootRef.gen);
  if (catalog.kind !== 'dict') {
    throw new Error(`Root object ${rootRef.target} is not a dictionary`);
  }
  return {
    catalog,
    reader,
    rootNum: rootRef.target,
  };
};
