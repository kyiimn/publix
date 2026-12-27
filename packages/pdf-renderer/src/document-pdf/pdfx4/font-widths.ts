/**
 * Glyph width cross-validation between PDF font dictionaries (`Widths`, `W`,
 * `DW`) and embedded font programs (`hmtx`, CFF CharStrings) per
 * ISO 15930-7:2010 §6.5.3.
 *
 * @module pdfx4/font-widths
 */

import {
  extractCffBytes,
  parseCffFdSelect,
  parseCffIndex,
  parseCffPrivateDict,
  parseCffSimpleGlyphNameList,
  parseCffTopDict,
  type CffIndexInfo,
} from './cff-parser.js';
import { findSfntTable, type RuleViolation } from './rules.js';

/** Maximum allowed difference (in 1/1000 text-space units) between declared and embedded widths. */
export const FONT_WIDTH_TOLERANCE = 2;

const SFNT_HEAD_UNITS_PER_EM_OFFSET = 18;
const SFNT_HHEA_NUM_HORIZONTAL_METRICS_OFFSET = 34;
const SFNT_MAXP_NUM_GLYPHS_OFFSET = 4;
const SFNT_HEAD_MIN_SIZE = 20;
const SFNT_HHEA_MIN_SIZE = 36;
const SFNT_MAXP_MIN_SIZE = 6;
const SFNT_HMTX_RECORD_SIZE = 4;
const PDF_WIDTH_SCALE = 1000;

const CFF_DEFAULT_FONT_MATRIX_A = 0.001;
const CFF_HEADER_MIN_SIZE = 4;
const CFF_MAJOR_V1 = 1;

const TYPE2_NUM_BYTES_SHORTINT = 28;
const TYPE2_NUM_BYTES_FIXED = 255;
const TYPE2_BYTE_ESCAPE = 12;
const TYPE2_OP_HSTEM = 1;
const TYPE2_OP_VSTEM = 3;
const TYPE2_OP_VMOVETO = 4;
const TYPE2_OP_HSTEMHM = 18;
const TYPE2_OP_HINTMASK = 19;
const TYPE2_OP_CNTRMASK = 20;
const TYPE2_OP_RMOVETO = 21;
const TYPE2_OP_HMOVETO = 22;
const TYPE2_OP_VSTEMHM = 23;
const TYPE2_OP_ENDCHAR = 14;
const TYPE2_OP_CALLSUBR = 10;
const TYPE2_OP_RETURN = 11;
const TYPE2_OP_CALLGSUBR = 29;
const TYPE2_SHORTINT_BIAS = 0x8000;
const TYPE2_SHORTINT_MODULO = 0x10000;
const TYPE2_FIXED_DIVISOR = 65536;
const TYPE2_MAX_SUBR_DEPTH = 10;
const TYPE2_MAX_STEPS = 4096;
const TYPE2_SUBR_BIAS_SMALL_LIMIT = 1240;
const TYPE2_SUBR_BIAS_MEDIUM_LIMIT = 33900;
const TYPE2_SUBR_BIAS_SMALL = 107;
const TYPE2_SUBR_BIAS_MEDIUM = 1131;
const TYPE2_SUBR_BIAS_LARGE = 32768;
const TYPE2_ESCAPE_DOTSECTION = 0;
const TYPE2_ESCAPE_ABS = 9;
const TYPE2_ESCAPE_ADD = 10;
const TYPE2_ESCAPE_SUB = 11;
const TYPE2_ESCAPE_DIV = 12;
const TYPE2_ESCAPE_NEG = 14;
const TYPE2_ESCAPE_EQ = 15;
const TYPE2_ESCAPE_DROP = 18;
const TYPE2_ESCAPE_MUL = 24;
const TYPE2_ESCAPE_SQRT = 26;
const TYPE2_ESCAPE_DUP = 27;
const TYPE2_ESCAPE_EXCH = 28;
const TYPE2_ESCAPE_INDEX = 29;

/** One PDF CIDFont `/W` width entry. */
export type CidWidthEntry =
  | { kind: 'list'; firstCid: number; widths: ReadonlyArray<number> }
  | { kind: 'range'; firstCid: number; lastCid: number; width: number };

/** Declared glyph widths from a PDF font dictionary. */
export type PdfFontWidthDeclaration =
  | {
      kind: 'simple';
      firstChar: number;
      lastChar?: number;
      widths: ReadonlyArray<number>;
      missingWidth: number;
    }
  | {
      kind: 'cid';
      dw: number;
      entries: ReadonlyArray<CidWidthEntry>;
    };

/** Raw `/W` array item after resolving indirect references. */
export type RawCidWidthItem = number | ReadonlyArray<number>;

/** Input to {@link evaluateFontGlyphWidths}. */
export type FontGlyphWidthCheckInput = {
  fontLabel: string;
  location: string;
  declared: PdfFontWidthDeclaration;
  embeddedWidths: ReadonlyArray<number>;
  usedCodes: ReadonlyArray<number>;
  resolveGlyphId: (code: number) => number | undefined;
  tolerance?: number;
};

/**
 * Extracts glyph advance widths from an SFNT (`TrueType`, OpenType-glyf, or
 * OpenType-CFF) `hmtx` table, scaled to 1000-unit PDF glyph space.
 *
 * Supports shortened `hmtx` tables where `numberOfHMetrics < numGlyphs` by
 * inheriting the last advance width for remaining glyph IDs.
 *
 * @param fontBytes - Embedded SFNT font program bytes.
 * @returns Widths indexed by GID, or `undefined` when required tables are missing/invalid.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const widths = extractSfntGlyphWidths(ttfBytes);
 * const pdfWidthForGid1 = widths?.[1];
 * ```
 */
export const extractSfntGlyphWidths = (fontBytes: Uint8Array): number[] | undefined => {
  const head = findSfntTable(fontBytes, 'head');
  const hhea = findSfntTable(fontBytes, 'hhea');
  const maxp = findSfntTable(fontBytes, 'maxp');
  const hmtx = findSfntTable(fontBytes, 'hmtx');
  if (
    head === undefined || head.length < SFNT_HEAD_MIN_SIZE
    || hhea === undefined || hhea.length < SFNT_HHEA_MIN_SIZE
    || maxp === undefined || maxp.length < SFNT_MAXP_MIN_SIZE
    || hmtx === undefined
  ) {
    return undefined;
  }
  const view = new DataView(fontBytes.buffer, fontBytes.byteOffset, fontBytes.byteLength);
  const unitsPerEm = view.getUint16(head.offset + SFNT_HEAD_UNITS_PER_EM_OFFSET, false);
  const numberOfHMetrics = view.getUint16(hhea.offset + SFNT_HHEA_NUM_HORIZONTAL_METRICS_OFFSET, false);
  const numGlyphs = view.getUint16(maxp.offset + SFNT_MAXP_NUM_GLYPHS_OFFSET, false);
  if (
    unitsPerEm === 0
    || numGlyphs === 0
    || numberOfHMetrics === 0
    || numberOfHMetrics > numGlyphs
  ) {
    return undefined;
  }
  const metricsBytes = numberOfHMetrics * SFNT_HMTX_RECORD_SIZE
    + (numGlyphs - numberOfHMetrics) * 2;
  if (hmtx.length < metricsBytes) return undefined;

  const widths: number[] = [];
  let lastAdvance = 0;
  for (let gid = 0; gid < numGlyphs; gid += 1) {
    let advance: number;
    if (gid < numberOfHMetrics) {
      advance = view.getUint16(hmtx.offset + gid * SFNT_HMTX_RECORD_SIZE, false);
      lastAdvance = advance;
    } else {
      advance = lastAdvance;
    }
    widths.push((advance * PDF_WIDTH_SCALE) / unitsPerEm);
  }
  return widths;
};

/**
 * Computes the Type 2 CharString subroutine bias (Adobe TN #5177 §2.3).
 *
 * @param count - Number of subroutines in the INDEX.
 * @returns Subroutine index bias.
 * @throws This function does not throw.
 */
const computeType2SubrBias = (count: number): number => {
  if (count < TYPE2_SUBR_BIAS_SMALL_LIMIT) return TYPE2_SUBR_BIAS_SMALL;
  if (count < TYPE2_SUBR_BIAS_MEDIUM_LIMIT) return TYPE2_SUBR_BIAS_MEDIUM;
  return TYPE2_SUBR_BIAS_LARGE;
};

/**
 * Applies a Type 2 escape (two-byte) stack/arithmetic operator. Returns
 * `false` when the operator is a drawing operator or unsupported so width
 * determination remains conservative.
 *
 * @param stack - Mutable Type 2 operand stack.
 * @param operator - Second byte of the escaped operator.
 * @returns True when the operator was applied and scanning may continue.
 * @throws This function does not throw.
 */
const applyType2EscapeOperator = (stack: number[], operator: number): boolean => {
  const pop = (): number | undefined => stack.pop();
  switch (operator) {
    case TYPE2_ESCAPE_DOTSECTION:
      return true;
    case TYPE2_ESCAPE_ABS: {
      const a = pop();
      if (a === undefined || !Number.isFinite(a)) return false;
      stack.push(Math.abs(a));
      return true;
    }
    case TYPE2_ESCAPE_ADD: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined) return false;
      stack.push(a + b);
      return true;
    }
    case TYPE2_ESCAPE_SUB: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined) return false;
      stack.push(a - b);
      return true;
    }
    case TYPE2_ESCAPE_DIV: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined || b === 0) return false;
      stack.push(a / b);
      return true;
    }
    case TYPE2_ESCAPE_NEG: {
      const a = pop();
      if (a === undefined) return false;
      stack.push(-a);
      return true;
    }
    case TYPE2_ESCAPE_EQ: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined) return false;
      stack.push(a === b ? 1 : 0);
      return true;
    }
    case TYPE2_ESCAPE_DROP: {
      return pop() !== undefined;
    }
    case TYPE2_ESCAPE_MUL: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined) return false;
      stack.push(a * b);
      return true;
    }
    case TYPE2_ESCAPE_SQRT: {
      const a = pop();
      if (a === undefined || a < 0) return false;
      stack.push(Math.sqrt(a));
      return true;
    }
    case TYPE2_ESCAPE_DUP: {
      const a = stack[stack.length - 1];
      if (a === undefined) return false;
      stack.push(a);
      return true;
    }
    case TYPE2_ESCAPE_EXCH: {
      const b = pop();
      const a = pop();
      if (a === undefined || b === undefined) return false;
      stack.push(b, a);
      return true;
    }
    case TYPE2_ESCAPE_INDEX: {
      const rawIndex = pop();
      if (rawIndex === undefined || !Number.isFinite(rawIndex)) return false;
      const index = Math.trunc(rawIndex);
      const sourceIndex = stack.length - 1 - index;
      if (sourceIndex < 0 || sourceIndex >= stack.length) return false;
      stack.push(stack[sourceIndex] ?? 0);
      return true;
    }
    default:
      return false;
  }
};

/**
 * Resolves the width of a Type 2 CharString, executing local/global
 * subroutines with TN #5177 bias and call-depth/step limits.
 *
 * @param bytes - Main charstring bytes.
 * @param nominalWidthX - Private DICT `nominalWidthX`.
 * @param defaultWidthX - Private DICT `defaultWidthX`.
 * @param subrs - Optional local and global Subrs INDEXes.
 * @returns Width in unscaled charstring units, or `undefined` when undeterminable/unsupported.
 * @throws This function does not throw.
 */
const resolveType2CharStringWidth = (
  bytes: Uint8Array,
  nominalWidthX: number,
  defaultWidthX: number,
  subrs?: { globalSubrs?: CffIndexInfo; localSubrs?: CffIndexInfo },
): number | undefined => {
  const stack: number[] = [];
  const frames: Array<{ bytes: Uint8Array; pos: number }> = [{ bytes, pos: 0 }];
  let steps = 0;

  while (frames.length > 0) {
    steps += 1;
    if (steps > TYPE2_MAX_STEPS) return undefined;
    const frame = frames[frames.length - 1];
    if (frame === undefined) return undefined;
    if (frame.pos >= frame.bytes.length) {
      if (frames.length === 1) return undefined;
      frames.pop();
      continue;
    }
    const b0 = frame.bytes[frame.pos] ?? 0;
    if (b0 === TYPE2_NUM_BYTES_SHORTINT) {
      if (frame.pos + 3 > frame.bytes.length) return undefined;
      const raw = ((frame.bytes[frame.pos + 1] ?? 0) << 8) | (frame.bytes[frame.pos + 2] ?? 0);
      stack.push(raw >= TYPE2_SHORTINT_BIAS ? raw - TYPE2_SHORTINT_MODULO : raw);
      frame.pos += 3;
      continue;
    }
    if (b0 === TYPE2_NUM_BYTES_FIXED) {
      if (frame.pos + 5 > frame.bytes.length) return undefined;
      const raw =
        (((frame.bytes[frame.pos + 1] ?? 0) << 24)
          | ((frame.bytes[frame.pos + 2] ?? 0) << 16)
          | ((frame.bytes[frame.pos + 3] ?? 0) << 8)
          | (frame.bytes[frame.pos + 4] ?? 0)) >> 0;
      stack.push(raw / TYPE2_FIXED_DIVISOR);
      frame.pos += 5;
      continue;
    }
    if (b0 >= 32 && b0 <= 246) {
      stack.push(b0 - 139);
      frame.pos += 1;
      continue;
    }
    if (b0 >= 247 && b0 <= 250) {
      if (frame.pos + 2 > frame.bytes.length) return undefined;
      stack.push((b0 - 247) * 256 + (frame.bytes[frame.pos + 1] ?? 0) + 108);
      frame.pos += 2;
      continue;
    }
    if (b0 >= 251 && b0 <= 254) {
      if (frame.pos + 2 > frame.bytes.length) return undefined;
      stack.push(-(b0 - 251) * 256 - (frame.bytes[frame.pos + 1] ?? 0) - 108);
      frame.pos += 2;
      continue;
    }
    if (b0 === TYPE2_BYTE_ESCAPE) {
      if (frame.pos + 1 >= frame.bytes.length) return undefined;
      const escapeOperator = frame.bytes[frame.pos + 1] ?? -1;
      frame.pos += 2;
      if (!applyType2EscapeOperator(stack, escapeOperator)) return undefined;
      continue;
    }
    frame.pos += 1;
    switch (b0) {
      case TYPE2_OP_HSTEM:
      case TYPE2_OP_VSTEM:
      case TYPE2_OP_HSTEMHM:
      case TYPE2_OP_VSTEMHM:
      case TYPE2_OP_HINTMASK:
      case TYPE2_OP_CNTRMASK: {
        if (stack.length === 0) return defaultWidthX;
        if (stack.length % 2 === 1) return nominalWidthX + (stack[0] ?? 0);
        return defaultWidthX;
      }
      case TYPE2_OP_RMOVETO: {
        if (stack.length === 3) return nominalWidthX + (stack[0] ?? 0);
        if (stack.length === 2) return defaultWidthX;
        return undefined;
      }
      case TYPE2_OP_HMOVETO:
      case TYPE2_OP_VMOVETO: {
        if (stack.length === 2) return nominalWidthX + (stack[0] ?? 0);
        if (stack.length === 1) return defaultWidthX;
        return undefined;
      }
      case TYPE2_OP_ENDCHAR: {
        if (stack.length === 5 || stack.length === 1) return nominalWidthX + (stack[0] ?? 0);
        if (stack.length === 0 || stack.length === 4) return defaultWidthX;
        return undefined;
      }
      case TYPE2_OP_CALLSUBR: {
        const relativeIndex = stack.pop();
        const localSubrs = subrs?.localSubrs;
        if (relativeIndex === undefined || !Number.isFinite(relativeIndex) || localSubrs === undefined) {
          return undefined;
        }
        const index = Math.trunc(relativeIndex) + computeType2SubrBias(localSubrs.count);
        const subroutine = localSubrs.getItem(index);
        if (subroutine === undefined || frames.length - 1 >= TYPE2_MAX_SUBR_DEPTH) return undefined;
        frames.push({ bytes: subroutine, pos: 0 });
        break;
      }
      case TYPE2_OP_CALLGSUBR: {
        const relativeIndex = stack.pop();
        const globalSubrs = subrs?.globalSubrs;
        if (relativeIndex === undefined || !Number.isFinite(relativeIndex) || globalSubrs === undefined) {
          return undefined;
        }
        const index = Math.trunc(relativeIndex) + computeType2SubrBias(globalSubrs.count);
        const subroutine = globalSubrs.getItem(index);
        if (subroutine === undefined || frames.length - 1 >= TYPE2_MAX_SUBR_DEPTH) return undefined;
        frames.push({ bytes: subroutine, pos: 0 });
        break;
      }
      case TYPE2_OP_RETURN:
        if (frames.length === 1) return undefined;
        frames.pop();
        break;
      default:
        return undefined;
    }
  }
  return undefined;
};

/**
 * Extracts glyph advance widths from a standalone CFF/Type1C/CIDFontType0C
 * program (or OpenType `CFF ` table), scaled to 1000-unit PDF glyph space.
 *
 * @param cffBytes - Bare CFF bytes or an OpenType (`OTTO`) font program.
 * @returns Widths indexed by GID (NaN for charstrings whose width cannot be determined), or `undefined` when malformed.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const widths = extractCffGlyphWidths(cffBytes);
 * const gidWidth = widths?.[1]; // 1000-unit glyph space width
 * ```
 */
export const extractCffGlyphWidths = (cffBytes: Uint8Array): number[] | undefined => {
  const cff = extractCffBytes(cffBytes);
  if (cff === undefined || cff.length < CFF_HEADER_MIN_SIZE) return undefined;
  const major = cff[0] ?? 0;
  const hdrSize = cff[2] ?? 0;
  if (major !== CFF_MAJOR_V1 || hdrSize < CFF_HEADER_MIN_SIZE || hdrSize >= cff.length) {
    return undefined;
  }
  const nameIndex = parseCffIndex(cff, hdrSize);
  if (nameIndex === undefined) return undefined;
  const topDictIndex = parseCffIndex(cff, nameIndex.nextOffset);
  if (topDictIndex === undefined || topDictIndex.count < 1) return undefined;
  const stringIndex = parseCffIndex(cff, topDictIndex.nextOffset);
  if (stringIndex === undefined) return undefined;
  const topDictBytes = topDictIndex.getItem(0);
  if (topDictBytes === undefined) return undefined;
  const topDict = parseCffTopDict(topDictBytes);
  if (topDict.charStringsOffset === undefined) return undefined;
  const charStringsIndex = parseCffIndex(cff, topDict.charStringsOffset);
  if (charStringsIndex === undefined || charStringsIndex.count < 1) return undefined;

  const globalSubrsIndex = parseCffIndex(cff, stringIndex.nextOffset);
  if (globalSubrsIndex === undefined) return undefined;

  type WidthContext = {
    defaultWidthX: number;
    nominalWidthX: number;
    localSubrs?: CffIndexInfo;
    pdfScale: number;
  };
  const topPrivate = topDict.privateOffset !== undefined && topDict.privateSize !== undefined
    ? parseCffPrivateDict(cff, topDict.privateOffset, topDict.privateSize)
    : { defaultWidthX: 0, nominalWidthX: 0 };
  const topFontMatrixA = topDict.fontMatrix?.[0];
  const topContext: WidthContext = {
    defaultWidthX: topPrivate.defaultWidthX,
    nominalWidthX: topPrivate.nominalWidthX,
    ...(topPrivate.localSubrs !== undefined && { localSubrs: topPrivate.localSubrs }),
    pdfScale: (topFontMatrixA ?? CFF_DEFAULT_FONT_MATRIX_A) * PDF_WIDTH_SCALE,
  };

  let fdSelect: Uint8Array | undefined;
  let fdContexts: WidthContext[] | undefined;
  if (
    topDict.isCidKeyed
    && topDict.fdArrayOffset !== undefined
    && topDict.fdSelectOffset !== undefined
  ) {
    const fdArrayIndex = parseCffIndex(cff, topDict.fdArrayOffset);
    if (fdArrayIndex === undefined || fdArrayIndex.count < 1) return undefined;
    fdSelect = parseCffFdSelect(cff, topDict.fdSelectOffset, charStringsIndex.count);
    if (fdSelect === undefined) return undefined;
    fdContexts = [];
    for (let fdIndex = 0; fdIndex < fdArrayIndex.count; fdIndex += 1) {
      const fdBytes = fdArrayIndex.getItem(fdIndex);
      if (fdBytes === undefined) return undefined;
      const fdDict = parseCffTopDict(fdBytes);
      const fdPrivate = fdDict.privateOffset !== undefined && fdDict.privateSize !== undefined
        ? parseCffPrivateDict(cff, fdDict.privateOffset, fdDict.privateSize)
        : { defaultWidthX: 0, nominalWidthX: 0 };
      const fdFontMatrixA = fdDict.fontMatrix?.[0];
      const pdfScale = fdFontMatrixA !== undefined
        ? (topFontMatrixA ?? 1) * fdFontMatrixA * PDF_WIDTH_SCALE
        : (topFontMatrixA ?? CFF_DEFAULT_FONT_MATRIX_A) * PDF_WIDTH_SCALE;
      fdContexts.push({
        defaultWidthX: fdPrivate.defaultWidthX,
        nominalWidthX: fdPrivate.nominalWidthX,
        ...(fdPrivate.localSubrs !== undefined && { localSubrs: fdPrivate.localSubrs }),
        pdfScale,
      });
    }
  }

  const widths: number[] = [];
  for (let gid = 0; gid < charStringsIndex.count; gid += 1) {
    const charString = charStringsIndex.getItem(gid);
    if (charString === undefined) return undefined;
    let context = topContext;
    if (fdContexts !== undefined && fdSelect !== undefined) {
      const fdIndex = fdSelect[gid];
      const selected = fdIndex === undefined ? undefined : fdContexts[fdIndex];
      if (selected === undefined) return undefined;
      context = selected;
    }
    const width = resolveType2CharStringWidth(
      charString,
      context.nominalWidthX,
      context.defaultWidthX,
      {
        globalSubrs: globalSubrsIndex,
        ...(context.localSubrs !== undefined && { localSubrs: context.localSubrs }),
      },
    );
    widths.push(width === undefined ? Number.NaN : width * context.pdfScale);
  }
  return widths;
};

/**
 * Builds a glyph-name → GID map for a non-CID CFF/Type1C or OpenType-CFF font.
 *
 * @param data - Bare CFF or OpenType (`OTTO`) font bytes.
 * @returns Glyph name to GID map, or `undefined` when the font is malformed/CID-keyed.
 * @throws This function does not throw.
 */
export const parseCffSimpleGlyphNameToGid = (data: Uint8Array): ReadonlyMap<string, number> | undefined => {
  const names = parseCffSimpleGlyphNameList(data);
  if (names === undefined) return undefined;
  const map = new Map<string, number>();
  for (let gid = 0; gid < names.length; gid += 1) {
    const name = names[gid];
    if (name !== undefined && !map.has(name)) map.set(name, gid);
  }
  return map;
};

/**
 * Parses a resolved PDF `/W` array (`c [w1 w2 ...]` and `cFirst cLast w`) into
 * lookup entries.
 *
 * @param items - Resolved `/W` array items as numbers or number arrays.
 * @returns Parsed CID width entries, or `undefined` when malformed.
 * @throws This function does not throw.
 */
export const parseCidWidthEntries = (
  items: ReadonlyArray<RawCidWidthItem>,
): CidWidthEntry[] | undefined => {
  const entries: CidWidthEntry[] = [];
  let i = 0;
  while (i < items.length) {
    const first = items[i];
    i += 1;
    if (typeof first !== 'number' || !Number.isInteger(first) || first < 0) return undefined;
    if (i >= items.length) return undefined;
    const second = items[i];
    if (Array.isArray(second)) {
      i += 1;
      const widths: number[] = [];
      for (const value of second) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
        widths.push(value);
      }
      entries.push({ kind: 'list', firstCid: first, widths });
      continue;
    }
    if (typeof second !== 'number' || !Number.isInteger(second) || second < first) return undefined;
    i += 1;
    if (i >= items.length) return undefined;
    const width = items[i];
    i += 1;
    if (typeof width !== 'number' || !Number.isFinite(width)) return undefined;
    entries.push({ kind: 'range', firstCid: first, lastCid: second, width });
  }
  return entries;
};

/**
 * Resolves the declared width for a simple-font character code or CID from a
 * PDF font dictionary declaration.
 *
 * @param declaration - Parsed PDF font width declaration.
 * @param code - Character code (simple) or CID (CIDFont).
 * @returns Declared width in 1000-unit PDF glyph space, or `undefined` when undeterminable.
 * @throws This function does not throw.
 */
export const resolveDeclaredFontWidth = (
  declaration: PdfFontWidthDeclaration,
  code: number,
): number | undefined => {
  if (declaration.kind === 'simple') {
    const index = code - declaration.firstChar;
    const withinArray = index >= 0 && index < declaration.widths.length
      && (declaration.lastChar === undefined || code <= declaration.lastChar);
    if (withinArray) {
      const width = declaration.widths[index];
      return width !== undefined && Number.isFinite(width) ? width : undefined;
    }
    return declaration.missingWidth;
  }
  let resolved = declaration.dw;
  let found = false;
  for (const entry of declaration.entries) {
    if (entry.kind === 'range') {
      if (code >= entry.firstCid && code <= entry.lastCid) {
        resolved = entry.width;
        found = true;
      }
      continue;
    }
    const index = code - entry.firstCid;
    if (index >= 0 && index < entry.widths.length) {
      const width = entry.widths[index];
      if (width !== undefined && Number.isFinite(width)) {
        resolved = width;
        found = true;
      }
    }
  }
  return found || Number.isFinite(resolved) ? resolved : undefined;
};

/**
 * Compares PDF font dictionary declared widths against embedded font glyph
 * widths for every used glyph code/CID (ISO 15930-7 §6.5.3).
 *
 * @param input - Declared/embedded widths, used codes, and code→GID resolver.
 * @returns Array of `R-FONT-WIDTH` violations (empty when consistent).
 * @throws This function does not throw.
 */
export const evaluateFontGlyphWidths = (input: FontGlyphWidthCheckInput): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const tolerance = input.tolerance ?? FONT_WIDTH_TOLERANCE;
  const seenCodes = new Set<number>();
  for (const code of input.usedCodes) {
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);
    const declaredWidth = resolveDeclaredFontWidth(input.declared, code);
    if (declaredWidth === undefined) continue;
    const gid = input.resolveGlyphId(code);
    if (gid === undefined || gid < 0 || gid >= input.embeddedWidths.length) continue;
    const embeddedWidth = input.embeddedWidths[gid];
    if (embeddedWidth === undefined || !Number.isFinite(embeddedWidth)) continue;
    if (Math.abs(declaredWidth - embeddedWidth) <= tolerance) continue;
    const codeLabel = input.declared.kind === 'simple' ? `character code ${code}` : `CID ${code}`;
    violations.push({
      ruleId: 'R-FONT-WIDTH',
      message: `Font "${input.fontLabel}" ${codeLabel} declared width ${declaredWidth} does not match embedded glyph width ${embeddedWidth} (ISO 15930-7 §6.5.3)`,
      objectRef: input.location,
    });
  }
  return violations;
};
