/**
 * Glyph width cross-validation between PDF font dictionaries (`Widths`, `W`,
 * `DW`) and embedded font programs (`hmtx`, CFF CharStrings) per
 * ISO 15930-7:2010 §6.5.3.
 *
 * @module pdfx4/font-widths
 */

import {
  extractCffBytes,
  parseCffDictEntries,
  parseCffIndex,
  parseCffSimpleGlyphNameList,
  parseCffTopDict,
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
const CFF_PRIVATE_DEFAULT_WIDTH_X = 20;
const CFF_PRIVATE_NOMINAL_WIDTH_X = 21;

const TYPE2_NUM_BYTES_SHORTINT = 28;
const TYPE2_NUM_BYTES_LONGINT = 29;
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
  const metricsBytes = numberOfHMetrics * SFNT_HMTX_RECORD_SIZE;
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

const resolveType2CharStringWidth = (
  bytes: Uint8Array,
  nominalWidthX: number,
  defaultWidthX: number,
): number | undefined => {
  const stack: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 === TYPE2_NUM_BYTES_SHORTINT) {
      if (i + 3 > bytes.length) return undefined;
      const raw = ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      stack.push(raw >= TYPE2_SHORTINT_BIAS ? raw - TYPE2_SHORTINT_MODULO : raw);
      i += 3;
      continue;
    }
    if (b0 === TYPE2_NUM_BYTES_LONGINT) {
      if (i + 5 > bytes.length) return undefined;
      const raw =
        (((bytes[i + 1] ?? 0) << 24)
          | ((bytes[i + 2] ?? 0) << 16)
          | ((bytes[i + 3] ?? 0) << 8)
          | (bytes[i + 4] ?? 0)) >> 0;
      stack.push(raw);
      i += 5;
      continue;
    }
    if (b0 === TYPE2_NUM_BYTES_FIXED) {
      if (i + 5 > bytes.length) return undefined;
      const raw =
        (((bytes[i + 1] ?? 0) << 24)
          | ((bytes[i + 2] ?? 0) << 16)
          | ((bytes[i + 3] ?? 0) << 8)
          | (bytes[i + 4] ?? 0)) >> 0;
      stack.push(raw / TYPE2_FIXED_DIVISOR);
      i += 5;
      continue;
    }
    if (b0 >= 32 && b0 <= 246) {
      stack.push(b0 - 139);
      i += 1;
      continue;
    }
    if (b0 >= 247 && b0 <= 250) {
      if (i + 2 > bytes.length) return undefined;
      stack.push((b0 - 247) * 256 + (bytes[i + 1] ?? 0) + 108);
      i += 2;
      continue;
    }
    if (b0 >= 251 && b0 <= 254) {
      if (i + 2 > bytes.length) return undefined;
      stack.push(-(b0 - 251) * 256 - (bytes[i + 1] ?? 0) - 108);
      i += 2;
      continue;
    }
    if (b0 === TYPE2_BYTE_ESCAPE) {
      return undefined;
    }
    i += 1;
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
      case TYPE2_OP_CALLSUBR:
      case TYPE2_OP_CALLGSUBR:
      case TYPE2_OP_RETURN:
        return undefined;
      default: {
        // hlineto/vlineto/rlineto etc. are variable-argument ops; width is
        // present when the first operand count differs by one from expected.
        if (stack.length > 0 && stack.length % 2 === 1) {
          return nominalWidthX + (stack[0] ?? 0);
        }
        return stack.length === 0 ? defaultWidthX : undefined;
      }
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

  let defaultWidthX = 0;
  let nominalWidthX = 0;
  if (
    topDict.privateOffset !== undefined
    && topDict.privateSize !== undefined
    && topDict.privateOffset + topDict.privateSize <= cff.length
  ) {
    const privateDict = cff.subarray(topDict.privateOffset, topDict.privateOffset + topDict.privateSize);
    for (const { operator, operands } of parseCffDictEntries(privateDict)) {
      if (operator === CFF_PRIVATE_DEFAULT_WIDTH_X && operands.length > 0) {
        const value = operands[0];
        if (value !== undefined && Number.isFinite(value)) defaultWidthX = value;
      } else if (operator === CFF_PRIVATE_NOMINAL_WIDTH_X && operands.length > 0) {
        const value = operands[0];
        if (value !== undefined && Number.isFinite(value)) nominalWidthX = value;
      }
    }
  }
  const fontMatrixA = topDict.fontMatrix?.[0] ?? CFF_DEFAULT_FONT_MATRIX_A;
  const pdfScale = fontMatrixA * PDF_WIDTH_SCALE;

  const widths: number[] = [];
  for (let gid = 0; gid < charStringsIndex.count; gid += 1) {
    const charString = charStringsIndex.getItem(gid);
    if (charString === undefined) return undefined;
    const width = resolveType2CharStringWidth(charString, nominalWidthX, defaultWidthX);
    widths.push(width === undefined ? Number.NaN : width * pdfScale);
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
