/**
 * Deduplicates `/ICCBased` profile streams by ICC Profile ID (§3.5.1).
 *
 * Only ICCBased colour-space streams are merged. `DestOutputProfile` streams
 * and ICCBased streams whose Profile ID matches the output intent are never
 * merged so the validator can still report `R-CS-ICC-IDENT`.
 *
 * @module pdfx4/deduplicate-icc-streams
 */

import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { getIccProfileId, inspectIccProfile } from '@publix/imaging';
import { isPdfWhitespaceCode, tokenizePdfObjectBody, type PdfToken } from '../xref-tokenizer.js';
import {
  assertFileUnchanged,
  copyFileRange,
  copyObjectRemainder,
  createOffsetWriter,
  ensureTrailingPdfWhitespace,
  formatClassicXrefTable,
  getObjectExtentEnd,
  isSameFile,
  readClassicXrefStreaming,
  readObjectPrefix,
  readStreamDataStart,
  toFileStatSnapshot,
  writeAtomically,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import { decodePdfName, getDictEntry, parseTokensToObject, type PdfValue } from '../pdf-object-tree.js';
import {
  convertPdfValueToRuleNode,
  DEFAULT_MAX_DECODED_STREAM_BYTES,
  readAndDecodeStreamPayload,
  resolveRefChain,
} from './pdf-stream-decode.js';
import type { RuleNode } from './rules.js';
import { INDIRECT_REF_RE } from './types.js';

const logger = createLogger('DeduplicateIccStreams');

/** Located top-level trailer `/ID` value and its exact byte range in trailerBytes. */
type TrailerIdLocation = {
  found: boolean;
  value?: PdfValue;
  valueStart?: number;
  valueEnd?: number;
};

/**
 * Locates the top-level trailer `/ID` key value and its exact byte offsets
 * using the shared PDF tokenizer/parser (no regex or text replacement).
 *
 * @param trailerBytes - Raw trailer dictionary bytes (`<< ... >>`).
 * @returns Presence, parsed value, and byte range of the `/ID` value.
 * @throws This function does not throw.
 */
const locateTrailerId = (trailerBytes: Buffer): TrailerIdLocation => {
  let tokenized: ReturnType<typeof tokenizePdfObjectBody>;
  try {
    tokenized = tokenizePdfObjectBody(trailerBytes);
  } catch {
    return { found: false };
  }
  const { tokens } = tokenized;
  const parsedDict = parseTokensToObject(tokens, trailerBytes, 0);
  if (parsedDict === null || parsedDict.value.kind !== 'dict' || !parsedDict.value.entries.has('ID')) {
    return { found: false };
  }
  if (tokens[0]?.kind !== 'punct' || tokens[0].text !== '<<') return { found: true };
  let i = 1;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined) return { found: true };
    if (token.kind === 'punct' && token.text === '>>') break;
    if (token.kind !== 'name') return { found: true };
    const parsedValue = parseTokensToObject(tokens, trailerBytes, i + 1);
    if (parsedValue === null) return { found: true };
    const valueFirstToken = tokens[i + 1];
    const valueLastToken = tokens[parsedValue.nextIndex - 1];
    if (decodePdfName(token.text) === 'ID') {
      if (valueFirstToken === undefined || valueLastToken === undefined) {
        return { found: true, value: parsedValue.value };
      }
      return {
        found: true,
        value: parsedValue.value,
        valueStart: valueFirstToken.start,
        valueEnd: valueLastToken.end,
      };
    }
    i = parsedValue.nextIndex;
  }
  return { found: true };
};

/**
 * Rewrites the top-level trailer `/ID` array from its exact byte range,
 * preserving `id1` raw bytes as uppercase hex and generating a new `id2`.
 *
 * @param trailerBytes - Raw trailer dictionary bytes.
 * @param xrefStart - New xref byte offset used in the ID hash seed.
 * @param outputPath - Output path used in the ID hash seed.
 * @param removedCount - Number of removed duplicate objects used in the hash seed.
 * @returns Updated trailer dictionary bytes (or the original when `/ID` is absent/invalid).
 * @throws This function does not throw.
 */
const rewriteTrailerIdBytes = (
  trailerBytes: Buffer,
  xrefStart: number,
  outputPath: string,
  removedCount: number,
): Buffer => {
  const location = locateTrailerId(trailerBytes);
  if (!location.found) return trailerBytes;
  if (
    location.value?.kind !== 'array'
    || location.value.items.length !== 2
    || location.value.items[0]?.kind !== 'string'
    || location.value.items[1]?.kind !== 'string'
    || location.valueStart === undefined
    || location.valueEnd === undefined
  ) {
    logger.warn('Trailer /ID is present but is not an array of two strings; leaving it unchanged', { outputPath });
    return trailerBytes;
  }
  const id1 = location.value.items[0].value;
  const id1Hex = id1.toString('hex').toUpperCase();
  const newId2 = createHash('sha256')
    .update(`${xrefStart}:${outputPath}:${removedCount}:${Date.now()}`)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
  const replacement = Buffer.from(`[<${id1Hex}> <${newId2}>]`, 'latin1');
  return Buffer.concat([
    trailerBytes.subarray(0, location.valueStart),
    replacement,
    trailerBytes.subarray(location.valueEnd),
  ]);
};

/**
 * Initial prefix read window (16 KiB) for scanning object dictionaries without
 * loading stream payloads — larger than typical page/color-space dicts so Pass 1
 * completes in a single read per object while keeping per-read buffers small.
 */
const DICT_PREFIX_INITIAL_BYTES = 16 * 1024;

/** Pattern matching a valid 32-character hexadecimal ICC Profile ID. */
const ICC_PROFILE_ID_RE = /^[0-9a-fA-F]{32}$/;

/** Cached indirect object parse result preserving stream metadata. */
type CachedIndirectValue = {
  value: PdfValue;
  isStream: boolean;
};

/**
 * Length-prefixes a string token so serialized components cannot collide
 * regardless of embedded delimiters (such as `,`, `;`, `=`, or brackets).
 *
 * @param value - Raw token text.
 * @returns Length-prefixed token string (`"<len>:<value>"`).
 * @throws This function does not throw.
 */
const encodeToken = (value: string): string => `${value.length}:${value}`;

/**
 * Serializes a resolved PDF value into an unambiguous, injective string for
 * comparing `/ICCBased` dictionary semantics (`/N`, `/Alternate`, `/Range`).
 *
 * @param value - Resolved PDF value.
 * @returns Canonical length-prefixed key string.
 * @throws This function does not throw.
 */
const serializePdfValue = (value: PdfValue | undefined): string => {
  if (value === undefined) return 'absent';
  switch (value.kind) {
    case 'null': return 'null';
    case 'bool': return `b:${encodeToken(String(value.value))}`;
    case 'num': return `n:${encodeToken(String(value.value))}`;
    case 'name': return `name:${encodeToken(value.value)}`;
    case 'string': return `s:${encodeToken(value.value.toString('hex'))}`;
    case 'ref': return `r:${encodeToken(`${value.target}:${value.gen}`)}`;
    case 'array': {
      const items = value.items.map((item) => serializePdfValue(item));
      return `a:${value.items.length}[${items.map((item) => encodeToken(item)).join('')}]`;
    }
    case 'dict': {
      const keys = [...value.entries.keys()].sort();
      const pairs = keys.map((k) => `${encodeToken(k)}=${encodeToken(serializePdfValue(value.entries.get(k)))}`);
      return `d:${keys.length}{${pairs.join('')}}`;
    }
  }
};

/** Result of {@link deduplicateIccStreams}. */
export type DeduplicateIccResult = {
  /**
   * Number of distinct ICC profiles among ICCBased streams, excluding
   * `DestOutputProfile` and profiles matching `outputIntentProfileId`.
   */
  uniqueProfiles: number;
  /** Number of duplicate ICC stream objects removed. */
  removedDuplicates: number;
};

/** Options accepted by {@link deduplicateIccStreams}. */
export type DeduplicateIccStreamsOptions = {
  inputPath: string;
  outputPath: string;
  /** Profile ID of the selected OutputIntent (never merged with ICCBased streams). */
  outputIntentProfileId: string;
};

/**
 * Reads and caches a single indirect PDF object's parsed top-level value
 * (without following nested references).
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param target - Indirect object number to read.
 * @param cache - Per-run object value cache.
 * @returns Parsed value (which may itself be a `ref`), or `undefined` when absent from xref.
 * @throws {Error} When reading or parsing the object fails.
 */
const readIndirectPdfValue = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  target: number,
  cache: Map<number, CachedIndirectValue | null>,
): Promise<CachedIndirectValue | undefined> => {
  let cached = cache.get(target);
  if (cached === undefined) {
    if (!xref.offsets.has(target)) {
      cached = null;
    } else {
      const prefix = await readObjectPrefix(handle, xref, target, {
        initialChunkBytes: DICT_PREFIX_INITIAL_BYTES,
      });
      const body = prefix.buf.subarray(prefix.bodyStart);
      const parsed = parseTokensToObject(prefix.tokens, body, 0);
      if (parsed === null) {
        throw new Error(`deduplicateIccStreams: object ${target} has a malformed value`);
      }
      cached = {
        value: parsed.value,
        isStream: prefix.streamStart !== undefined,
      };
    }
    cache.set(target, cached);
  }
  return cached ?? undefined;
};

/**
 * Resolves a chain of indirect PDF references starting from `value`, returning
 * both the terminal non-ref value and every visited indirect object number.
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param value - Direct value or indirect reference.
 * @param cache - Per-run object value cache.
 * @param context - Context label included in error messages.
 * @returns Resolved terminal value (or `undefined` when dangling) and visited object numbers.
 * @throws {Error} When depth exceeds {@link MAX_INDIRECT_REF_DEPTH}, a cycle is detected,
 *   or reading/parsing a referenced object fails.
 */
const resolvePdfValueChain = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  value: PdfValue,
  cache: Map<number, CachedIndirectValue | null>,
  context = 'indirect reference',
): Promise<{ value: PdfValue | undefined; visited: number[] }> => {
  const visited: number[] = [];
  const resolved = await resolveRefChain(value, {
    getRefId: (node) => (node.kind === 'ref' ? `${node.target} ${node.gen} R` : undefined),
    resolve: async (_refId, refNode) => {
      if (refNode.kind !== 'ref') return refNode;
      return (await readIndirectPdfValue(handle, xref, refNode.target, cache))?.value;
    },
    label: context,
    allowDangling: true,
    onVisit: (refId) => {
      const target = Number(refId.split(' ')[0]);
      if (Number.isInteger(target)) visited.push(target);
    },
  });
  return { value: resolved, visited };
};

/**
 * Resolves an indirect PDF value (for indirect `/Length`, `/Filter`, `/DecodeParms`,
 * or `/DestOutputProfile`), surfacing read/parse failures to the caller.
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param value - Direct value or indirect reference.
 * @param cache - Per-run object value cache.
 * @returns Resolved non-ref value, or `undefined` when an object number is absent from xref.
 * @throws {Error} When a cycle is detected or reading/parsing the referenced object fails.
 */
const resolvePdfValue = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  value: PdfValue,
  cache: Map<number, CachedIndirectValue | null>,
): Promise<PdfValue | undefined> =>
  (await resolvePdfValueChain(handle, xref, value, cache)).value;

/**
 * Creates a single-hop `RuleNode` indirect-reference resolver backed by
 * {@link readIndirectPdfValue}, preserving stream metadata so stream targets
 * are rejected when referenced from `/Filter` or `/DecodeParms`, and flagging
 * missing xref entries as `danglingRef: true` so {@link resolveNodeDeep}'s
 * cumulative depth limit cannot be bypassed.
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param valueCache - Per-run indirect object cache.
 * @returns Asynchronous single-hop resolver for {@link resolveNodeDeep}.
 * @throws This function does not throw.
 */
const createRuleRefResolver = (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  valueCache: Map<number, CachedIndirectValue | null>,
): ((ref: Extract<RuleNode, { kind: 'ref' }>) => Promise<RuleNode>) =>
  async (ref) => {
    const match = INDIRECT_REF_RE.exec(ref.id);
    if (match === null || Number(match[2]) !== 0) {
      return { kind: 'null', danglingRef: true };
    }
    const target = Number(match[1]);
    if (!xref.offsets.has(target)) {
      return { kind: 'null', danglingRef: true };
    }
    const resolved = await readIndirectPdfValue(handle, xref, target, valueCache);
    if (resolved === undefined) {
      return { kind: 'null', danglingRef: true };
    }
    if (resolved.isStream) {
      const entries = resolved.value.kind === 'dict'
        ? convertPdfValueToRuleNode(resolved.value)
        : undefined;
      return {
        kind: 'stream',
        entries: entries?.kind === 'dict' ? entries.entries : new Map<string, RuleNode>(),
        id: `${target} 0 R`,
      };
    }
    return convertPdfValueToRuleNode(resolved.value);
  };

/** Small prefix metadata cached for ICCBased stream objects without pinning raw buffers. */
type CachedIccStreamHeader = {
  offset: number;
  bodyStart: number;
  streamStart: number | undefined;
  extentEnd: number;
  dict: PdfValue;
};

/**
 * Reads an ICCBased stream object and computes its ICC Profile ID and semantic key.
 *
 * Reuses cached dictionary/header metadata from Pass 1 when available and
 * reads only the stream EOL bytes, payload slice `[dataStart, dataStart + length]`,
 * and `endstream` boundary check bytes.
 *
 * @param handle - Open readable file handle.
 * @param xref - Classic xref metadata.
 * @param objNum - ICCBased stream object number.
 * @param valueCache - Per-run indirect object cache.
 * @param cachedHeader - Optional Pass 1 parsed header metadata for `objNum`.
 * @returns Lowercase 32-hex ICC Profile ID and semantic deduplication key.
 * @throws {Error} When the object is not a valid stream or `/Length` is missing/truncated.
 */
const readIccStreamIdentity = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  objNum: number,
  valueCache: Map<number, CachedIndirectValue | null>,
  cachedHeader?: CachedIccStreamHeader,
): Promise<{ profileId: string; semanticKey: string; resolvedObjNum: number; visited: number[] }> => {
  let resolvedObjNum = objNum;
  let visited: number[] = [objNum];
  let headerMeta = cachedHeader;
  if (headerMeta === undefined) {
    const chain = await resolvePdfValueChain(
      handle,
      xref,
      { kind: 'ref', target: objNum, gen: 0 },
      valueCache,
      `ICCBased object ${objNum}`,
    );
    const lastVisited = chain.visited[chain.visited.length - 1];
    if (lastVisited === undefined || chain.value === undefined) {
      throw new Error(`deduplicateIccStreams: ICCBased object ${objNum} is dangling`);
    }
    resolvedObjNum = lastVisited;
    visited = chain.visited;
    const prefix = await readObjectPrefix(handle, xref, resolvedObjNum, {
      initialChunkBytes: DICT_PREFIX_INITIAL_BYTES,
    });
    const parsed = parseTokensToObject(prefix.tokens, prefix.buf.subarray(prefix.bodyStart), 0);
    if (parsed === null || parsed.value.kind !== 'dict') {
      throw new Error(`deduplicateIccStreams: ICCBased object ${resolvedObjNum} has a malformed dictionary`);
    }
    headerMeta = {
      offset: prefix.offset,
      bodyStart: prefix.bodyStart,
      streamStart: prefix.streamStart,
      extentEnd: prefix.extentEnd,
      dict: parsed.value,
    };
  }
  if (headerMeta.streamStart === undefined) {
    throw new Error(`deduplicateIccStreams: ICCBased object ${resolvedObjNum} is not a stream`);
  }
  const dict = headerMeta.dict;
  const dataStart = await readStreamDataStart(handle, {
    offset: headerMeta.offset,
    bodyStart: headerMeta.bodyStart,
    streamStart: headerMeta.streamStart,
    extentEnd: headerMeta.extentEnd,
  });
  const resolveRef = createRuleRefResolver(handle, xref, valueCache);
  const lengthValue = getDictEntry(dict, 'Length');
  const filterRaw = getDictEntry(dict, 'Filter');
  const parmsRaw = getDictEntry(dict, 'DecodeParms');
  const decoded = await readAndDecodeStreamPayload({
    handle,
    streamDataStart: dataStart,
    extentEnd: headerMeta.extentEnd,
    lengthNode: lengthValue === undefined ? undefined : convertPdfValueToRuleNode(lengthValue),
    filterNode: filterRaw === undefined ? undefined : convertPdfValueToRuleNode(filterRaw),
    decodeParmsNode: parmsRaw === undefined ? undefined : convertPdfValueToRuleNode(parmsRaw),
    resolveRef,
    label: `deduplicateIccStreams: ICCBased object ${objNum}`,
    maxDecodedBytes: DEFAULT_MAX_DECODED_STREAM_BYTES,
  });
  inspectIccProfile(decoded);
  const profileId = getIccProfileId(decoded).toLowerCase();
  const nVal = getDictEntry(dict, 'N');
  const altVal = getDictEntry(dict, 'Alternate');
  const rangeVal = getDictEntry(dict, 'Range');
  const resolvedN = nVal === undefined ? undefined : await resolvePdfValue(handle, xref, nVal, valueCache);
  const resolvedAlt = altVal === undefined ? undefined : await resolvePdfValue(handle, xref, altVal, valueCache);
  const resolvedRange = rangeVal === undefined ? undefined : await resolvePdfValue(handle, xref, rangeVal, valueCache);
  // Indirect elements nested inside /Alternate or /Range arrays are serialized as `r:<obj>:<gen>`
  // rather than dereferenced, conservatively refusing to merge unless object identities match too.
  const semanticKey = `${profileId}|N=${serializePdfValue(resolvedN)}|Alt=${serializePdfValue(resolvedAlt)}|Range=${serializePdfValue(resolvedRange)}`;
  return { profileId, semanticKey, resolvedObjNum, visited };
};

const COLOR_SPACE_DICT_KEYS = new Set([
  'ColorSpace',
  'CS',
  'DefaultGray',
  'DefaultRGB',
  'DefaultCMYK',
  'Alternate',
  'Colorants',
]);

type ContainerStackFrame =
  | { kind: 'dict'; expectingKey: boolean; currentKey: string | undefined; isColorSpaceContainer: boolean }
  | { kind: 'array'; isColorSpaceContainer: boolean; headName: string | undefined; seenFirst: boolean; elementIndex: number };

/**
 * Resets an enclosing dictionary frame after a value container (`>>` or `]`)
 * closes so its completed key cannot leak onto subsequent entries.
 *
 * @param stack - Active container stack.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const resetParentDictValue = (stack: ContainerStackFrame[]): void => {
  const parent = stack[stack.length - 1];
  if (parent?.kind === 'dict') {
    parent.currentKey = undefined;
    parent.expectingKey = true;
  }
};

/**
 * Walks object dictionary/array tokens while tracking the active PDF container
 * stack, dictionary key state, and color-space container context.
 *
 * @param tokens - Object dictionary/array tokens before `stream`.
 * @param hooks - Optional callbacks for `[` interception and dict value tokens.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const walkPdfContainerTokens = (
  tokens: PdfToken[],
  hooks: {
    onOpenArray?: (index: number, stack: readonly ContainerStackFrame[]) => number | undefined;
    onDictValue?: (key: string | undefined, token: PdfToken) => void;
  },
): void => {
  const stack: ContainerStackFrame[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === undefined) continue;

    if (tok.kind === 'punct' && tok.text === '<<') {
      const parent = stack[stack.length - 1];
      const isCsDict = parent?.kind === 'dict'
        && parent.currentKey !== undefined
        && (parent.currentKey === 'ColorSpace' || parent.currentKey === 'Colorants');
      stack.push({ kind: 'dict', expectingKey: true, currentKey: undefined, isColorSpaceContainer: isCsDict });
      continue;
    }
    if (tok.kind === 'punct' && tok.text === '>>') {
      if (stack[stack.length - 1]?.kind === 'dict') stack.pop();
      resetParentDictValue(stack);
      continue;
    }
    if (tok.kind === 'punct' && tok.text === '[') {
      const skipTo = hooks.onOpenArray?.(i, stack);
      if (skipTo !== undefined) {
        const parent = stack[stack.length - 1];
        if (parent?.kind === 'array') {
          parent.elementIndex += 1;
        } else {
          resetParentDictValue(stack);
        }
        i = skipTo;
        continue;
      }
      const parent = stack[stack.length - 1];
      const isDeviceNNamesSlot = parent?.kind === 'array'
        && parent.headName === 'DeviceN'
        && parent.elementIndex === 1;
      const isCsArr = parent?.kind === 'array'
        ? (parent.isColorSpaceContainer && !isDeviceNNamesSlot)
        : (parent?.kind === 'dict' && (parent.isColorSpaceContainer || (parent.currentKey !== undefined && COLOR_SPACE_DICT_KEYS.has(parent.currentKey))));
      if (parent?.kind === 'array') {
        parent.elementIndex += 1;
      }
      stack.push({ kind: 'array', isColorSpaceContainer: isCsArr, headName: undefined, seenFirst: false, elementIndex: 0 });
      continue;
    }
    if (tok.kind === 'punct' && tok.text === ']') {
      if (stack[stack.length - 1]?.kind === 'array') stack.pop();
      resetParentDictValue(stack);
      continue;
    }

    const top = stack[stack.length - 1];
    if (top?.kind === 'dict') {
      if (top.expectingKey && tok.kind === 'name') {
        top.currentKey = decodePdfName(tok.text);
        top.expectingKey = false;
      } else {
        hooks.onDictValue?.(top.currentKey, tok);
        top.currentKey = undefined;
        top.expectingKey = true;
      }
    } else if (top?.kind === 'array') {
      if (!top.seenFirst) {
        top.seenFirst = true;
        if (tok.kind === 'name') {
          top.headName = decodePdfName(tok.text);
        }
      }
      top.elementIndex += 1;
    }
  }
};

/**
 * Checks whether an `[ /ICCBased <ref> ]` array sits inside a valid PDF
 * color-space context rather than an arbitrary metadata array.
 *
 * Standalone top-level indirect arrays (`stack.length === 0`) are permitted so
 * indirect color-space objects like `5 0 obj [ /ICCBased 10 0 R ] endobj` are
 * deduplicated.
 *
 * @param stack - Active enclosing container stack at the `[` token.
 * @returns `true` when the array appears in a valid color-space slot.
 * @throws This function does not throw.
 */
const isValidIccBasedContext = (stack: readonly ContainerStackFrame[]): boolean => {
  if (stack.length === 0) return true;
  const top = stack[stack.length - 1];
  if (top === undefined) return false;
  if (top.kind === 'dict') {
    if (top.isColorSpaceContainer) return true;
    return top.currentKey !== undefined && COLOR_SPACE_DICT_KEYS.has(top.currentKey);
  }
  if (top.headName === 'Indexed') return top.elementIndex === 1;
  if (top.headName === 'Separation' || top.headName === 'DeviceN') return top.elementIndex === 2;
  if (top.isColorSpaceContainer) return true;
  return false;
};

/**
 * Finds exact 4-token `[ /ICCBased <gen-0 ref> ]` sequences occurring in valid
 * PDF color-space contexts, decoding `#XX` name escapes before matching.
 *
 * @param tokens - Object dictionary/array tokens before `stream`.
 * @returns Matched reference tokens along with their token index.
 * @throws This function does not throw.
 */
const findIccBasedRefTokens = (
  tokens: PdfToken[],
): Array<{ index: number; token: Extract<PdfToken, { kind: 'ref' }> }> => {
  const matches: Array<{ index: number; token: Extract<PdfToken, { kind: 'ref' }> }> = [];
  walkPdfContainerTokens(tokens, {
    onOpenArray: (i, stack) => {
      const nameTok = tokens[i + 1];
      const refTok = tokens[i + 2];
      const closeTok = tokens[i + 3];
      if (
        nameTok !== undefined && nameTok.kind === 'name' && decodePdfName(nameTok.text) === 'ICCBased'
        && refTok !== undefined && refTok.kind === 'ref' && refTok.gen === 0
        && closeTok !== undefined && closeTok.kind === 'punct' && closeTok.text === ']'
        && isValidIccBasedContext(stack)
      ) {
        matches.push({ index: i + 2, token: refTok });
        return i + 3;
      }
      return undefined;
    },
  });
  return matches;
};

/**
 * Rewrites gen-0 indirect references only inside exact `[ /ICCBased <ref> ]`
 * arrays (matching `#XX`-decoded name tokens) so unrelated references
 * pointing at the same object number are never mutated.
 *
 * @param prefixBytes - Object dictionary prefix bytes (up to `streamStart` for streams).
 * @param tokens - Tokenized dictionary tokens for `prefixBytes`.
 * @param rewriteMap - Old object number → canonical object number.
 * @returns Patched prefix bytes, or `null` when no references changed.
 * @throws This function does not throw.
 */
const rewriteIccBasedPrefixRefs = (
  prefixBytes: Buffer,
  tokens: PdfToken[],
  rewriteMap: Map<number, number>,
): Buffer | null => {
  const parts: Buffer[] = [];
  let cursor = 0;
  let changed = false;
  for (const { token: refTok } of findIccBasedRefTokens(tokens)) {
    const mapped = rewriteMap.get(refTok.target);
    if (mapped === undefined) continue;
    if (refTok.start > cursor) parts.push(prefixBytes.subarray(cursor, refTok.start));
    parts.push(Buffer.from(`${mapped} 0 R`, 'latin1'));
    cursor = refTok.end;
    changed = true;
  }
  if (!changed) return null;
  if (cursor < prefixBytes.length) parts.push(prefixBytes.subarray(cursor));
  return Buffer.concat(parts);
};

/**
 * Finds gen-0 `/DestOutputProfile` indirect references in dictionary key position,
 * decoding `#XX` name escapes before matching and ignoring value-position tokens
 * (such as `/Note /DestOutputProfile /Other 5 0 R`).
 *
 * @param tokens - Object dictionary tokens before `stream`.
 * @returns Referenced profile object numbers.
 * @throws This function does not throw.
 */
const collectDestProfileRefs = (tokens: PdfToken[]): number[] => {
  const targets: number[] = [];
  walkPdfContainerTokens(tokens, {
    onDictValue: (key, tok) => {
      if (key === 'DestOutputProfile' && tok.kind === 'ref' && tok.gen === 0) {
        targets.push(tok.target);
      }
    },
  });
  return targets;
};

/**
 * Merges duplicate `/ICCBased` stream objects by ICC Profile ID and rewrites
 * `[ /ICCBased <ref> ]` references to the first canonical object.
 *
 * Streams object bodies via chunked copying so large image/font streams are
 * never buffered whole.
 *
 * @param options - {@link DeduplicateIccStreamsOptions}.
 * @returns Counts of unique profiles and removed duplicate objects.
 * @throws {Error} When input is not a classic xref PDF, has no objects, paths
 *   collide, an ICC stream is malformed, or a filter is unsupported.
 */
export const deduplicateIccStreams = async (
  options: DeduplicateIccStreamsOptions,
): Promise<DeduplicateIccResult> => {
  const { inputPath, outputPath, outputIntentProfileId } = options;
  if (await isSameFile(inputPath, outputPath)) {
    throw new Error('deduplicateIccStreams: inputPath and outputPath must differ');
  }
  if (!ICC_PROFILE_ID_RE.test(outputIntentProfileId)) {
    throw new Error(
      `deduplicateIccStreams: outputIntentProfileId must be a 32-character hex string (got "${outputIntentProfileId}")`,
    );
  }
  const normalizedOiId = outputIntentProfileId.toLowerCase();

  const inHandle = await open(inputPath, 'r');
  try {
    const initialStat = toFileStatSnapshot(await inHandle.stat());
    const xref = await readClassicXrefStreaming(inHandle);
    const firstObjectOffset = xref.sortedOffsets[0];
    if (firstObjectOffset === undefined) {
      throw new Error('deduplicateIccStreams: input PDF has no objects');
    }

    const iccBasedRefs = new Set<number>();
    const iccRefOwnerObjs = new Set<number>();
    const externalRefSources = new Map<number, Set<number>>();
    const destProfileRefs = new Set<number>();
    const rawDestProfileRefs: number[] = [];
    const candidateIccHeaders = new Map<number, CachedIccStreamHeader>();

    // Pass 1: tokenized dictionary prefixes only (no naive substring scan).
    for (const objNum of [...xref.offsets.keys()].sort((a, b) => a - b)) {
      const prefix = await readObjectPrefix(inHandle, xref, objNum, {
        initialChunkBytes: DICT_PREFIX_INITIAL_BYTES,
      });
      if (prefix.streamStart !== undefined) {
        // Cache only stream dicts carrying `/N` (required on ICC profile streams) so Pass 1 stays small;
        // entries not referenced by any `[ /ICCBased <ref> ]` array are pruned immediately after Pass 1.
        const parsed = parseTokensToObject(prefix.tokens, prefix.buf.subarray(prefix.bodyStart), 0);
        if (parsed !== null && parsed.value.kind === 'dict' && parsed.value.entries.has('N')) {
          candidateIccHeaders.set(objNum, {
            offset: prefix.offset,
            bodyStart: prefix.bodyStart,
            streamStart: prefix.streamStart,
            extentEnd: prefix.extentEnd,
            dict: parsed.value,
          });
        }
      }
      const iccMatches = findIccBasedRefTokens(prefix.tokens);
      const iccTokenIndices = new Set<number>();
      for (const { index, token } of iccMatches) {
        iccTokenIndices.add(index);
        if (xref.offsets.has(token.target)) {
          iccBasedRefs.add(token.target);
          iccRefOwnerObjs.add(objNum);
        } else {
          logger.warn('Skipping ICCBased reference to missing object', { objNum, target: token.target });
        }
      }
      for (let i = 0; i < prefix.tokens.length; i++) {
        if (iccTokenIndices.has(i)) continue;
        const tok = prefix.tokens[i];
        if (tok !== undefined && tok.kind === 'ref') {
          if (tok.gen !== 0) {
            throw new Error(
              `deduplicateIccStreams: object ${objNum} contains unsupported non-zero generation reference ${tok.target} ${tok.gen} R`,
            );
          }
          let owners = externalRefSources.get(tok.target);
          if (owners === undefined) {
            owners = new Set<number>();
            externalRefSources.set(tok.target, owners);
          }
          owners.add(objNum);
        }
      }
      for (const target of collectDestProfileRefs(prefix.tokens)) {
        rawDestProfileRefs.push(target);
      }
    }

    const valueCache = new Map<number, CachedIndirectValue | null>();
    for (const target of rawDestProfileRefs) {
      const { visited } = await resolvePdfValueChain(
        inHandle,
        xref,
        { kind: 'ref', target, gen: 0 },
        valueCache,
        '/DestOutputProfile reference',
      );
      for (const objNum of visited) destProfileRefs.add(objNum);
    }

    // Release cached headers for streams not referenced as ICCBased.
    for (const objNum of candidateIccHeaders.keys()) {
      if (!iccBasedRefs.has(objNum)) candidateIccHeaders.delete(objNum);
    }

    // Compute Profile IDs + semantic dict keys (/N, /Alternate, /Range) and build merge map.
    const identities = new Map<number, { profileId: string; semanticKey: string; resolvedObjNum: number; visited: number[] }>();
    for (const objNum of [...iccBasedRefs].sort((a, b) => a - b)) {
      try {
        identities.set(
          objNum,
          await readIccStreamIdentity(inHandle, xref, objNum, valueCache, candidateIccHeaders.get(objNum)),
        );
      } catch (error) {
        throw new Error(
          `deduplicateIccStreams: failed to inspect ICCBased object ${objNum}: ${formatErrorMessage(error)}`,
          { cause: error },
        );
      }
    }

    const seenProfileIds = new Set<string>();
    const canonicalBySemanticKey = new Map<string, number>();
    const rewriteMap = new Map<number, number>();
    const duplicateCandidates = new Set<number>();
    for (const objNum of [...iccBasedRefs].sort((a, b) => a - b)) {
      const identity = identities.get(objNum);
      if (identity === undefined) continue;
      if (destProfileRefs.has(objNum) || destProfileRefs.has(identity.resolvedObjNum)) continue;
      if (identity.profileId === normalizedOiId) continue;
      seenProfileIds.add(identity.profileId);
      let canonical = canonicalBySemanticKey.get(identity.semanticKey);
      if (canonical === undefined) {
        // Canonicalize by the terminal stream object number, skipping intermediate alias objects.
        canonical = identity.resolvedObjNum;
        canonicalBySemanticKey.set(identity.semanticKey, canonical);
      }
      if (objNum !== canonical) {
        rewriteMap.set(objNum, canonical);
      }
      for (const visitedObj of identity.visited) {
        if (visitedObj !== canonical) duplicateCandidates.add(visitedObj);
      }
    }

    // Fixed-point reclamation: exclude refs originating only from objects already marked removed.
    const canonicalSet = new Set(canonicalBySemanticKey.values());
    const removed = new Set<number>();
    let reclaimed = true;
    while (reclaimed) {
      reclaimed = false;
      for (const candidate of duplicateCandidates) {
        if (removed.has(candidate)) continue;
        if (canonicalSet.has(candidate) || destProfileRefs.has(candidate)) continue;
        if (candidate === xref.rootNum || candidate === xref.infoNum) continue;
        const owners = externalRefSources.get(candidate);
        let hasLiveExternalRef = false;
        if (owners !== undefined) {
          for (const owner of owners) {
            if (!removed.has(owner)) {
              hasLiveExternalRef = true;
              break;
            }
          }
        }
        if (!hasLiveExternalRef) {
          removed.add(candidate);
          reclaimed = true;
        }
      }
    }

    // Pass 2: stream-copy kept objects atomically via sibling temp file.
    await writeAtomically(outputPath, async (outHandle) => {
      assertFileUnchanged('deduplicateIccStreams', inputPath, initialStat, toFileStatSnapshot(await inHandle.stat()));
      const { writeBuf, addPos, getPos } = createOffsetWriter(outHandle);

      await copyFileRange(inHandle, outHandle, 0, firstObjectOffset, addPos);
      await ensureTrailingPdfWhitespace(inHandle, 0, firstObjectOffset, writeBuf);

      const newOffsets = new Map<number, number>();
      const sortedObjNums = [...xref.offsets.entries()]
        .sort((a, b) => a[1] - b[1])
        .map(([objNum]) => objNum);
      for (const objNum of sortedObjNums) {
        if (removed.has(objNum)) continue;
        const offset = xref.offsets.get(objNum);
        if (offset === undefined) continue;
        const extentEnd = getObjectExtentEnd(xref, objNum);
        newOffsets.set(objNum, getPos());

        if (rewriteMap.size === 0 || !iccRefOwnerObjs.has(objNum)) {
          await copyFileRange(inHandle, outHandle, offset, extentEnd, addPos);
          await ensureTrailingPdfWhitespace(inHandle, offset, extentEnd, writeBuf);
          continue;
        }

        const prefix = await readObjectPrefix(inHandle, xref, objNum, {
          initialChunkBytes: DICT_PREFIX_INITIAL_BYTES,
        });
        const dictEnd = prefix.streamStart !== undefined
          ? prefix.bodyStart + prefix.streamStart
          : prefix.buf.length;
        const dictBody = prefix.buf.subarray(prefix.bodyStart, dictEnd);
        const patchedDict = rewriteIccBasedPrefixRefs(dictBody, prefix.tokens, rewriteMap);
        if (patchedDict === null) {
          await copyFileRange(inHandle, outHandle, offset, extentEnd, addPos);
          await ensureTrailingPdfWhitespace(inHandle, offset, extentEnd, writeBuf);
          continue;
        }

        await writeBuf(prefix.buf.subarray(0, prefix.bodyStart));
        await writeBuf(patchedDict);
        const lastByte = patchedDict[patchedDict.length - 1];
        await copyObjectRemainder(inHandle, outHandle, prefix, extentEnd, prefix.streamStart, lastByte, writeBuf, addPos);
      }

      const xrefStart = getPos();
      await writeBuf(formatClassicXrefTable(xref.size, newOffsets));
      const trailerDictBytes = removed.size > 0
        ? rewriteTrailerIdBytes(xref.trailerBytes, xrefStart, outputPath, removed.size)
        : xref.trailerBytes;
      const trailerDictText = trailerDictBytes.toString('latin1').trim();
      const trailer = Buffer.from(
        `trailer\n${trailerDictText}\nstartxref\n${xrefStart}\n%%EOF\n`,
        'latin1',
      );
      await writeBuf(trailer);
    });

    logger.log('Deduplicated ICCBased streams', {
      inputPath,
      outputPath,
      uniqueProfiles: seenProfileIds.size,
      removedDuplicates: removed.size,
    });
    return { uniqueProfiles: seenProfileIds.size, removedDuplicates: removed.size };
  } finally {
    await inHandle.close().catch((error: unknown) => {
      logger.warn('Failed to close deduplicated PDF input handle', { inputPath, error });
    });
  }
};

