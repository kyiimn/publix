/**
 * Classic cross-reference table reader shared by the chunk merger, PDF/X-4
 * stamper, ICC deduplicator, and the final validator.
 *
 * The input contract for all consumers is a single classic `xref` table (no
 * xref stream, no `/Prev`, no `/XRefStm`, no `/Encrypt`) where every in-use
 * object has generation 0 — the shape produced by pdf-lib
 * `save({ useObjectStreams: false })` and `mergePdfs`.
 *
 * @module classic-xref-reader
 */

import { randomUUID } from 'node:crypto';
import { open, rename, stat } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '@publix/core';
import {
  BYTE_CR,
  BYTE_LF,
  isPdfWhitespaceCode,
  parseObjectHeader,
  tokenizePdfObjectBody,
  type PdfToken,
} from './xref-tokenizer.js';
import { parseTokensToObject } from './pdf-object-tree.js';
import { quietUnlinkAsync } from './utils.js';

const logger = createLogger('ClassicXrefReader');

/** Tail window used to locate the trailing `startxref` keyword. */
const STARTXREF_TAIL_BYTES = 64 * 1024;
/** Upper bound on a single classic xref/trailer section loaded into memory. */
const MAX_XREF_SECTION_BYTES = 64 * 1024 * 1024;
/** Default chunk size when copying file ranges between handles. */
const COPY_BUFFER_BYTES = 1024 * 1024;
/** Classic xref entry fixed byte length (including 2-byte EOL). */
const XREF_ENTRY_BYTES = 20;
/** Classic xref entry field offsets and lengths per ISO 32000-1 §7.5.4. */
const XREF_OFFSET_FIELD_LEN = 10;
const XREF_GEN_FIELD_START = 11;
const XREF_GEN_FIELD_LEN = 5;
const XREF_TYPE_FIELD_OFFSET = 17;
const XREF_EOL_OFFSET = 18;
/** Minimum valid byte offset for an in-use PDF object (immediately after `%PDF-`). */
const PDF_HEADER_PREFIX = '%PDF-';
const MIN_PDF_OBJECT_OFFSET = PDF_HEADER_PREFIX.length;
/** PDF structure keywords used across xref/trailer/object boundary parsing. */
const XREF_KEYWORD = 'xref';
const TRAILER_KEYWORD = 'trailer';
const STARTXREF_KEYWORD = 'startxref';
const EOF_MARKER = '%%EOF';
const STREAM_KEYWORD = 'stream';
const ENDOBJ_KEYWORD = 'endobj';
const STREAM_KEYWORD_BUF = Buffer.from(STREAM_KEYWORD, 'latin1');
/** Named ASCII byte constants. */
const BYTE_HT = 0x09;
const BYTE_SPACE = 0x20;
const BYTE_PERCENT = 0x25;
const BYTE_OPEN_PAREN = 0x28;
const BYTE_CLOSE_PAREN = 0x29;
const BYTE_DIGIT_ZERO = 0x30;
const BYTE_DIGIT_NINE = 0x39;
const BYTE_LESS_THAN = 0x3c;
const BYTE_GREATER_THAN = 0x3e;
const BYTE_QUESTION = 0x3f;
const BYTE_BACKSLASH = 0x5c;
const BYTE_LOWER_F = 0x66;
const BYTE_LOWER_N = 0x6e;
/** `endstream` boundary keyword and scan window (`CRLF`/`LF`/`CR` + keyword + trailing delimiter byte). */
const ENDSTREAM_KEYWORD = 'endstream';
export const STREAM_END_SCAN_BYTES = 2 + ENDSTREAM_KEYWORD.length + 1;
/** Default initial read window for tokenized object prefix scanning. */
export const DEFAULT_PREFIX_INITIAL_BYTES = 64 * 1024;
/** Default upper bound for tokenized object prefix scanning. */
export const DEFAULT_PREFIX_MAX_BYTES = 16 * 1024 * 1024;
/** Classic xref entries support 10-digit decimal offsets (`0000000000`–`9999999999`). */
export const MAX_CLASSIC_XREF_OFFSET = 9_999_999_999;

/** Snapshot of file metadata used to guard multi-pass streaming rewrites against TOCTOU mutation. */
export type FileStatSnapshot = {
  size: number;
  mtimeMs: number;
  ino: number;
  dev: number;
};

/**
 * Captures a minimal metadata snapshot from a `stat()` result.
 *
 * @param stat - File stat object returned by `FileHandle.stat()`.
 * @returns Snapshot containing `size`, `mtimeMs`, `ino`, and `dev`.
 * @throws This function does not throw.
 */
export const toFileStatSnapshot = (stat: FileStatSnapshot): FileStatSnapshot => ({
  size: stat.size,
  mtimeMs: stat.mtimeMs,
  ino: stat.ino,
  dev: stat.dev,
});

/**
 * Verifies that an input file's metadata did not change between Pass 1 and Pass 2.
 *
 * @param context - Caller label for the error message (e.g. `'mergePdfs'`).
 * @param inputPath - Path of the input file being verified.
 * @param expected - Snapshot captured during Pass 1.
 * @param current - Snapshot observed during Pass 2.
 * @returns Nothing when unchanged.
 * @throws {Error} When file size, mtime, inode, or device changed between passes.
 */
export const assertFileUnchanged = (
  context: string,
  inputPath: string,
  expected: FileStatSnapshot,
  current: FileStatSnapshot,
): void => {
  if (
    expected.size !== current.size
    || expected.mtimeMs !== current.mtimeMs
    || expected.ino !== current.ino
    || expected.dev !== current.dev
  ) {
    throw new Error(`${context}: input file changed between passes: ${inputPath}`);
  }
};
/** Canonical 20-byte classic xref free entry line (object 0 tail / single free entry). */
export const FREE_XREF_ENTRY = `${'0'.padStart(XREF_OFFSET_FIELD_LEN, '0')} 65535 f \n`;

/**
 * Formats a 20-byte classic xref free-entry line pointing to `nextObjNum`
 * (or `0` to terminate the free-object list).
 *
 * @param nextObjNum - Next free object number in the linked list.
 * @returns 20-byte ASCII free entry line.
 * @throws This function does not throw.
 */
const formatFreeXrefEntry = (nextObjNum: number): string => {
  if (!Number.isSafeInteger(nextObjNum) || nextObjNum < 0 || nextObjNum > MAX_CLASSIC_XREF_OFFSET) {
    throw new Error(`Invalid classic xref free entry target: ${nextObjNum}`);
  }
  return nextObjNum === 0
    ? FREE_XREF_ENTRY
    : `${String(nextObjNum).padStart(XREF_OFFSET_FIELD_LEN, '0')} 65535 f \n`;
};

/**
 * Formats a complete single-subsection classic xref table (`xref\n0 <size>\n...`)
 * maintaining the ISO 32000-1 §7.5.4 free-object linked list starting at object `0`.
 *
 * Object `0` always has generation `65535` and points to the first free object
 * (or `0` when no other objects are free). Subsequent free entries point to the
 * next free object, and the final free entry points back to `0`.
 *
 * @param size - Total number of xref entries (must be >= 1).
 * @param offsets - Map of in-use object number → byte offset.
 * @returns Encoded ASCII/latin1 classic xref table buffer.
 * @throws {Error} When `size` is less than 1 or any object number in `offsets` is outside `1..size - 1`.
 */
export const formatClassicXrefTable = (
  size: number,
  offsets: ReadonlyMap<number, number>,
): Buffer => {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`formatClassicXrefTable: size must be an integer >= 1 (got ${size})`);
  }
  for (const objNum of offsets.keys()) {
    if (!Number.isInteger(objNum) || objNum < 1 || objNum >= size) {
      throw new Error(`formatClassicXrefTable: object number ${objNum} is outside 1..${size - 1}`);
    }
  }
  const freeObjects: number[] = [];
  for (let objNum = 1; objNum < size; objNum++) {
    if (!offsets.has(objNum)) freeObjects.push(objNum);
  }
  const nextFree = new Map<number, number>();
  let prev = 0;
  for (const objNum of freeObjects) {
    nextFree.set(prev, objNum);
    prev = objNum;
  }
  nextFree.set(prev, 0);

  const lines: string[] = [`xref\n0 ${size}\n`];
  lines.push(formatFreeXrefEntry(nextFree.get(0) ?? 0));
  for (let objNum = 1; objNum < size; objNum++) {
    const offset = offsets.get(objNum);
    lines.push(
      offset === undefined
        ? formatFreeXrefEntry(nextFree.get(objNum) ?? 0)
        : formatClassicXrefEntry(offset),
    );
  }
  return Buffer.from(lines.join(''), 'latin1');
};

/** Typed error thrown when a PDF trailer contains an unsupported `/Encrypt` entry. */
export class PdfEncryptError extends Error {
  public readonly code = 'ENCRYPTED' as const;

  /**
   * Creates a {@link PdfEncryptError}.
   *
   * @param message - Error description.
   * @throws This constructor does not throw.
   */
  public constructor(message: string) {
    super(message);
    this.name = 'PdfEncryptError';
  }
}

/**
 * Type guard identifying {@link PdfEncryptError} instances.
 *
 * @param error - Caught error value.
 * @returns True when `error` is a {@link PdfEncryptError}.
 * @throws This function does not throw.
 */
export const isPdfEncryptError = (error: unknown): error is PdfEncryptError =>
  error instanceof PdfEncryptError;

/**
 * Checks whether an unknown caught error has `code === 'ENOENT'`.
 *
 * @param error - Caught error value.
 * @returns True when `error` is an object whose `code` property is `'ENOENT'`.
 * @throws This function does not throw.
 */
export const isEnoentError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

/**
 * Checks whether two paths refer to the same file, either by resolved path
 * or by filesystem device/inode (handling symlink and hardlink aliasing).
 * Missing destination files (`ENOENT`) are treated as distinct.
 *
 * @param pathA - First file path (typically an existing input file).
 * @param pathB - Second file path (typically an output path, which may not exist yet).
 * @returns True when both paths refer to the same underlying file.
 * @throws {Error} When `pathA` cannot be stat'd or an unexpected stat error occurs on `pathB`.
 */
export const isSameFile = async (pathA: string, pathB: string): Promise<boolean> => {
  if (path.resolve(pathA) === path.resolve(pathB)) return true;
  const statA = await stat(pathA);
  try {
    const statB = await stat(pathB);
    return statA.dev === statB.dev && statA.ino === statB.ino;
  } catch (error) {
    if (isEnoentError(error)) return false;
    throw error;
  }
};

/**
 * Verifies that `endstream` immediately follows a stream payload after an
 * optional EOL (`CRLF`, `LF`, or `CR`).
 *
 * @param tail - Bytes starting at `dataStart + length`.
 * @param label - Context label included in the thrown error message.
 * @returns Nothing when the boundary is valid.
 * @throws {Error} When `endstream` does not immediately follow the optional EOL.
 */
export const assertStreamEndBoundary = (tail: Buffer, label: string): void => {
  let endstreamOffset = 0;
  if (tail[0] === BYTE_CR && tail[1] === BYTE_LF) endstreamOffset = 2;
  else if (tail[0] === BYTE_LF || tail[0] === BYTE_CR) endstreamOffset = 1;
  const keywordEnd = endstreamOffset + ENDSTREAM_KEYWORD.length;
  if (tail.subarray(endstreamOffset, keywordEnd).toString('latin1') !== ENDSTREAM_KEYWORD) {
    throw new Error(`${label}: endstream does not follow stream payload at declared /Length`);
  }
  const afterEndstream = tail[keywordEnd];
  if (
    afterEndstream !== undefined
    && !isPdfWhitespaceCode(afterEndstream)
    && afterEndstream !== BYTE_PERCENT
  ) {
    throw new Error(`${label}: unexpected byte after endstream keyword`);
  }
};

/**
 * Result of reading a classic cross-reference table and its trailer.
 *
 * @property offsets       - In-use object number → absolute file byte offset.
 * @property sortedOffsets - Offsets sorted ascending (object extent calculation).
 * @property size          - Trailer `/Size` value.
 * @property xrefStart     - Absolute byte offset of the `xref` keyword.
 * @property rootNum       - Trailer `/Root` object number (gen 0).
 * @property infoNum       - Trailer `/Info` object number (gen 0, when present).
 * @property trailerBytes  - Raw trailer dictionary bytes (between `trailer` and `startxref`).
 * @property entries       - In-use xref entries including generation and in-use state.
 */
export type ClassicXrefInfo = {
  offsets: Map<number, number>;
  entries: Map<number, ClassicXrefEntry>;
  sortedOffsets: number[];
  size: number;
  xrefStart: number;
  rootNum: number;
  infoNum: number | undefined;
  trailerBytes: Buffer;
};

/** In-use classic xref entry with byte offset and generation number. */
export type ClassicXrefEntry = {
  offset: number;
  gen: number;
  inUse: boolean;
};

/** Options for {@link readObjectPrefix}. */
export type ReadObjectPrefixOptions = {
  initialChunkBytes?: number;
  maxBytes?: number;
  /** Permit `N G obj` headers with non-zero generation (validation reader). */
  allowNonZeroGeneration?: boolean;
  /** Expected generation to verify against the object header. */
  expectedGen?: number;
};

/** Result of {@link readObjectPrefix}. */
export type ObjectPrefixResult = {
  buf: Buffer;
  bodyStart: number;
  tokens: PdfToken[];
  streamStart: number | undefined;
  offset: number;
  extentEnd: number;
};

/**
 * Reads an exact byte count from a file handle at `position`, looping over
 * short reads.
 *
 * @param handle - Open readable file handle.
 * @param length - Number of bytes to read.
 * @param position - Absolute file offset to read from.
 * @returns Buffer filled with exactly `length` bytes.
 * @throws {Error} When EOF is reached before `length` bytes are read.
 */
export const readExact = async (handle: FileHandle, length: number, position: number): Promise<Buffer> => {
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(buf, offset, length - offset, position + offset);
    if (bytesRead <= 0) {
      throw new Error(`Unexpected EOF while reading ${length} bytes at offset ${position} (got ${offset})`);
    }
    offset += bytesRead;
  }
  return buf;
};

/**
 * Writes all bytes of a buffer to a file handle, looping over short writes.
 *
 * @param handle - Open writable file handle.
 * @param buf - Bytes to write at the current handle position.
 * @returns Total bytes written (`buf.length`).
 * @throws {Error} When a write makes no progress or the underlying write fails.
 */
export const writeExact = async (handle: FileHandle, buf: Buffer): Promise<number> => {
  let offset = 0;
  while (offset < buf.length) {
    const { bytesWritten } = await handle.write(buf, offset, buf.length - offset);
    if (bytesWritten <= 0) {
      throw new Error(`Failed to write buffer (${offset}/${buf.length} bytes written)`);
    }
    offset += bytesWritten;
  }
  return buf.length;
};

/** Position-tracking sequential writer bound to an open output `FileHandle`. */
export type OffsetWriter = {
  /** Writes the entire buffer at the current output position and advances the tracked offset. */
  writeBuf: (buf: Buffer) => Promise<void>;
  /** Advances the tracked offset after an external copy into the same handle. */
  addPos: (count: number) => void;
  /** Returns the current sequential byte offset written so far. */
  getPos: () => number;
};

/**
 * Creates a sequential writer wrapper that tracks the current byte offset
 * across {@link writeExact} calls and streaming range copies.
 *
 * @param outHandle - Open writable output file handle positioned at byte 0.
 * @returns {@link OffsetWriter} exposing `writeBuf`, `addPos`, and `getPos`.
 * @throws This function does not throw.
 */
export const createOffsetWriter = (outHandle: FileHandle): OffsetWriter => {
  let outPos = 0;
  return {
    writeBuf: async (buf: Buffer): Promise<void> => {
      outPos += await writeExact(outHandle, buf);
    },
    addPos: (count: number): void => {
      outPos += count;
    },
    getPos: (): number => outPos,
  };
};

/**
 * Streams a byte range from an input file handle to an output file handle
 * using a bounded buffer so large stream payloads are never buffered whole.
 *
 * @param inHandle - Open readable input file handle.
 * @param outHandle - Open writable output file handle.
 * @param start - Inclusive source start offset.
 * @param end - Exclusive source end offset.
 * @param onBytes - Optional callback invoked with each written byte count.
 * @returns Total bytes copied.
 * @throws {Error} When EOF is reached before `end` or a write fails.
 */
export const copyFileRange = async (
  inHandle: FileHandle,
  outHandle: FileHandle,
  start: number,
  end: number,
  onBytes?: (count: number) => void,
): Promise<number> => {
  if (end <= start) return 0;
  const buffer = Buffer.alloc(Math.min(COPY_BUFFER_BYTES, end - start));
  let position = start;
  let total = 0;
  while (position < end) {
    const length = Math.min(buffer.length, end - position);
    const { bytesRead } = await inHandle.read(buffer, 0, length, position);
    if (bytesRead <= 0) {
      throw new Error(`Unexpected EOF while copying range [${start}, ${end}) at ${position}`);
    }
    const written = await writeExact(outHandle, buffer.subarray(0, bytesRead));
    position += bytesRead;
    total += written;
    onBytes?.(written);
  }
  return total;
};

/**
 * Computes the exclusive end offset of an indirect object in a classic xref file.
 *
 * @param source - Classic xref offsets and `xrefStart`.
 * @param objNum - Object number whose extent end is requested.
 * @returns Exclusive end byte offset (next object start, or `xrefStart`).
 * @throws {Error} When `objNum` is not present in `source.offsets`.
 */
export const getObjectExtentEnd = (
  source: Pick<ClassicXrefInfo, 'offsets' | 'sortedOffsets' | 'xrefStart'>,
  objNum: number,
): number => {
  const offset = source.offsets.get(objNum);
  if (offset === undefined) throw new Error(`Object ${objNum} not present in xref`);
  for (const candidate of source.sortedOffsets) {
    if (candidate > offset) return candidate;
  }
  return source.xrefStart;
};

/**
 * Checks whether a buffer starting at an object offset looks like a valid
 * `N G obj` header that was genuinely truncated before `obj` completed.
 *
 * Used by {@link readObjectPrefix} to avoid retrying permanent header errors
 * (e.g. non-zero generation or malformed non-header bytes) up to `maxBytes`.
 *
 * @param buf - Prefix bytes read starting at the object offset.
 * @returns True only when `buf` is a strict prefix of a syntactically valid header before `obj`.
 * @throws This function does not throw.
 */
const isTruncatedObjectHeader = (buf: Buffer): boolean => {
  const len = buf.length;
  let pos = 0;
  while (pos < len) {
    const code = buf[pos];
    if (code === undefined || code < BYTE_DIGIT_ZERO || code > BYTE_DIGIT_NINE) break;
    pos++;
  }
  if (pos === 0) return false;
  if (pos === len) return true;

  const ws1 = pos;
  while (pos < len) {
    const code = buf[pos];
    if (code === undefined || !isPdfWhitespaceCode(code)) break;
    pos++;
  }
  if (pos === ws1) return false;
  if (pos === len) return true;

  const genStart = pos;
  while (pos < len) {
    const code = buf[pos];
    if (code === undefined || code < BYTE_DIGIT_ZERO || code > BYTE_DIGIT_NINE) break;
    pos++;
  }
  if (pos === genStart) return false;
  if (pos === len) return true;

  const ws2 = pos;
  while (pos < len) {
    const code = buf[pos];
    if (code === undefined || !isPdfWhitespaceCode(code)) break;
    pos++;
  }
  if (pos === ws2) return false;
  if (pos === len) return true;

  const rest = buf.toString('latin1', pos, len);
  return rest === 'o' || rest === 'ob';
};

/**
 * Reads and tokenizes the dictionary prefix of an indirect object, doubling
 * the read window until a `stream` keyword or `endobj` keyword token is
 * encountered (or `extentEnd`/`maxBytes` is reached).
 *
 * Unlike naive substring checks, this handles `(stream)` and `(endobj)`
 * inside PDF literal strings and comments accurately.
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param objNum - Indirect object number to inspect.
 * @param options - Optional initial chunk size and max prefix size.
 * @returns Buffer prefix, body offset, tokens, and optional `stream` offset.
 * @throws {Error} When `objNum` is absent or the object prefix cannot be tokenized.
 */
export const readObjectPrefix = async (
  handle: FileHandle,
  xref: Pick<ClassicXrefInfo, 'offsets' | 'sortedOffsets' | 'xrefStart'>,
  objNum: number,
  options: ReadObjectPrefixOptions = {},
): Promise<ObjectPrefixResult> => {
  const offset = xref.offsets.get(objNum);
  if (offset === undefined) {
    throw new Error(`Object ${objNum} not present in xref`);
  }
  const extentEnd = getObjectExtentEnd(xref, objNum);
  const maxBytes = options.maxBytes ?? DEFAULT_PREFIX_MAX_BYTES;
  const initialChunkBytes = options.initialChunkBytes ?? DEFAULT_PREFIX_INITIAL_BYTES;
  if (!Number.isInteger(initialChunkBytes) || initialChunkBytes < 1) {
    throw new Error(`readObjectPrefix: initialChunkBytes must be an integer >= 1 (got ${initialChunkBytes})`);
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new Error(`readObjectPrefix: maxBytes must be an integer >= 1 (got ${maxBytes})`);
  }
  const maxRead = Math.min(extentEnd - offset, maxBytes);
  let length = Math.min(initialChunkBytes, maxRead);
  for (;;) {
    const buf = await readExact(handle, length, offset);
    let headerObjNum: number;
    let headerGen = 0;
    let bodyStart: number;
    try {
      const header = parseObjectHeader(buf, {
        allowNonZeroGeneration: options.allowNonZeroGeneration === true,
      });
      headerObjNum = header.objNum;
      headerGen = header.gen ?? 0;
      bodyStart = header.bodyStart;
    } catch (error) {
      if (length >= maxRead || !isTruncatedObjectHeader(buf)) {
        throw new Error(
          `Cannot parse object prefix for object ${objNum}`,
          { cause: error },
        );
      }
      length = Math.min(length * 2, maxRead);
      continue;
    }
    if (headerObjNum !== objNum) {
      throw new Error(
        `Object header mismatch at offset ${offset}: expected object ${objNum}, got ${headerObjNum}`,
      );
    }
    if (options.expectedGen !== undefined && headerGen !== options.expectedGen) {
      throw new Error(
        `Object generation mismatch at offset ${offset}: expected ${objNum} ${options.expectedGen} obj, got ${objNum} ${headerGen} obj`,
      );
    }
    let parsed: { bodyStart: number; tokens: PdfToken[]; streamStart: number | undefined } | undefined;
    try {
      const body = buf.subarray(bodyStart);
      const { tokens, streamStart } = tokenizePdfObjectBody(body);
      const endObjToken = tokens.find((token) => token.kind === 'keyword' && token.text === ENDOBJ_KEYWORD);
      const hasCompleteStream = streamStart !== undefined
        && (length >= maxRead || streamStart + STREAM_KEYWORD.length < body.length);
      const hasCompleteEndObj = endObjToken !== undefined
        && (length >= maxRead || endObjToken.end < body.length);
      if (hasCompleteStream || hasCompleteEndObj) {
        return { buf, bodyStart, tokens, streamStart, offset, extentEnd };
      }
      parsed = { bodyStart, tokens, streamStart };
    } catch (error) {
      if (length >= maxRead) {
        throw new Error(
          `Cannot parse object prefix for object ${objNum}`,
          { cause: error },
        );
      }
      length = Math.min(length * 2, maxRead);
      continue;
    }
    if (length >= maxRead) {
      if (maxRead < extentEnd - offset) {
        throw new Error(
          `Object ${objNum} dictionary prefix exceeded maxBytes (${maxBytes}) without stream or endobj`,
        );
      }
      return { buf, bodyStart: parsed.bodyStart, tokens: parsed.tokens, streamStart: parsed.streamStart, offset, extentEnd };
    }
    length = Math.min(length * 2, maxRead);
  }
};

/**
 * Advances past a `stream` keyword's EOL (`CRLF` or `LF` only, per
 * ISO 32000-1 §7.3.8.1). Bare `CR` or missing EOL is rejected.
 *
 * @param bytes - Buffer containing the `stream` keyword and following EOL.
 * @param streamKeywordPos - Byte index of the `stream` keyword.
 * @returns Byte index of the first stream payload byte.
 * @throws {Error} When the bytes after `stream` are neither `CRLF` nor `LF`.
 */
export const skipStreamEol = (bytes: Buffer, streamKeywordPos: number): number => {
  const pos = streamKeywordPos + STREAM_KEYWORD.length;
  const first = bytes[pos];
  const second = bytes[pos + 1];
  if (first === BYTE_CR && second === BYTE_LF) return pos + 2;
  if (first === BYTE_LF) return pos + 1;
  throw new Error(`Invalid EOL after stream keyword at byte ${pos} (expected CRLF or LF)`);
};

/**
 * Computes the absolute byte offset of the first payload byte of a stream
 * object by reading only the 1–2 EOL bytes following the `stream` keyword.
 *
 * @param handle - Open readable file handle.
 * @param prefix - Prefix result returned by {@link readObjectPrefix} with `streamStart` defined.
 * @returns Absolute byte offset of the first stream payload byte.
 * @throws {Error} When `prefix.streamStart` is missing or the EOL is neither `CRLF` nor `LF`.
 */
export const readStreamDataStart = async (
  handle: FileHandle,
  prefix: Pick<ObjectPrefixResult, 'offset' | 'bodyStart' | 'streamStart' | 'extentEnd'>,
): Promise<number> => {
  if (prefix.streamStart === undefined) {
    throw new Error('Cannot locate stream payload start without a stream keyword');
  }
  const keywordAbs = prefix.offset + prefix.bodyStart + prefix.streamStart;
  const afterKeyword = keywordAbs + STREAM_KEYWORD_BUF.length;
  const eolLen = Math.min(2, prefix.extentEnd - afterKeyword);
  const eolScan = eolLen > 0 ? await readExact(handle, eolLen, afterKeyword) : Buffer.alloc(0);
  const skip = skipStreamEol(Buffer.concat([STREAM_KEYWORD_BUF, eolScan]), 0) - STREAM_KEYWORD_BUF.length;
  return afterKeyword + skip;
};

/**
 * Formats a classic xref in-use entry line (20 bytes including EOL).
 *
 * @param offset - Absolute byte offset of the object.
 * @returns 20-byte ASCII entry string.
 * @throws {Error} When `offset` is negative or exceeds the 10-digit classic xref limit.
 */
export const formatClassicXrefEntry = (offset: number): string => {
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_CLASSIC_XREF_OFFSET) {
    throw new Error(`Classic xref offset out of range (0..${MAX_CLASSIC_XREF_OFFSET}): ${offset}`);
  }
  return `${String(offset).padStart(XREF_OFFSET_FIELD_LEN, '0')} 00000 n \n`;
};

/**
 * Returns the position after whitespace bytes in a PDF buffer.
 *
 * @param bytes - Source bytes.
 * @param pos - Starting byte index.
 * @returns Index of the first non-whitespace byte.
 * @throws This function does not throw.
 */
export const skipPdfWhitespace = (bytes: Buffer, pos: number): number => {
  let i = pos;
  while (i < bytes.length) {
    const code = bytes[i];
    if (code === undefined || !isPdfWhitespaceCode(code)) break;
    i++;
  }
  return i;
};

/**
 * Reads a run of decimal digits from a PDF buffer.
 *
 * @param bytes - Source bytes.
 * @param pos - Starting index (whitespace already skipped).
 * @returns Parsed integer and the next index.
 * @throws {Error} When no digit exists at `pos`.
 */
export const readPdfNumber = (bytes: Buffer, pos: number): { value: number; next: number } => {
  let i = pos;
  while (i < bytes.length) {
    const code = bytes[i];
    if (code === undefined || code < BYTE_DIGIT_ZERO || code > BYTE_DIGIT_NINE) break;
    i++;
  }
  if (i === pos) throw new Error(`Expected a number at byte ${pos}`);
  return { value: Number(bytes.toString('latin1', pos, i)), next: i };
};

/**
 * Checks whether a classic xref 20-byte entry ends with a legal 2-byte EOL
 * (`SP CR`, `SP LF`, or `CR LF` per ISO 32000-1 §7.5.4).
 *
 * @param first - Byte 18 of the entry.
 * @param second - Byte 19 of the entry.
 * @returns True when the EOL pair is valid.
 * @throws This function does not throw.
 */
const isValidXrefEntryEol = (first: number | undefined, second: number | undefined): boolean =>
  (first === BYTE_SPACE && second === BYTE_CR)
  || (first === BYTE_SPACE && second === BYTE_LF)
  || (first === BYTE_CR && second === BYTE_LF);

/**
 * Checks whether a byte range consists exclusively of ASCII decimal digits.
 *
 * @param bytes - Source buffer.
 * @param start - Inclusive start index.
 * @param length - Exact digit count to validate.
 * @returns True when every byte in `[start, start + length)` is `'0'`–`'9'`.
 * @throws This function does not throw.
 */
const isFixedDigits = (bytes: Buffer, start: number, length: number): boolean => {
  for (let idx = start; idx < start + length; idx++) {
    const code = bytes[idx];
    if (code === undefined || code < BYTE_DIGIT_ZERO || code > BYTE_DIGIT_NINE) return false;
  }
  return true;
};

/**
 * Checks whether an index in a buffer lies inside a `%` comment line,
 * ignoring `%` characters enclosed in PDF literal strings `(...)` on the same line.
 *
 * Assumption: single-line scan only — a `%` inside a multiline literal string
 * opened on an earlier line is treated as a comment start.
 *
 * @param bytes - Source buffer.
 * @param index - Candidate byte index.
 * @returns True when an unquoted `%` appears earlier on the same line.
 * @throws This function does not throw.
 */
const isInsidePdfComment = (bytes: Buffer, index: number): boolean => {
  let lineStart = index;
  while (lineStart > 0) {
    const prev = bytes[lineStart - 1];
    if (prev === BYTE_LF || prev === BYTE_CR) break;
    lineStart--;
  }
  let parenDepth = 0;
  for (let cursor = lineStart; cursor < index; cursor++) {
    const code = bytes[cursor];
    if (code === undefined) break;
    if (parenDepth > 0) {
      if (code === BYTE_BACKSLASH) {
        cursor++;
        continue;
      }
      if (code === BYTE_OPEN_PAREN) parenDepth++;
      else if (code === BYTE_CLOSE_PAREN) parenDepth--;
      continue;
    }
    if (code === BYTE_OPEN_PAREN) {
      parenDepth = 1;
      continue;
    }
    if (code === BYTE_PERCENT) return true;
  }
  return false;
};

/**
 * Locates the trailing non-comment `startxref` keyword, parses its byte
 * offset, and verifies that `%%EOF` follows it with only optional PDF
 * whitespace afterwards.
 *
 * @param tail - Tail slice (or full PDF buffer) containing `startxref`.
 * @returns Parsed `xrefStart` offset and the index of `startxref` in `tail`.
 * @throws {Error} When `startxref` or trailing `%%EOF` is missing, malformed,
 *   or followed by unexpected trailing bytes.
 */
export const findLastStartxrefOffset = (
  tail: Buffer,
): { startxrefIndex: number; xrefStart: number } => {
  let searchFrom = tail.length;

  while (searchFrom >= 0) {
    const idx = tail.lastIndexOf(STARTXREF_KEYWORD, searchFrom);
    if (idx < 0) break;
    searchFrom = idx - 1;

    const prevByte = idx > 0 ? tail[idx - 1] : undefined;
    const afterIdx = idx + STARTXREF_KEYWORD.length;
    const nextByte = tail[afterIdx];
    if (prevByte !== undefined && !isPdfWhitespaceCode(prevByte) && prevByte !== BYTE_GREATER_THAN) continue;
    if (nextByte === undefined || !isPdfWhitespaceCode(nextByte)) continue;
    if (isInsidePdfComment(tail, idx)) continue;

    // This is the last non-comment startxref — never fall back to an earlier one.
    const offsetCursor = skipPdfWhitespace(tail, afterIdx);
    const { value: xrefStart, next: afterOffset } = readPdfNumber(tail, offsetCursor);
    if (!Number.isSafeInteger(xrefStart) || xrefStart < 0) {
      throw new Error(`Invalid startxref offset: ${xrefStart}`);
    }
    const eofCursor = skipPdfWhitespace(tail, afterOffset);
    if (tail.subarray(eofCursor, eofCursor + EOF_MARKER.length).toString('latin1') !== EOF_MARKER) {
      throw new Error('Missing %%EOF after startxref');
    }
    const afterEof = skipPdfWhitespace(tail, eofCursor + EOF_MARKER.length);
    if (afterEof !== tail.length) {
      throw new Error(`Unexpected trailing bytes after %%EOF at offset ${afterEof}`);
    }
    return { startxrefIndex: idx, xrefStart };
  }

  throw new Error('Missing startxref');
};

/** Options for {@link parseXrefTable} and {@link parseXrefTableWithTrailerOffset}. */
export type ParseXrefTableOptions = {
  requireGenZero?: boolean;
  /** Absolute offset of the `xref` keyword; when set, in-use offsets must be `< xrefStart`. */
  xrefStart?: number;
};

/**
 * Parses a classic xref table into an object-number → byte-offset map and
 * returns the offset of the `trailer` keyword within `bytes`.
 *
 * `bytes` must start at the `xref` keyword. Subsections are read until the
 * `trailer` keyword. Free entries are skipped. When `requireGenZero` is set,
 * in-use entries with a non-zero generation throw.
 *
 * @param bytes - Buffer starting at the `xref` keyword.
 * @param baseOffset - Absolute file offset of `bytes[0]` (used in error positions).
 * @param options - Optional strictness flags.
 * @returns In-use offset map and the byte offset of the `trailer` keyword in `bytes`.
 * @throws {Error} When the table header, subsection bounds, entry format, EOL, or offset is invalid.
 */
export const parseXrefTableWithTrailerOffset = (
  bytes: Buffer,
  baseOffset = 0,
  options: ParseXrefTableOptions = {},
): { offsets: Map<number, number>; entries: Map<number, ClassicXrefEntry>; trailerOffset: number } => {
  if (bytes.subarray(0, XREF_KEYWORD.length).toString('latin1') !== XREF_KEYWORD) {
    throw new Error(
      'Input does not start with a classic xref table (save PDFs with pdf-lib save({ useObjectStreams: false }))',
    );
  }
  let i = XREF_KEYWORD.length;
  while (bytes[i] === BYTE_SPACE || bytes[i] === BYTE_HT) i++;
  const afterXref = bytes[i];
  if (afterXref === undefined || (afterXref !== BYTE_LF && afterXref !== BYTE_CR)) {
    throw new Error(
      'Input does not start with a classic xref table (save PDFs with pdf-lib save({ useObjectStreams: false }))',
    );
  }

  const offsets = new Map<number, number>();
  const entries = new Map<number, ClassicXrefEntry>();
  const objByOffset = new Map<number, number>();
  let trailerOffset = -1;
  let subsectionCount = 0;
  for (;;) {
    i = skipPdfWhitespace(bytes, i);
    const trailerKeyword = bytes.subarray(i, i + TRAILER_KEYWORD.length).toString('latin1');
    if (trailerKeyword === TRAILER_KEYWORD) {
      const nextByte = bytes[i + TRAILER_KEYWORD.length];
      if (
        nextByte !== undefined
        && !isPdfWhitespaceCode(nextByte)
        && nextByte !== BYTE_LESS_THAN
        && nextByte !== BYTE_PERCENT
      ) {
        throw new Error(`Malformed trailer delimiter at byte ${baseOffset + i + TRAILER_KEYWORD.length}`);
      }
      if (subsectionCount === 0) {
        throw new Error(`Xref table has no subsections (from byte ${baseOffset})`);
      }
      trailerOffset = i;
      break;
    }
    if (i >= bytes.length) throw new Error(`Xref table has no trailer (from byte ${baseOffset})`);
    const { value: firstNum, next: afterFirst } = readPdfNumber(bytes, i);
    i = skipPdfWhitespace(bytes, afterFirst);
    const { value: entryCount, next: afterCount } = readPdfNumber(bytes, i);
    i = skipPdfWhitespace(bytes, afterCount);
    if (
      !Number.isSafeInteger(firstNum) || firstNum < 0
      || !Number.isSafeInteger(entryCount) || entryCount < 0
      || entryCount > Math.floor((bytes.length - i) / XREF_ENTRY_BYTES)
    ) {
      throw new Error(
        `Xref subsection entryCount ${entryCount} exceeds remaining bytes (${bytes.length - i}) at byte ${baseOffset + i}`,
      );
    }
    subsectionCount++;
    for (let entry = 0; entry < entryCount; entry++) {
      const entryStart = i;
      const objNum = firstNum + entry;
      if (!Number.isSafeInteger(objNum)) {
        throw new Error(`Xref object number overflow at byte ${baseOffset + entryStart}`);
      }
      if (
        !isFixedDigits(bytes, entryStart, XREF_OFFSET_FIELD_LEN)
        || bytes[entryStart + XREF_OFFSET_FIELD_LEN] !== BYTE_SPACE
        || !isFixedDigits(bytes, entryStart + XREF_GEN_FIELD_START, XREF_GEN_FIELD_LEN)
        || bytes[entryStart + XREF_GEN_FIELD_START + XREF_GEN_FIELD_LEN] !== BYTE_SPACE
      ) {
        throw new Error(`Malformed xref entry format at byte ${baseOffset + entryStart}`);
      }
      const objOffset = Number(bytes.toString('latin1', entryStart, entryStart + XREF_OFFSET_FIELD_LEN));
      const gen = Number(bytes.toString('latin1', entryStart + XREF_GEN_FIELD_START, entryStart + XREF_GEN_FIELD_START + XREF_GEN_FIELD_LEN));
      const entryType = bytes[entryStart + XREF_TYPE_FIELD_OFFSET];
      const eolFirst = bytes[entryStart + XREF_EOL_OFFSET];
      const eolSecond = bytes[entryStart + XREF_EOL_OFFSET + 1];
      if (!isValidXrefEntryEol(eolFirst, eolSecond)) {
        throw new Error(`Malformed xref entry EOL at byte ${baseOffset + entryStart}`);
      }
      i = entryStart + XREF_ENTRY_BYTES;

      if (entryType === BYTE_LOWER_N) {
        if (objNum === 0) {
          throw new Error('Xref object 0 must be a free entry');
        }
        if (!Number.isInteger(objOffset) || objOffset < MIN_PDF_OBJECT_OFFSET || objOffset > MAX_CLASSIC_XREF_OFFSET) {
          throw new Error(`Xref entry offset out of range for object ${objNum}: ${objOffset}`);
        }
        if (options.xrefStart !== undefined && objOffset >= options.xrefStart) {
          throw new Error(
            `Xref entry offset ${objOffset} for object ${objNum} must be before xref start ${options.xrefStart}`,
          );
        }
        if (options.requireGenZero === true && gen !== 0) {
          throw new Error(
            `Non-zero object generation ${gen} for object ${objNum} — input must be gen-0 classic xref`,
          );
        }
        const prevOffset = offsets.get(objNum);
        if (prevOffset !== undefined) {
          logger.warn('Duplicate xref entry encountered; keeping latest offset', { objNum, objOffset });
          if (objByOffset.get(prevOffset) === objNum) objByOffset.delete(prevOffset);
        }
        const owner = objByOffset.get(objOffset);
        if (owner !== undefined && owner !== objNum) {
          throw new Error(
            `Duplicate xref offset ${objOffset} referenced by distinct objects ${owner} and ${objNum}`,
          );
        }
        offsets.set(objNum, objOffset);
        entries.set(objNum, { offset: objOffset, gen, inUse: true });
        objByOffset.set(objOffset, objNum);
      } else if (entryType === BYTE_LOWER_F && offsets.has(objNum)) {
        const prevOffset = offsets.get(objNum);
        logger.warn('Duplicate xref entry marks previously in-use object as free', { objNum });
        offsets.delete(objNum);
        entries.delete(objNum);
        if (prevOffset !== undefined && objByOffset.get(prevOffset) === objNum) {
          objByOffset.delete(prevOffset);
        }
      } else if (entryType === BYTE_LOWER_F) {
        if (objNum === 0 && gen !== 65535) {
          throw new Error(`Xref object 0 free entry must have generation 65535 (got ${gen})`);
        }
        // free entry — no object
      } else {
        throw new Error(`Malformed xref entry type "${String.fromCharCode(entryType ?? BYTE_QUESTION)}" at byte ${baseOffset + entryStart + XREF_TYPE_FIELD_OFFSET}`);
      }
    }
  }
  return { offsets, entries, trailerOffset };
};

/**
 * Parses a classic xref table into an object-number → byte-offset map.
 *
 * @param bytes - Buffer starting at the `xref` keyword.
 * @param baseOffset - Absolute file offset of `bytes[0]` (used in error positions).
 * @param options - Optional strictness flags.
 * @returns In-use object number → absolute file byte offset.
 * @throws {Error} When the xref table is malformed or violates strictness checks.
 */
export const parseXrefTable = (
  bytes: Buffer,
  baseOffset = 0,
  options: ParseXrefTableOptions = {},
): Map<number, number> =>
  parseXrefTableWithTrailerOffset(bytes, baseOffset, options).offsets;

/**
 * Tokenizes the trailer dictionary portion of a classic PDF.
 *
 * @param trailerBytes - Bytes between the `trailer` keyword and `startxref`.
 * @returns Token list (refs collapsed, comments skipped).
 * @throws {Error} When the trailer dictionary contains malformed strings or tokens.
 */
export const parseTrailerTokens = (trailerBytes: Buffer): PdfToken[] =>
  tokenizePdfObjectBody(trailerBytes).tokens;

/**
 * Locates the last non-comment `trailer` keyword with valid delimiter boundaries.
 *
 * @param bytes - Buffer containing a trailer section.
 * @returns Byte index of `trailer`, or `-1` when not found.
 * @throws This function does not throw.
 */
const findLastTrailerOffset = (bytes: Buffer): number => {
  let searchFrom = bytes.length;
  while (searchFrom >= 0) {
    const idx = bytes.lastIndexOf(TRAILER_KEYWORD, searchFrom);
    if (idx < 0) break;
    searchFrom = idx - 1;
    const prevByte = idx > 0 ? bytes[idx - 1] : undefined;
    const nextByte = bytes[idx + TRAILER_KEYWORD.length];
    if (prevByte !== undefined && !isPdfWhitespaceCode(prevByte)) continue;
    if (
      nextByte !== undefined
      && !isPdfWhitespaceCode(nextByte)
      && nextByte !== BYTE_LESS_THAN
      && nextByte !== BYTE_PERCENT
    ) {
      continue;
    }
    if (isInsidePdfComment(bytes, idx)) continue;
    return idx;
  }
  return -1;
};

/**
 * Parses a complete trailer body starting at `trailer` through `startxref`,
 * using the tokenizer and object parser so `startxref` is located strictly
 * after the trailer dictionary's closing `>>`.
 *
 * @param bytes - Buffer containing `trailer << ... >> startxref`.
 * @param trailerStartOffset - Optional exact byte offset of `trailer` within `bytes`.
 * @returns Trailer tokens, raw dictionary bytes, and index of `startxref` in `bytes`.
 * @throws {Error} When `trailer` or its dictionary is missing or malformed.
 */
export const parseTrailerSection = (
  bytes: Buffer,
  trailerStartOffset?: number,
): { tokens: PdfToken[]; trailerBytes: Buffer; startxrefIndex: number } => {
  const trailerIdx = trailerStartOffset ?? findLastTrailerOffset(bytes);
  if (trailerIdx < 0 || bytes.subarray(trailerIdx, trailerIdx + TRAILER_KEYWORD.length).toString('latin1') !== TRAILER_KEYWORD) {
    throw new Error('Missing trailer');
  }
  const bodyStart = trailerIdx + TRAILER_KEYWORD.length;
  const trailerSlice = bytes.subarray(bodyStart);
  const { tokens: allTokens } = tokenizePdfObjectBody(trailerSlice);
  const parsed = parseTokensToObject(allTokens, trailerSlice, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error('Trailer dictionary is malformed');
  }
  const closingToken = allTokens[parsed.nextIndex - 1];
  const trailerEnd = closingToken !== undefined ? closingToken.end : trailerSlice.length;
  const trailerBytes = trailerSlice.subarray(0, trailerEnd);
  const dictTokens = allTokens.slice(0, parsed.nextIndex);

  const afterDict = allTokens[parsed.nextIndex];
  const startxrefIndex = afterDict !== undefined && afterDict.kind === 'keyword' && afterDict.text === STARTXREF_KEYWORD
    ? bodyStart + afterDict.start
    : -1;

  return {
    tokens: dictTokens,
    trailerBytes,
    startxrefIndex,
  };
};

/**
 * Validates top-level trailer entries required for the single-section
 * classic-xref contract.
 *
 * Nested dictionaries (such as `/Custom << /Prev 1 >>`) do not trigger
 * unsupported-key errors because only top-level dictionary keys are checked.
 *
 * @param tokens - Tokenized trailer dictionary.
 * @param sourceBytes - Raw trailer dictionary bytes matching `tokens` (for string decoding).
 * @returns `/Root` number, optional `/Info` number (both gen 0), and optional `/Size` number.
 * @throws {Error} When `/Root` is missing/non-gen-0 or unsupported top-level trailer keys exist.
 */
export const assertClassicTrailer = (
  tokens: PdfToken[],
  sourceBytes: Buffer,
): { rootNum: number; infoNum: number | undefined; size: number | undefined } => {
  const parsed = parseTokensToObject(tokens, sourceBytes, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error('Trailer dictionary is malformed');
  }
  const entries = parsed.value.entries;
  const root = entries.get('Root');
  if (root === undefined || root.kind !== 'ref') {
    throw new Error('Trailer has no /Root');
  }
  if (root.gen !== 0) {
    throw new Error('Trailer /Root generation must be 0');
  }
  if (entries.has('Encrypt')) {
    throw new PdfEncryptError('Unsupported trailer entry /Encrypt — input must be single-section classic xref');
  }
  for (const unsupported of ['XRefStm', 'Prev']) {
    if (entries.has(unsupported)) {
      throw new Error(`Unsupported trailer entry /${unsupported} — input must be single-section classic xref`);
    }
  }
  const info = entries.get('Info');
  if (info !== undefined) {
    if (info.kind !== 'ref') {
      throw new Error('Trailer /Info must be an indirect reference');
    }
    if (info.gen !== 0) {
      throw new Error('Trailer /Info generation must be 0');
    }
  }
  const sizeNode = entries.get('Size');
  const size = sizeNode !== undefined && sizeNode.kind === 'num' ? sizeNode.value : undefined;
  return { rootNum: root.target, infoNum: info?.target, size };
};

/**
 * Parses and validates the classic xref section and trailer bytes starting at `xrefStart`.
 *
 * @param xrefBytes - Bytes starting at the `xref` keyword through `%%EOF`.
 * @param xrefStart - Absolute byte offset of `xref` within the PDF.
 * @returns Validated {@link ClassicXrefInfo}.
 * @throws {Error} When the xref table, trailer, `/Size`, or object numbers are invalid.
 */
export type ClassicXrefReadOptions = {
  /** Permit in-use xref entries with non-zero generation (validation path). */
  allowNonZeroGeneration?: boolean;
};

const parseClassicXrefSection = (
  xrefBytes: Buffer,
  xrefStart: number,
  options: ClassicXrefReadOptions = {},
): ClassicXrefInfo => {
  const { offsets, entries, trailerOffset } = parseXrefTableWithTrailerOffset(xrefBytes, xrefStart, {
    requireGenZero: options.allowNonZeroGeneration !== true,
    xrefStart,
  });
  const {
    tokens: trailerTokens,
    trailerBytes: rawTrailerBytes,
    startxrefIndex,
  } = parseTrailerSection(xrefBytes, trailerOffset);
  if (startxrefIndex === -1) {
    throw new Error('Missing startxref after trailer dictionary');
  }
  const { rootNum, infoNum, size } = assertClassicTrailer(trailerTokens, rawTrailerBytes);
  if (size === undefined || !Number.isInteger(size) || size < 1) {
    throw new Error('Trailer has no valid /Size');
  }
  for (const objNum of offsets.keys()) {
    if (objNum >= size) {
      throw new Error(`Xref object number ${objNum} is not below trailer /Size ${size}`);
    }
  }

  const trailerBytes = Buffer.from(rawTrailerBytes);
  const sortedOffsets = [...offsets.values()].sort((a, b) => a - b);
  return { offsets, entries, sortedOffsets, size, xrefStart, rootNum, infoNum, trailerBytes };
};

/**
 * Verifies that a leading PDF buffer begins with the `%PDF-` header prefix.
 *
 * @param buf - Leading bytes starting at offset 0.
 * @returns Nothing when the prefix matches `%PDF-`.
 * @throws {Error} When `buf` is shorter than 5 bytes or does not start with `%PDF-`.
 */
const assertPdfHeaderPrefix = (buf: Buffer): void => {
  if (buf.length < MIN_PDF_OBJECT_OFFSET || buf.subarray(0, MIN_PDF_OBJECT_OFFSET).toString('latin1') !== PDF_HEADER_PREFIX) {
    throw new Error(`Input is not a PDF (missing ${PDF_HEADER_PREFIX} header)`);
  }
};

/**
 * Locates the trailing `startxref` offset and validates that the classic xref
 * section fits within the file and within {@link MAX_XREF_SECTION_BYTES}.
 *
 * @param tail - Tail slice containing the trailing `startxref` and `%%EOF`.
 * @param totalSize - Total size of the PDF in bytes.
 * @returns Validated `xrefStart` offset and `xrefLength` byte count.
 * @throws {Error} When `startxref` is missing, out of bounds, or exceeds the size limit.
 */
const resolveXrefBounds = (tail: Buffer, totalSize: number): { xrefStart: number; xrefLength: number } => {
  const { xrefStart } = findLastStartxrefOffset(tail);
  if (xrefStart >= totalSize) {
    throw new Error(`startxref offset ${xrefStart} is outside the file (size ${totalSize})`);
  }
  const xrefLength = totalSize - xrefStart;
  if (xrefLength > MAX_XREF_SECTION_BYTES) {
    throw new Error(
      `Xref section too large (${xrefLength} bytes > ${MAX_XREF_SECTION_BYTES}) — corrupt startxref offset ${xrefStart}`,
    );
  }
  return { xrefStart, xrefLength };
};

/**
 * Parses a classic single-section gen-0 xref table and trailer from an
 * in-memory PDF buffer, enforcing the same bounds and `/Size` checks as
 * {@link readClassicXrefStreaming}.
 *
 * @param bytes - Full PDF bytes.
 * @returns Parsed {@link ClassicXrefInfo}.
 * @throws {Error} When the buffer is not a valid classic single-section gen-0 PDF.
 */
export const parseClassicXrefFromBuffer = (
  bytes: Buffer,
  options: ClassicXrefReadOptions = {},
): ClassicXrefInfo => {
  assertPdfHeaderPrefix(bytes);
  const tailStart = Math.max(0, bytes.length - STARTXREF_TAIL_BYTES);
  const { xrefStart } = resolveXrefBounds(bytes.subarray(tailStart), bytes.length);
  return parseClassicXrefSection(bytes.subarray(xrefStart), xrefStart, options);
};

/**
 * Reads a classic xref table and trailer from an open file handle without
 * loading the whole PDF into memory.
 *
 * @param handle - Open read-only file handle for the PDF.
 * @returns Parsed {@link ClassicXrefInfo}.
 * @throws {Error} When the file is not a classic single-section gen-0 PDF.
 */
export const readClassicXrefStreaming = async (
  handle: FileHandle,
  options: ClassicXrefReadOptions = {},
): Promise<ClassicXrefInfo> => {
  const { size: fileSize } = await handle.stat();

  if (fileSize < MIN_PDF_OBJECT_OFFSET) {
    assertPdfHeaderPrefix(Buffer.alloc(0));
  }
  const header = await readExact(handle, MIN_PDF_OBJECT_OFFSET, 0);
  assertPdfHeaderPrefix(header);

  const tailLength = Math.min(STARTXREF_TAIL_BYTES, fileSize);
  const tail = await readExact(handle, tailLength, fileSize - tailLength);
  const { xrefStart, xrefLength } = resolveXrefBounds(tail, fileSize);
  const xrefBytes = await readExact(handle, xrefLength, xrefStart);
  return parseClassicXrefSection(xrefBytes, xrefStart, options);
};

/**
 * Opens a PDF path and reads its classic xref table and trailer in streaming mode.
 *
 * @param filePath - Absolute path of the PDF file.
 * @returns Parsed {@link ClassicXrefInfo}.
 * @throws {Error} When the file cannot be read or violates the classic xref contract.
 */
export const readClassicXrefFromPath = async (
  filePath: string,
  options: ClassicXrefReadOptions = {},
): Promise<ClassicXrefInfo> => {
  const handle = await open(filePath, 'r');
  try {
    return await readClassicXrefStreaming(handle, options);
  } finally {
    await handle.close().catch((error: unknown) => {
      logger.warn('Failed to close PDF handle', { filePath, error });
    });
  }
};

/**
 * Ensures the copied byte range ending at `endOffset` in `inHandle` ends with
 * PDF whitespace by writing a single `\n` byte to `outHandle` when needed.
 *
 * @param inHandle - Source file handle.
 * @param startOffset - Inclusive start offset of the copied range.
 * @param endOffset - Exclusive end offset of the copied range.
 * @param writeNewline - Callback that writes `Buffer.from('\n', 'latin1')` to the output.
 * @returns `1` if a newline byte was written, otherwise `0`.
 * @throws {Error} When reading the trailing byte or writing the newline fails.
 */
export const ensureTrailingPdfWhitespace = async (
  inHandle: FileHandle,
  startOffset: number,
  endOffset: number,
  writeNewline: (buf: Buffer) => Promise<void>,
): Promise<number> => {
  if (endOffset <= startOffset) return 0;
  const tail = await readExact(inHandle, 1, endOffset - 1);
  const lastByte = tail[0];
  if (lastByte !== undefined && !isPdfWhitespaceCode(lastByte)) {
    await writeNewline(Buffer.from('\n', 'latin1'));
    return 1;
  }
  return 0;
};

/**
 * Copies the un-buffered remainder of a PDF object (stream bytes or non-stream
 * tail) from `inHandle` to `outHandle` and ensures a trailing PDF whitespace
 * delimiter before the next object.
 *
 * @param inHandle - Open read-only input PDF handle.
 * @param outHandle - Open writable output PDF handle.
 * @param prefix - Read object prefix metadata.
 * @param extentEnd - Exclusive end offset of the object in `inHandle`.
 * @param streamStart - Relative byte offset of the `stream` keyword inside the body, if any.
 * @param lastByte - Last byte already written from the patched dictionary prefix.
 * @param writeBuf - Callback writing a small buffer and advancing output position.
 * @param addPos - Callback advancing output position after a range copy.
 * @returns Nothing.
 * @throws {Error} When reading or writing fails.
 */
export const copyObjectRemainder = async (
  inHandle: FileHandle,
  outHandle: FileHandle,
  prefix: ObjectPrefixResult,
  extentEnd: number,
  streamStart: number | undefined,
  lastByte: number | undefined,
  writeBuf: (buf: Buffer) => Promise<void>,
  addPos: (count: number) => void,
): Promise<void> => {
  if (streamStart !== undefined) {
    const streamAbsStart = prefix.offset + prefix.bodyStart + streamStart;
    if (extentEnd > streamAbsStart) {
      await copyFileRange(inHandle, outHandle, streamAbsStart, extentEnd, addPos);
      await ensureTrailingPdfWhitespace(inHandle, streamAbsStart, extentEnd, writeBuf);
    } else if (lastByte !== undefined && !isPdfWhitespaceCode(lastByte)) {
      await writeBuf(Buffer.from('\n', 'latin1'));
    }
  } else if (prefix.offset + prefix.buf.length < extentEnd) {
    await copyFileRange(inHandle, outHandle, prefix.offset + prefix.buf.length, extentEnd, addPos);
    await ensureTrailingPdfWhitespace(inHandle, prefix.offset + prefix.buf.length, extentEnd, writeBuf);
  } else if (lastByte !== undefined && !isPdfWhitespaceCode(lastByte)) {
    await writeBuf(Buffer.from('\n', 'latin1'));
  }
};

/**
 * Writes an output file atomically via a sibling temporary file, `fsync`, and `rename`.
 *
 * Any failure before `rename` completes closes and unlinks the temporary file,
 * leaving any pre-existing file at `outputPath` untouched.
 *
 * @param outputPath - Final destination file path.
 * @param writeFn - Async callback receiving the open temporary `FileHandle`.
 * @returns Resolves after the temporary file is synced, closed, and renamed into place.
 * @throws {Error} Re-throws any error raised while opening, writing, syncing, closing, or renaming.
 */
export const writeAtomically = async (
  outputPath: string,
  writeFn: (outHandle: FileHandle) => Promise<void>,
): Promise<void> => {
  const tempPath = `${outputPath}.${process.pid}.${randomUUID()}.tmp`;
  let handleClosed = false;
  let committed = false;
  const outHandle = await open(tempPath, 'w');
  try {
    await writeFn(outHandle);
    await outHandle.sync();
    await outHandle.close();
    handleClosed = true;
    await rename(tempPath, outputPath);
    committed = true;
  } finally {
    if (!handleClosed) {
      await outHandle.close().catch((error: unknown) => {
        logger.warn('Failed to close temp output handle', { tempPath, error });
      });
    }
    if (!committed) await quietUnlinkAsync(tempPath);
  }
};

