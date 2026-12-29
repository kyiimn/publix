/**
 * Pure PDF/X-4 validation rules shared by snippet lint and final validator.
 *
 * Both readers convert their object models into {@link RuleNode} values and
 * content operations, then invoke these functions. No I/O happens here.
 *
 * @module pdfx4/rules
 */

import {
  getOperandName,
  normalizeDeviceColorSpaceName,
  type ContentOperand,
  type ContentOperation,
} from '../pdf-content-reader.js';
import { formatErrorMessage } from '@publix/dto';
import { isValidHttpUrl } from '@publix/core';
import { getIccColorSpaceChannelCount, getIccProfileId, inspectIccProfile } from '@publix/imaging';
import { parseJpxStream, type JpxColorSpec, type JpxParseResult } from './jpx-parser.js';
import { isPdfDelimiterCode } from '../xref-tokenizer.js';
import {
  UTF8_FATAL_DECODER,
  decodePdfNameBytes,
} from '../pdf-object-tree.js';
import { MAX_PDF_NAME_BYTES } from './pdf-stream-decode.js';
import {
  checkDeviceNColorSpace,
  checkX1aDeviceNAttributes,
  createSpotColorRegistry,
  registerSpotColorSeparation,
  validateIccProfileBytes,
  type SpotColorRegistryState,
} from './spot-color-registry.js';
import { CMYK_CHANNEL_COUNT, SEPARATION_CS_ARRAY_LEN, type SpotColorPolicy } from './types.js';
import { decodeCmapBytes, type ParsedCmap } from './cmap-parser.js';
import type { PdfxProfile } from '../pdfx/types.js';
import type { Pdfx1aVersion } from '../pdfx1a/types.js';
import type { PdfFontWidthDeclaration } from './font-widths.js';

/** PDF Reference 1.6 Appendix C.1 structural limits. */
const MAX_CONTENT_STRING_BYTES = 32_767;
const MAX_Q_NESTING_DEPTH = 28;

const resolvedRgbOrLabChannelCount = getIccColorSpaceChannelCount('RGB ');
if (resolvedRgbOrLabChannelCount === undefined) {
  throw new Error('Missing ICC channel count for RGB ');
}
const resolvedGrayChannelCount = getIccColorSpaceChannelCount('GRAY');
if (resolvedGrayChannelCount === undefined) {
  throw new Error('Missing ICC channel count for GRAY');
}

/** ICC data colour-space channel counts shared with `pdf-resource-walker.ts`. */
const ICC_CHANNELS_CMYK = CMYK_CHANNEL_COUNT;
export const ICC_CHANNELS_RGB_OR_LAB = resolvedRgbOrLabChannelCount;
export const ICC_CHANNELS_GRAY = resolvedGrayChannelCount;

const normalizeIntentColorSpaceFamily = (value: string): string => {
  if (value === 'DeviceCMYK' || value === 'CMYK') return 'CMYK';
  if (value === 'DeviceGray' || value === 'Gray' || value === 'GRAY') return 'Gray';
  if (value === 'DeviceRGB' || value === 'RGB' || value === 'RGB ') return 'RGB';
  return value;
};

const getOutputIntentChannelCountForRules = (intentFamily: string): number | undefined => {
  if (intentFamily === 'CMYK') return ICC_CHANNELS_CMYK;
  if (intentFamily === 'Gray') return ICC_CHANNELS_GRAY;
  if (intentFamily === 'RGB') return ICC_CHANNELS_RGB_OR_LAB;
  return undefined;
};

/** PDF 1.6 §4.5.5 colour-space array length contracts. */
const DEVICEN_MIN_ARRAY_LEN = 4;
const DEVICEN_MAX_ARRAY_LEN = 5;

/** TrueType FontDescriptor Symbolic / Nonsymbolic flag bits (PDF 1.6 Table 5.20). */
export const FONT_FLAG_SYMBOLIC = 4;
export const FONT_FLAG_NONSYMBOLIC = 32;

/** PDF 1.6 §3.2.4 unescaped printable ASCII range for Name bytes (`!`..`~`). */
const MIN_PRINTABLE_NAME_BYTE = 33;
const MAX_PRINTABLE_NAME_BYTE = 126;
const BYTE_NULL = 0x00;
const MAX_CONTROL_NAME_BYTE = 0x1f;
const BYTE_DEL = 0x7f;
const BYTE_HASH = 0x23;
const BYTE_MASK = 0xff;
const HEX_RADIX = 16;

/** PDF Reference 1.6 Table 6.2 halftone dictionary types permitted in PDF/X-4. */
const HALFTONE_TYPE_SPOT = 1;
const HALFTONE_TYPE_MULTI = 5;

/** PDF Reference 1.6 Table 5.3 text rendering mode bounds (`Tr`). */
const MIN_TEXT_RENDER_MODE = 0;
const MAX_TEXT_RENDER_MODE = 7;

/** Simple single-byte encoding ranges (PDF 1.6 Table D.2). */
const SIMPLE_ENC_ASCII_MIN = 0x20;
const SIMPLE_ENC_ASCII_MAX = 0x7e;
const SIMPLE_ENC_HIGH_MIN = 0x80;
const WIN_ANSI_UPPER_MIN = 0xa0;
const MAC_ROMAN_APPLE_LOGO = 0xf0;
const SIMPLE_ENC_BYTE_MAX = 0xff;
const ASCII_DIGIT_MIN = 0x30;
const ASCII_DIGIT_MAX = 0x39;
const ASCII_UPPER_MIN = 0x41;
const ASCII_UPPER_MAX = 0x5a;
const ASCII_LOWER_MIN = 0x61;
const ASCII_LOWER_MAX = 0x7a;
const CODE_QUOTE_RIGHT = 0x27;
const CODE_QUOTE_LEFT = 0x60;
/** Byte stride of each 16-bit CID/GID entry in Identity-H/V text and `CIDToGIDMap`. */
export const CID_BYTE_STRIDE = 2;
const BYTE_SHIFT_BITS = 8;

/** Adobe Standard / WinAnsi / MacRoman ASCII punctuation glyph names (PDF 1.6 Table D.2). */
const ASCII_PUNCT_GLYPH_NAMES: Readonly<Record<number, string>> = {
  0x20: 'space', 0x21: 'exclam', 0x22: 'quotedbl', 0x23: 'numbersign',
  0x24: 'dollar', 0x25: 'percent', 0x26: 'ampersand', 0x27: 'quotesingle',
  0x28: 'parenleft', 0x29: 'parenright', 0x2a: 'asterisk', 0x2b: 'plus',
  0x2c: 'comma', 0x2d: 'hyphen', 0x2e: 'period', 0x2f: 'slash',
  0x3a: 'colon', 0x3b: 'semicolon', 0x3c: 'less', 0x3d: 'equal',
  0x3e: 'greater', 0x3f: 'question', 0x40: 'at',
  0x5b: 'bracketleft', 0x5c: 'backslash', 0x5d: 'bracketright',
  0x5e: 'asciicircum', 0x5f: 'underscore', 0x60: 'grave',
  0x7b: 'braceleft', 0x7c: 'bar', 0x7d: 'braceright', 0x7e: 'asciitilde',
};

const DIGIT_GLYPH_NAMES: ReadonlyArray<string> = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
];

/** SFNT / OpenType / TrueType binary table constants. */
const SFNT_VERSION_TRUETYPE = 0x00010000;
const SFNT_VERSION_TRUE = 0x74727565; // 'true'
const SFNT_VERSION_TYP1 = 0x74797031; // 'typ1'
const SFNT_VERSION_OTTO = 0x4f54544f; // 'OTTO' (OpenType CFF)
const SFNT_HEADER_SIZE = 12;
const SFNT_NUM_TABLES_OFFSET = 4;
const SFNT_TABLE_RECORD_SIZE = 16;
const SFNT_TABLE_OFFSET_FIELD = 8;
const SFNT_TABLE_LENGTH_FIELD = 12;
const CMAP_HEADER_SIZE = 4;
const CMAP_NUM_TABLES_OFFSET = 2;
const CMAP_ENCODING_RECORD_SIZE = 8;
const CMAP_ENCODING_RECORD_ENCODING_OFFSET = 2;
const CMAP_SUBTABLE_OFFSET_FIELD = 4;
const CMAP_MIN_SUBTABLE_BYTES = 2;
const CMAP_FORMAT0_MIN_BYTES = 262;
const CMAP_SHORT_LENGTH_OFFSET = 2;
const CMAP_SHORT_MIN_BYTES = 6;
const CMAP_LONG_LENGTH_OFFSET = 4;
const CMAP_LONG_MIN_BYTES = 12;
const CMAP_VARIATION_LENGTH_OFFSET = 2;
const CMAP_VARIATION_MIN_BYTES = 10;
const CMAP_PLATFORM_MAC = 1;
const CMAP_PLATFORM_WIN = 3;
const CMAP_ENCODING_MAC_ROMAN = 0;
const CMAP_ENCODING_SYMBOL = 0;
const CMAP_SHORT_LENGTH_FORMATS: ReadonlySet<number> = new Set([0, 2, 4, 6]);
const CMAP_LONG_LENGTH_FORMATS: ReadonlySet<number> = new Set([8, 10, 12, 13]);
const CMAP_FORMAT_VARIATION = 14;
const MAXP_MIN_SIZE = 6;
const MAXP_VERSION_05 = 0x00005000;
const MAXP_VERSION_10 = 0x00010000;
const MAXP_NUM_GLYPHS_OFFSET = 4;
const PFB_MARKER_BYTE = 0x80;
const PFB_MARKER_HEADER_SIZE = 2;
const PFB_SEG_ASCII = 0x01;
const PFB_SEG_BINARY = 0x02;
const PFB_HEADER_SIZE = 6;
const PFB_SEGMENT_LENGTH_OFFSET = 2;
const PFA_MAGIC_PS_ADOBE = '%!PS-AdobeFont-';
const PFA_MAGIC_TYPE1 = '%!FontType1-';
const CFF_MAJOR_V1 = 1;
const CFF_HEADER_MIN_SIZE = 4;
const CFF_OFFSIZE_MIN = 1;
const CFF_OFFSIZE_MAX = 4;
const CFF_INDEX_COUNT_SIZE = 2;
const CFF_INDEX_HEADER_SIZE = 3;
const CFF_INDEX_FIRST_OFFSET = 1;
const INDEXED_HIVAL_MIN = 0;
const INDEXED_HIVAL_MAX = 255;
const CIE_WHITEPOINT_COMPONENTS = 3;

/** PDF Reference 1.6 Table 5.3 graphics text rendering modes that paint fill/stroke. */
const TR_FILL_MODES: ReadonlySet<number> = new Set([0, 2, 4, 6]);
const TR_STROKE_MODES: ReadonlySet<number> = new Set([1, 2, 5, 6]);

/** Exact defined high-byte codes in Adobe StandardEncoding (PDF 1.6 Table D.2). */
const STANDARD_ENCODING_HIGH_CODES: ReadonlySet<number> = new Set([
  0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0xac, 0xad, 0xae, 0xaf,
  0xb1, 0xb2, 0xb3, 0xb4, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xbb, 0xbc, 0xbd, 0xbf,
  0xc1, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  0xd0,
  0xe1, 0xe3, 0xe8, 0xe9, 0xea, 0xeb,
  0xf1, 0xf5, 0xf8, 0xf9, 0xfa, 0xfb,
]);

/** Defined middle-block codes in WinAnsiEncoding (0x80–0x9F, PDF 1.6 Table D.2). */
const WIN_ANSI_MID_CODES: ReadonlySet<number> = new Set([
  0x80, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c,
  0x8e, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b,
  0x9c, 0x9e, 0x9f,
]);

/** High-byte (0x80–0xFF) glyph names for WinAnsiEncoding (PDF 1.6 Annex D Table D.2). */
const WIN_ANSI_HIGH_GLYPH_NAMES: Readonly<Record<number, string>> = {
  0x80: 'Euro', 0x82: 'quotesinglbase', 0x83: 'florin', 0x84: 'quotedblbase',
  0x85: 'ellipsis', 0x86: 'dagger', 0x87: 'daggerdbl', 0x88: 'circumflex',
  0x89: 'perthousand', 0x8a: 'Scaron', 0x8b: 'guilsinglleft', 0x8c: 'OE',
  0x8e: 'Zcaron', 0x91: 'quoteleft', 0x92: 'quoteright', 0x93: 'quotedblleft',
  0x94: 'quotedblright', 0x95: 'bullet', 0x96: 'endash', 0x97: 'emdash',
  0x98: 'tilde', 0x99: 'trademark', 0x9a: 'scaron', 0x9b: 'guilsinglright',
  0x9c: 'oe', 0x9e: 'zcaron', 0x9f: 'Ydieresis',
  0xa0: 'space', 0xa1: 'exclamdown', 0xa2: 'cent', 0xa3: 'sterling',
  0xa4: 'currency', 0xa5: 'yen', 0xa6: 'brokenbar', 0xa7: 'section',
  0xa8: 'dieresis', 0xa9: 'copyright', 0xaa: 'ordfeminine', 0xab: 'guillemotleft',
  0xac: 'logicalnot', 0xad: 'hyphen', 0xae: 'registered', 0xaf: 'macron',
  0xb0: 'degree', 0xb1: 'plusminus', 0xb2: 'twosuperior', 0xb3: 'threesuperior',
  0xb4: 'acute', 0xb5: 'mu', 0xb6: 'paragraph', 0xb7: 'periodcentered',
  0xb8: 'cedilla', 0xb9: 'onesuperior', 0xba: 'ordmasculine', 0xbb: 'guillemotright',
  0xbc: 'onequarter', 0xbd: 'onehalf', 0xbe: 'threequarters', 0xbf: 'questiondown',
  0xc0: 'Agrave', 0xc1: 'Aacute', 0xc2: 'Acircumflex', 0xc3: 'Atilde',
  0xc4: 'Adieresis', 0xc5: 'Aring', 0xc6: 'AE', 0xc7: 'Ccedilla',
  0xc8: 'Egrave', 0xc9: 'Eacute', 0xca: 'Ecircumflex', 0xcb: 'Edieresis',
  0xcc: 'Igrave', 0xcd: 'Iacute', 0xce: 'Icircumflex', 0xcf: 'Idieresis',
  0xd0: 'Eth', 0xd1: 'Ntilde', 0xd2: 'Ograve', 0xd3: 'Oacute',
  0xd4: 'Ocircumflex', 0xd5: 'Otilde', 0xd6: 'Odieresis', 0xd7: 'multiply',
  0xd8: 'Oslash', 0xd9: 'Ugrave', 0xda: 'Uacute', 0xdb: 'Ucircumflex',
  0xdc: 'Udieresis', 0xdd: 'Yacute', 0xde: 'Thorn', 0xdf: 'germandbls',
  0xe0: 'agrave', 0xe1: 'aacute', 0xe2: 'acircumflex', 0xe3: 'atilde',
  0xe4: 'adieresis', 0xe5: 'aring', 0xe6: 'ae', 0xe7: 'ccedilla',
  0xe8: 'egrave', 0xe9: 'eacute', 0xea: 'ecircumflex', 0xeb: 'edieresis',
  0xec: 'igrave', 0xed: 'iacute', 0xee: 'icircumflex', 0xef: 'idieresis',
  0xf0: 'eth', 0xf1: 'ntilde', 0xf2: 'ograve', 0xf3: 'oacute',
  0xf4: 'ocircumflex', 0xf5: 'otilde', 0xf6: 'odieresis', 0xf7: 'divide',
  0xf8: 'oslash', 0xf9: 'ugrave', 0xfa: 'uacute', 0xfb: 'ucircumflex',
  0xfc: 'udieresis', 0xfd: 'yacute', 0xfe: 'thorn', 0xff: 'ydieresis',
};

/** High-byte (0x80–0xFF) glyph names for MacRomanEncoding (PDF 1.6 Annex D Table D.2; 0xF0 undefined). */
const MAC_ROMAN_HIGH_GLYPH_NAMES: Readonly<Record<number, string>> = {
  0x80: 'Adieresis', 0x81: 'Aring', 0x82: 'Ccedilla', 0x83: 'Eacute',
  0x84: 'Ntilde', 0x85: 'Odieresis', 0x86: 'Udieresis', 0x87: 'aacute',
  0x88: 'agrave', 0x89: 'acircumflex', 0x8a: 'adieresis', 0x8b: 'atilde',
  0x8c: 'aring', 0x8d: 'ccedilla', 0x8e: 'eacute', 0x8f: 'egrave',
  0x90: 'ecircumflex', 0x91: 'edieresis', 0x92: 'iacute', 0x93: 'igrave',
  0x94: 'icircumflex', 0x95: 'idieresis', 0x96: 'ntilde', 0x97: 'oacute',
  0x98: 'ograve', 0x99: 'ocircumflex', 0x9a: 'odieresis', 0x9b: 'otilde',
  0x9c: 'uacute', 0x9d: 'ugrave', 0x9e: 'ucircumflex', 0x9f: 'udieresis',
  0xa0: 'dagger', 0xa1: 'degree', 0xa2: 'cent', 0xa3: 'sterling',
  0xa4: 'section', 0xa5: 'bullet', 0xa6: 'paragraph', 0xa7: 'germandbls',
  0xa8: 'registered', 0xa9: 'copyright', 0xaa: 'trademark', 0xab: 'acute',
  0xac: 'dieresis', 0xad: 'notequal', 0xae: 'AE', 0xaf: 'Oslash',
  0xb0: 'infinity', 0xb1: 'plusminus', 0xb2: 'lessequal', 0xb3: 'greaterequal',
  0xb4: 'yen', 0xb5: 'mu', 0xb6: 'partialdiff', 0xb7: 'summation',
  0xb8: 'product', 0xb9: 'pi', 0xba: 'integral', 0xbb: 'ordfeminine',
  0xbc: 'ordmasculine', 0xbd: 'Omega', 0xbe: 'ae', 0xbf: 'oslash',
  0xc0: 'questiondown', 0xc1: 'exclamdown', 0xc2: 'logicalnot', 0xc3: 'radical',
  0xc4: 'florin', 0xc5: 'approxequal', 0xc6: 'Delta', 0xc7: 'guillemotleft',
  0xc8: 'guillemotright', 0xc9: 'ellipsis', 0xca: 'space', 0xcb: 'Agrave',
  0xcc: 'Atilde', 0xcd: 'Otilde', 0xce: 'OE', 0xcf: 'oe',
  0xd0: 'endash', 0xd1: 'emdash', 0xd2: 'quotedblleft', 0xd3: 'quotedblright',
  0xd4: 'quoteleft', 0xd5: 'quoteright', 0xd6: 'divide', 0xd7: 'lozenge',
  0xd8: 'ydieresis', 0xd9: 'Ydieresis', 0xda: 'fraction', 0xdb: 'currency',
  0xdc: 'guilsinglleft', 0xdd: 'guilsinglright', 0xde: 'fi', 0xdf: 'fl',
  0xe0: 'daggerdbl', 0xe1: 'periodcentered', 0xe2: 'quotesinglbase', 0xe3: 'quotedblbase',
  0xe4: 'perthousand', 0xe5: 'Acircumflex', 0xe6: 'Ecircumflex', 0xe7: 'Aacute',
  0xe8: 'Edieresis', 0xe9: 'Egrave', 0xea: 'Iacute', 0xeb: 'Icircumflex',
  0xec: 'Idieresis', 0xed: 'Igrave', 0xee: 'Oacute', 0xef: 'Ocircumflex',
  0xf1: 'Ograve', 0xf2: 'Uacute', 0xf3: 'Ucircumflex', 0xf4: 'Ugrave',
  0xf5: 'dotlessi', 0xf6: 'circumflex', 0xf7: 'tilde', 0xf8: 'macron',
  0xf9: 'breve', 0xfa: 'dotaccent', 0xfb: 'ring', 0xfc: 'cedilla',
  0xfd: 'hungarumlaut', 0xfe: 'ogonek', 0xff: 'caron',
};

/** High-byte (0xA1–0xFB) glyph names for Adobe StandardEncoding (PDF 1.6 Annex D Table D.2). */
const STANDARD_ENCODING_HIGH_GLYPH_NAMES: Readonly<Record<number, string>> = {
  0xa1: 'exclamdown', 0xa2: 'cent', 0xa3: 'sterling', 0xa4: 'fraction',
  0xa5: 'yen', 0xa6: 'florin', 0xa7: 'section', 0xa8: 'currency',
  0xa9: 'quotesingle', 0xaa: 'quotedblleft', 0xab: 'guillemotleft', 0xac: 'guilsinglleft',
  0xad: 'guilsinglright', 0xae: 'fi', 0xaf: 'fl',
  0xb1: 'endash', 0xb2: 'dagger', 0xb3: 'daggerdbl', 0xb4: 'periodcentered',
  0xb6: 'paragraph', 0xb7: 'bullet', 0xb8: 'quotesinglbase', 0xb9: 'quotedblbase',
  0xba: 'quotedblright', 0xbb: 'guillemotright', 0xbc: 'ellipsis', 0xbd: 'perthousand',
  0xbf: 'questiondown',
  0xc1: 'grave', 0xc2: 'acute', 0xc3: 'circumflex', 0xc4: 'tilde',
  0xc5: 'macron', 0xc6: 'breve', 0xc7: 'dotaccent', 0xc8: 'dieresis',
  0xca: 'ring', 0xcb: 'cedilla', 0xcd: 'hungarumlaut', 0xce: 'ogonek',
  0xcf: 'caron',
  0xd0: 'emdash',
  0xe1: 'AE', 0xe3: 'ordfeminine', 0xe8: 'Lslash', 0xe9: 'Oslash',
  0xea: 'OE', 0xeb: 'ordmasculine',
  0xf1: 'ae', 0xf5: 'dotlessi', 0xf8: 'lslash', 0xf9: 'oslash',
  0xfa: 'oe', 0xfb: 'germandbls',
};

/** Normalized PDF object tree used by all pure rules. */
export type RuleNode =
  | { kind: 'name'; value: string; raw?: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null'; danglingRef?: true }
  | { kind: 'string'; bytes: Buffer }
  | { kind: 'array'; items: RuleNode[] }
  | { kind: 'dict'; entries: Map<string, RuleNode>; rawKeys?: Map<string, string> }
  | { kind: 'stream'; entries: Map<string, RuleNode>; rawKeys?: Map<string, string>; rawBytes?: Buffer; decodedBytes?: Buffer; id?: string }
  | { kind: 'ref'; id: string };

/** Violation record produced by rules and final validation. */
export type RuleViolation = {
  ruleId: string;
  message: string;
  objectRef?: string;
};

/** Resolved colour space description used by colour-space rules. */
export type ResolvedColorSpace =
  | { kind: 'device'; name: string }
  | { kind: 'calrgb' }
  | { kind: 'calgray' }
  | { kind: 'lab' }
  | { kind: 'icc'; channels: number; profileId?: string; colorSpace: string; alternate?: ResolvedColorSpace }
  | { kind: 'indexed'; base: ResolvedColorSpace }
  | { kind: 'pattern'; base?: ResolvedColorSpace }
  | { kind: 'shading'; colorSpace: ResolvedColorSpace }
  | {
      kind: 'separation';
      name: string;
      alternate: ResolvedColorSpace;
      alternateNode: RuleNode;
      tintTransform: RuleNode;
    }
  | {
      kind: 'devicen';
      names: string[];
      alternate: ResolvedColorSpace;
      alternateNode: RuleNode;
      tintTransform: RuleNode;
      attributes?: RuleNode;
    }
  | { kind: 'unknown'; reason: string };

/** Resolved font descriptor for glyph/encoding rules. */
export type ResolvedFont = {
  key: string;
  objectId?: string;
  subtype: string;
  baseFontName?: string;
  embedded: boolean;
  encodingKind: 'type0-identity' | 'type0-cmap' | 'type0-unsupported' | 'simple' | 'unsupported';
  cidFontType0?: boolean;
  /** Defined non-zero CIDs parsed from CFF Charset table (CIDFontType0). */
  cidFontType0ValidCids?: ReadonlySet<number>;
  /** Total glyph count parsed from CFF CharStrings INDEX (CIDFontType0). */
  cidFontType0NGlyphs?: number;
  /** True when FontFile3 CFF parsing failed for a CIDFontType0 font. */
  cidFontType0ParseFailed?: boolean;
  /** Decoded FontDescriptor `/CIDSet` bitmap for CID-keyed fonts. */
  cidSet?: Uint8Array;
  /** Parsed CMap for `type0-cmap` encoded Type0 fonts. */
  cmap?: ParsedCmap;
  /** Glyph names defined in an embedded Type1/CFF simple font program. */
  embeddedGlyphNames?: ReadonlySet<string>;
  /** TrueType post 3.0 glyph-name lookup via AGL → cmap. */
  hasEmbeddedGlyph?: (glyphName: string) => boolean;
  /** True when an embedded simple font program could not be parsed. */
  embeddedGlyphParseFailed?: boolean;
  /** True when walker already reported the unsupported Type0 mapping at load time. */
  type0UnsupportedReported?: boolean;
  cidToGid?: 'identity' | Uint8Array;
  /** Number of glyphs from TrueType `maxp` table (CIDFontType2 bounds check). */
  numGlyphs?: number;
  /** Glyph names defined in Type3 `/CharProcs`. */
  charProcNames?: ReadonlySet<string>;
  simpleEncoding?: string;
  differences?: Map<number, string>;
  /** Declared PDF font dictionary width metrics for §6.5.3 cross-validation. */
  pdfWidths?: PdfFontWidthDeclaration;
  /** Embedded font glyph widths in 1000-unit glyph space indexed by GID. */
  embeddedGlyphWidths?: ReadonlyArray<number>;
  /** Maps a PDF character code/CID to an embedded GID for width validation. */
  widthGlyphIdForCode?: (code: number) => number | undefined;
};

/** Resolved ExtGState values needed by the content state machine. */
export type ResolvedExtGState = {
  overprintStroke?: boolean;
  overprintFill?: boolean;
  overprintMode?: number;
  font?: ResolvedFont;
};

/** Resolved XObject resource for content operators. */
export type ResolvedContentXObject =
  | { kind: 'form' }
  | { kind: 'image'; colorSpace?: ResolvedColorSpace; imageMask?: boolean; usesTransparency?: boolean };

/** Snapshot of tracked PDF graphics state across content-stream execution. */
export type ContentGState = {
  fillCS: ResolvedColorSpace;
  strokeCS: ResolvedColorSpace;
  overprintFill: boolean;
  overprintStroke: boolean;
  opm: number;
  font: ResolvedFont | undefined;
  textRenderMode: number;
};

/** Creates the PDF default graphics state (DeviceGray, overprint off, OPM 0, Tr 0). */
export const createInitialContentGState = (): ContentGState => ({
  fillCS: { kind: 'device', name: 'DeviceGray' },
  strokeCS: { kind: 'device', name: 'DeviceGray' },
  overprintFill: false,
  overprintStroke: false,
  opm: 0,
  font: undefined,
  textRenderMode: 0,
});

/** Resource maps and execution hooks visible to a content stream. */
export type ContentRuleContext = {
  location: string;
  fonts: Map<string, ResolvedFont>;
  colorSpaces: Map<string, ResolvedColorSpace>;
  extGStates: Map<string, ResolvedExtGState>;
  xObjects: Map<string, ResolvedContentXObject>;
  shadings: Map<string, ResolvedColorSpace>;
  outputIntentProfileId?: string;
  spotColorPolicy?: SpotColorPolicy;
  spotRegistry?: SpotColorRegistryState;
  /** Caller graphics state inherited at entry to a Form/Pattern/Type3 stream. */
  initialGState?: ContentGState;
  /** Caller `q`/`Q` nesting depth at entry to a nested stream. */
  initialQDepth?: number;
  /** True when evaluating a Type3 font `/CharProcs` glyph stream (permits `d0`/`d1`). */
  inType3CharProc?: boolean;
  /** Known `/Pattern` resource names in the active scope (enables unknown-pattern checks on `scn`/`SCN`). */
  patterns?: ReadonlySet<string>;
  /** Optional hook to canonicalize named alternate colour-space refs for inline spot consistency. */
  canonicalizeAlternate?: (node: RuleNode, location: string) => RuleNode;
  /** Invoked when a Form XObject `Do` operator executes. */
  onInvokeXObject?: (name: string, gstate: ContentGState, qDepth: number) => void;
  /** Invoked when a `scn`/`SCN` operator selects a Pattern name. */
  onInvokePattern?: (name: string, gstate: ContentGState, qDepth: number) => void;
  /** Invoked when a text operator draws using a Type3 font (with referenced glyph names when determinable). */
  onInvokeFont?: (
    font: ResolvedFont,
    gstate: ContentGState,
    qDepth: number,
    glyphNames?: ReadonlySet<string>,
  ) => void;
  /** Invoked when a `gs` operator activates an ExtGState resource. */
  onInvokeExtGState?: (name: string, gstate: ContentGState, qDepth: number) => void;
  /** Invoked for every visible text string (`Tr !== 3`) to collect used glyph codes/CIDs. */
  onUsedGlyphs?: (font: ResolvedFont, bytes: Buffer) => void;
  /** Invoked for each painting operation with the active resolved colour space. */
  onPaintColorSpace?: (colorSpace: ResolvedColorSpace) => void;
  /** Invoked when a painted operation uses transparency (image SMask/Group etc.). */
  onTransparency?: () => void;
  /** Expected OutputIntent colour space (default CMYK). */
  outputIntentColorSpace?: string;
  /** OutputIntent conformance mode (`'PDF/X-4'` or `'PDF/X-4p'`). */
  outputIntentConformance?: string;
};

export const STANDARD_RENDERING_INTENTS: ReadonlySet<string> = new Set([
  'AbsoluteColorimetric',
  'RelativeColorimetric',
  'Perceptual',
  'Saturation',
]);

export const STANDARD_BLEND_MODES: ReadonlySet<string> = new Set([
  'Normal',
  'Multiply',
  'Screen',
  'Overlay',
  'Darken',
  'Lighten',
  'ColorDodge',
  'ColorBurn',
  'HardLight',
  'SoftLight',
  'Difference',
  'Exclusion',
  'Hue',
  'Saturation',
  'Color',
  'Luminosity',
]);

/**
 * ISO 15930-7 §6.8/§6.27 permits JPXDecode, but the v1 validator
 * intentionally rejects JPXDecode until the §6.27 JPX box parser is
 * implemented. `ALLOWED_STREAM_FILTERS` intentionally excludes JPXDecode while
 * `ISO_PDFX4_STREAM_FILTERS` records the full ISO-permitted set separately so
 * constants, implementation, and tests stay consistent.
 */
export const ISO_PDFX4_STREAM_FILTERS: ReadonlySet<string> = new Set([
  'ASCIIHexDecode',
  'ASCII85Decode',
  'FlateDecode',
  'RunLengthDecode',
  'CCITTFaxDecode',
  'JBIG2Decode',
  'DCTDecode',
  'JPXDecode',
]);

/**
 * PDF Reference Table 3.5 standard stream filters accepted by the v1
 * validator (ISO 15930-7 §6.8 permits JPXDecode, but v1 intentionally rejects
 * it until the §6.27 JPX box parser is implemented; LZW/Crypt banned).
 */
export const ALLOWED_STREAM_FILTERS: ReadonlySet<string> = new Set([
  'ASCIIHexDecode',
  'ASCII85Decode',
  'FlateDecode',
  'RunLengthDecode',
  'CCITTFaxDecode',
  'JBIG2Decode',
  'DCTDecode',
]);

/**
 * Validates Catalog `/Perms` per ISO 15930-7:2010 §6.15.
 *
 * Only `/UR` and `/UR3` keys are allowed in a permissions dictionary.
 *
 * @param permsNode - Resolved Catalog `/Perms` node, when present.
 * @param location - Diagnostic location prefix.
 * @returns Array of `R-PERMS` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluateCatalogPerms = (
  permsNode: RuleNode | undefined,
  location = 'Catalog/Perms',
): RuleViolation[] => {
  if (permsNode === undefined || isExplicitNull(permsNode)) return [];
  const entries = getRuleEntries(permsNode);
  if (entries === undefined) {
    return [violation('R-PERMS', 'Catalog /Perms must be a dictionary', location)];
  }
  const allowedKeys = new Set(['UR', 'UR3']);
  const violations: RuleViolation[] = [];
  for (const key of entries.keys()) {
    if (!allowedKeys.has(key)) {
      violations.push(
        violation(
          'R-PERMS',
          `Catalog /Perms must not contain /${key} (only /UR and /UR3 are permitted; ISO 15930-7 §6.15)`,
          location,
        ),
      );
    }
  }
  return violations;
};

/**
 * Inline image filters allowed by PDF/X-4 v1 AND deterministically bounded by
 * `pdf-content-reader.ts` (PDF Reference 1.6 Table 4.44).
 *
 * `CCITTFaxDecode`/`CCF` and `JBIG2Decode` are excluded here because inline
 * image streams lack a reliable self-terminating delimiter in our reader.
 */
export const ALLOWED_INLINE_FILTERS: ReadonlySet<string> = new Set([
  'ASCIIHexDecode',
  'AHx',
  'ASCII85Decode',
  'A85',
  'FlateDecode',
  'Fl',
  'RunLengthDecode',
  'RL',
  'DCTDecode',
  'DCT',
]);

/**
 * Filters allowed on non-image streams by PDF/X-1a (ISO 15930-1 §6.8: Flate
 * and RunLength only).
 */
export const X1A_ALLOWED_STREAM_FILTERS: ReadonlySet<string> = new Set([
  'FlateDecode',
  'RunLengthDecode',
]);

/**
 * Filters allowed on Image XObjects by PDF/X-1a (ISO 15930-1 §6.8: JPEG,
 * Flate, RunLength, and CCITT Fax for 1-bit images).
 */
export const X1A_ALLOWED_IMAGE_FILTERS: ReadonlySet<string> = new Set([
  'DCTDecode',
  'FlateDecode',
  'RunLengthDecode',
  'CCITTFaxDecode',
]);

/**
 * Filters allowed on inline images by PDF/X-1a (ISO 15930-1 §6.8), including
 * the PDF inline abbreviations.
 */
export const X1A_ALLOWED_INLINE_FILTERS: ReadonlySet<string> = new Set([
  'DCTDecode',
  'DCT',
  'FlateDecode',
  'Fl',
  'RunLengthDecode',
  'RL',
  'CCITTFaxDecode',
  'CCF',
]);

/**
 * Filters prohibited by PDF/X-1a (PDF 1.4+ or otherwise disallowed in §6.8):
 * LZWDecode, JPXDecode, JBIG2Decode, Crypt, ASCIIHexDecode, ASCII85Decode.
 */
export const X1A_PROHIBITED_FILTERS: ReadonlySet<string> = new Set([
  'LZWDecode',
  'LZW',
  'Crypt',
  'JPXDecode',
  'JPX',
  'JBIG2Decode',
  'ASCIIHexDecode',
  'AHx',
  'ASCII85Decode',
  'A85',
]);

/**
 * Filters prohibited by PDF/X-1a:2003 (ISO 15930-4 §6.5: LZW and JBIG2 may not
 * be used; JPX and Crypt are outside the PDF 1.4 basis).
 */
export const X1A_2003_PROHIBITED_FILTERS: ReadonlySet<string> = new Set([
  'LZWDecode',
  'LZW',
  'JBIG2Decode',
  'JPXDecode',
  'JPX',
  'Crypt',
]);

/** Non-image stream filters allowed by PDF/X-1a:2003 (ISO 15930-4 §6.5). */
export const X1A_2003_ALLOWED_STREAM_FILTERS: ReadonlySet<string> = new Set([
  'FlateDecode',
  'Fl',
  'RunLengthDecode',
  'RL',
  'ASCIIHexDecode',
  'AHx',
  'ASCII85Decode',
  'A85',
]);

/** Image XObject filters allowed by PDF/X-1a:2003 (ISO 15930-4 §6.5). */
export const X1A_2003_ALLOWED_IMAGE_FILTERS: ReadonlySet<string> = new Set([
  ...X1A_2003_ALLOWED_STREAM_FILTERS,
  'DCTDecode',
  'DCT',
  'CCITTFaxDecode',
  'CCF',
]);

/** Inline image filters allowed by PDF/X-1a:2003 (ISO 15930-4 §6.5). */
export const X1A_2003_ALLOWED_INLINE_FILTERS: ReadonlySet<string> = new Set([
  ...X1A_2003_ALLOWED_IMAGE_FILTERS,
]);

/** Content operators prohibited by PDF/X-1a (ISO 15930-1 Annex A). */
export const X1A_PROHIBITED_OPERATORS: ReadonlySet<string> = new Set([
  'PS',
  'rg',
  'RG',
  'ri',
]);

/** Content operators prohibited by PDF/X-1a:2003 (ISO 15930-4 Annex A; `ri` is allowed). */
export const X1A_2003_PROHIBITED_OPERATORS: ReadonlySet<string> = new Set([
  'PS',
  'rg',
  'RG',
]);

/** Maximum nested colour-space recursion depth shared with `pdf-resource-walker.ts`. */
export const MAX_CS_DEPTH = 16;

/** Expected blending colour space channel counts for transparency groups. */
const TRANSPARENCY_GROUP_ICC_COLOR_SPACES: Readonly<Record<string, string>> = {
  CMYK: 'CMYK',
  Gray: 'GRAY',
  RGB: 'RGB ',
};

/**
 * Validates a page transparency `/Group /CS` against the OutputIntent colour
 * space per ISO 15930-7 §6.20.
 *
 * @param cs - Resolved group blending colour space.
 * @param outputIntentColorSpace - OutputIntent colour space family or Device* alias.
 * @param location - Diagnostic location.
 * @returns `R-TRANSPARENCY-GROUP` violation, or `undefined` when compatible.
 * @throws This function does not throw.
 */
export const evaluateTransparencyGroupColorSpace = (
  cs: ResolvedColorSpace,
  outputIntentColorSpace: string | undefined,
  location: string,
): RuleViolation | undefined => {
  const intentFamily = normalizeIntentColorSpaceFamily(outputIntentColorSpace ?? 'CMYK');
  const expectedDevice = intentFamily === 'Gray'
    ? 'DeviceGray'
    : intentFamily === 'RGB'
      ? 'DeviceRGB'
      : 'DeviceCMYK';
  const expectedIccColorSpace = TRANSPARENCY_GROUP_ICC_COLOR_SPACES[intentFamily];
  const expectedChannels = getOutputIntentChannelCountForRules(intentFamily);
  if (cs.kind === 'device') {
    if (cs.name === expectedDevice) return undefined;
  } else if (cs.kind === 'icc') {
    if (
      (expectedChannels === undefined || cs.channels === expectedChannels)
      && (expectedIccColorSpace === undefined || cs.colorSpace === expectedIccColorSpace)
    ) {
      return undefined;
    }
  } else {
    return violation(
      'R-TRANSPARENCY-GROUP',
      `Page transparency /Group /CS is incompatible with ${intentFamily} OutputIntent (got ${cs.kind})`,
      location,
    );
  }
  const got = cs.kind === 'device' ? cs.name : `${cs.channels}-channel ICCBased ${cs.colorSpace}`;
  return violation(
    'R-TRANSPARENCY-GROUP',
    `Page transparency /Group /CS must be /${expectedDevice} or a matching ICCBased colour space for ${intentFamily} OutputIntent (got ${got})`,
    location,
  );
};

/** PDF content-stream operators defined by PDF Reference 1.6 (PS, stray BI/ID/EI excluded). */
export const ALLOWED_CONTENT_OPERATORS: ReadonlySet<string> = new Set([
  'w', 'J', 'j', 'M', 'd', 'ri', 'i', 'gs',
  'q', 'Q', 'cm',
  'm', 'l', 'c', 'v', 'y', 'h', 're',
  'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n',
  'W', 'W*',
  'BT', 'ET', 'Tc', 'Tw', 'Tz', 'TL', 'Tf', 'Tr', 'Ts',
  'Td', 'TD', 'Tm', 'T*', 'Tj', 'TJ', "'", '"',
  'CS', 'cs', 'SC', 'SCN', 'sc', 'scn', 'G', 'g', 'RG', 'rg', 'K', 'k',
  'sh', 'Do',
  'MP', 'DP', 'BMC', 'BDC', 'EMC',
  'BX', 'EX',
  'd0', 'd1',
]);

/**
 * Returns true when a rule node is an explicit PDF `null` object (excluding
 * `danglingRef` placeholders representing unresolved indirect references).
 *
 * @param node - Candidate rule node.
 * @returns True only for genuine PDF `null` values.
 * @throws This function does not throw.
 */
export const isExplicitNull = (node: RuleNode | undefined): boolean =>
  node?.kind === 'null' && node.danglingRef !== true;

/**
 * Reads a dictionary or stream entries map from a rule node.
 *
 * @param node - Candidate rule node.
 * @returns Entries map, or undefined for non-dictionary/non-stream nodes.
 * @throws This function does not throw.
 */
export const getRuleEntries = (node: RuleNode | undefined): Map<string, RuleNode> | undefined => {
  if (node === undefined) return undefined;
  if (node.kind === 'dict' || node.kind === 'stream') return node.entries;
  return undefined;
};

/**
 * Reads a named entry from a dict or stream rule node.
 *
 * @param node - Candidate dict/stream node.
 * @param key - Dictionary key to look up.
 * @returns Entry node, or undefined when absent or not a dict/stream.
 * @throws This function does not throw.
 */
export const getRuleEntry = (node: RuleNode | undefined, key: string): RuleNode | undefined =>
  getRuleEntries(node)?.get(key);

/**
 * Returns a name node's decoded text value.
 *
 * @param node - Candidate node.
 * @returns Name string, or undefined when not a name node.
 * @throws This function does not throw.
 */
export const getRuleName = (node: RuleNode | undefined): string | undefined =>
  node?.kind === 'name' ? node.value : undefined;

/**
 * Returns a numeric node's value.
 *
 * @param node - Candidate node.
 * @returns Numeric value, or undefined when not a number node.
 * @throws This function does not throw.
 */
export const getRuleNumber = (node: RuleNode | undefined): number | undefined =>
  node?.kind === 'number' ? node.value : undefined;

/**
 * Returns a string node's raw bytes decoded as latin1.
 *
 * @param node - Candidate node.
 * @returns Decoded latin1 text, or undefined when not a string node.
 * @throws This function does not throw.
 */
export const getRuleString = (node: RuleNode | undefined): string | undefined =>
  node?.kind === 'string' ? node.bytes.toString('latin1') : undefined;

/**
 * Creates a {@link RuleViolation} record.
 *
 * @param ruleId - Rule identifier (e.g. `R-CS-DEVICE`).
 * @param message - Human-readable violation explanation.
 * @param location - PDF object or content-stream location.
 * @returns Constructed violation object.
 * @throws This function does not throw.
 */
const violation = (ruleId: string, message: string, location: string): RuleViolation => ({
  ruleId,
  message,
  objectRef: location,
});

/**
 * Reports whether a resolved colour space is (or wraps) a 4-channel CMYK
 * ICCBased colour space, including Pattern, Indexed, Separation, DeviceN, and
 * Shading.
 *
 * @param cs - Resolved colour space.
 * @returns True when the underlying colour space is CMYK ICCBased.
 * @throws This function does not throw.
 */
export const isFourColorIcc = (cs: ResolvedColorSpace | undefined): boolean => {
  if (cs === undefined) return false;
  switch (cs.kind) {
    case 'icc': return cs.channels === ICC_CHANNELS_CMYK && cs.colorSpace === 'CMYK';
    case 'pattern': return isFourColorIcc(cs.base);
    case 'indexed': return isFourColorIcc(cs.base);
    case 'separation': return isFourColorIcc(cs.alternate);
    case 'devicen': return isFourColorIcc(cs.alternate);
    case 'shading': return isFourColorIcc(cs.colorSpace);
    default: return false;
  }
};

/** RGB inspection result for artwork detection. */
export type ColorSpaceRgbFinding = {
  rgb: string | null;
  undetermined: string | null;
};

/**
 * Resolves an ICCBased profile stream node, computing `profileId` and
 * validating declared `/N` against the ICC header colour space via
 * {@link validateIccProfileBytes}.
 *
 * @param stream - Stream node containing decoded ICC profile bytes.
 * @param options - Optional colour-space lookup map, inline-alias flag, and recursion guards.
 * @returns Resolved ICC or unknown colour space.
 * @throws This function does not throw.
 */
const resolveIccStreamColorSpace = (
  stream: Extract<RuleNode, { kind: 'stream' }>,
  options: {
    colorSpaces?: Map<string, ResolvedColorSpace>;
    allowInlineAliases?: boolean;
    depth?: number;
    seen?: Set<RuleNode>;
  } = {},
): ResolvedColorSpace => {
  const bytes = stream.decodedBytes;
  if (bytes === undefined) {
    return { kind: 'unknown', reason: 'ICCBased profile stream bytes unavailable' };
  }
  const validation = validateIccProfileBytes(bytes, getRuleNumber(stream.entries.get('N')));
  if (!validation.ok) {
    return { kind: 'unknown', reason: validation.reason };
  }
  const alternate = stream.entries.get('Alternate');
  const altCs = alternate !== undefined
    ? resolveRuleNodeColorSpace(alternate, options.colorSpaces, {
        ...options,
        allowInlineAliases: false,
        depth: (options.depth ?? 0) + 1,
      })
    : undefined;
  return {
    kind: 'icc',
    channels: validation.channels,
    profileId: validation.profileId,
    colorSpace: validation.colorSpace,
    ...(altCs !== undefined && { alternate: altCs }),
  };
};

/** Type 1 PFB EOF segment type byte and ASCII header inspection length. */
const PFB_SEG_EOF = 0x03;
const PFB_HEADER_SAMPLE_BYTES = 32;
const BYTE_VALUE_RADIX = 256;

/**
 * Validates that a CIE-based colour space array (`CalGray`, `CalRGB`, `Lab`)
 * carries a parameter dictionary with a 3-number finite `/WhitePoint` array
 * (PDF 1.6 Tables 4.13–4.15).
 *
 * @param items - Colour space array items (starting with the family name).
 * @param prefix - Label prefix for diagnostic messages (e.g. `'inline '`).
 * @returns Descriptive error message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
export const validateCieColorSpaceParams = (
  items: readonly RuleNode[],
  prefix = '',
): string | undefined => {
  const family = getRuleName(items[0]) ?? 'CIE';
  const params = items[1];
  const entries = getRuleEntries(params);
  if (entries === undefined) {
    return `${prefix}${family} colour space is missing required parameter dictionary`;
  }
  const wp = entries.get('WhitePoint');
  if (
    wp?.kind !== 'array'
    || wp.items.length !== CIE_WHITEPOINT_COMPONENTS
    || wp.items.some((item) => item.kind !== 'number' || !Number.isFinite(item.value))
  ) {
    return `${prefix}${family} parameter dictionary must contain a 3-number /WhitePoint array`;
  }
  return undefined;
};

/**
 * Checks whether an `/Indexed` (`I`) base colour-space node is a prohibited
 * special colour space (`Pattern`, `Indexed`, `I`) per PDF 1.6 §4.5.5.
 *
 * @param base - Base colour-space node or operand.
 * @returns Name of prohibited base space, or `undefined` when allowed.
 * @throws This function does not throw.
 */
const getProhibitedIndexedBaseNode = (base: RuleNode | ContentOperand): string | undefined => {
  if (base.kind === 'name' && (base.value === 'Pattern' || base.value === 'Indexed' || base.value === 'I')) {
    return base.value;
  }
  if (base.kind === 'array') {
    const first = getRuleName(base.items[0]);
    if (first === 'Pattern' || first === 'Indexed' || first === 'I') {
      return first;
    }
  }
  return undefined;
};

/**
 * Validates the structural fields of an `/Indexed` (or inline `/I`) colour space array
 * (PDF 1.6 §4.5.5): rejects prohibited bases (`Pattern`/`Indexed`/`I`), requires integer
 * `hival` in `[0, 255]`, and validates `lookup` (string only for inline images; string or
 * stream for resource-level colour spaces).
 *
 * @param items - Colour-space array nodes starting with `/Indexed` or `/I`.
 * @param options - `allowStreamLookup` enables stream lookup tables (resource level); `prefix` customizes diagnostics.
 * @returns Descriptive error string when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
export const validateIndexedColorSpace = (
  items: readonly (RuleNode | ContentOperand)[],
  options: { allowStreamLookup: boolean; prefix?: string; skipBaseCheck?: boolean },
): string | undefined => {
  const family = getRuleName(items[0]) ?? 'Indexed';
  const prefix = options.prefix ?? '';
  if (options.skipBaseCheck !== true) {
    const base = items[1];
    if (base === undefined) {
      return `${prefix}${family} colour space is missing base colour space`;
    }
    const prohibitedBase = getProhibitedIndexedBaseNode(base);
    if (prohibitedBase !== undefined) {
      return `${prefix}${family} base colour space must not be ${prohibitedBase}`;
    }
  }
  const hival = items[2];
  if (
    hival?.kind !== 'number'
    || !Number.isInteger(hival.value)
    || hival.value < INDEXED_HIVAL_MIN
    || hival.value > INDEXED_HIVAL_MAX
  ) {
    return `${prefix}${family} colour space requires integer hival in [0, 255]`;
  }
  const lookup = items[3];
  const lookupValid = lookup?.kind === 'string' || (options.allowStreamLookup && lookup?.kind === 'stream');
  if (!lookupValid) {
    return options.allowStreamLookup
      ? `${prefix}${family} colour space requires a string or stream lookup table`
      : `${prefix}${family} colour space requires a string lookup table`;
  }
  return undefined;
};

/**
 * Converts a raw {@link RuleNode} representing a colour space (e.g. from a
 * DeviceN `/Colorants` entry or inline spot alternate) into a
 * {@link ResolvedColorSpace} for pure rule evaluation.
 *
 * @param node - Raw colour space node.
 * @param colorSpaces - Optional resource colour-space map for resolving named references.
 * @param options - Optional inline-alias flag and recursion guards.
 * @returns Best-effort resolved colour space.
 * @throws This function does not throw.
 */
const resolveRuleNodeColorSpace = (
  node: RuleNode,
  colorSpaces?: Map<string, ResolvedColorSpace>,
  options: { allowInlineAliases?: boolean; depth?: number; seen?: Set<RuleNode> } = {},
): ResolvedColorSpace => {
  const depth = options.depth ?? 0;
  if (depth > MAX_CS_DEPTH) {
    return { kind: 'unknown', reason: 'colour space nesting too deep' };
  }
  const seen = options.seen ?? new Set<RuleNode>();
  if (seen.has(node)) {
    return { kind: 'unknown', reason: 'cyclic colour space reference' };
  }
  const allowAliases = options.allowInlineAliases === true;
  if (node.kind === 'name') {
    const deviceName = normalizeDeviceColorSpaceName(node.value, allowAliases);
    if (deviceName !== undefined) {
      const preservedName = node.value.startsWith('Default') ? node.value : deviceName;
      return { kind: 'device', name: preservedName };
    }
    if (node.value === 'Pattern') return { kind: 'pattern' };
    const named = colorSpaces?.get(node.value);
    if (named !== undefined) return named;
    return { kind: 'unknown', reason: `unresolved colour space /${node.value}` };
  }
  seen.add(node);
  try {
    const nextOptions = { ...options, depth: depth + 1, seen };
    if (node.kind === 'stream') {
      return resolveIccStreamColorSpace(node, {
        ...(colorSpaces !== undefined && { colorSpaces }),
        ...nextOptions,
      });
    }
    if (node.kind === 'array') {
      const first = getRuleName(node.items[0]);
      if (first === 'CalRGB' || first === 'CalGray' || first === 'Lab') {
        const cieError = validateCieColorSpaceParams(node.items);
        if (cieError !== undefined) return { kind: 'unknown', reason: cieError };
        if (first === 'CalRGB') return { kind: 'calrgb' };
        if (first === 'CalGray') return { kind: 'calgray' };
        return { kind: 'lab' };
      }
      if (first === 'Indexed' || (allowAliases && first === 'I')) {
        const baseNode = node.items[1];
        if (baseNode === undefined) return { kind: 'unknown', reason: `${first} colour space is missing base colour space` };
        const base = resolveRuleNodeColorSpace(baseNode, colorSpaces, nextOptions);
        // Preserve RGB detection even when hival/lookup are missing (fail-closed AD-7).
        if (inspectColorSpaceForRgb(base).rgb !== null) {
          return { kind: 'indexed', base };
        }
        if (base.kind === 'pattern' || base.kind === 'indexed') {
          return { kind: 'unknown', reason: `${first} base colour space must not be ${base.kind === 'pattern' ? 'Pattern' : 'Indexed'}` };
        }
        const indexedError = validateIndexedColorSpace(node.items, { allowStreamLookup: true });
        if (indexedError !== undefined) return { kind: 'unknown', reason: indexedError };
        return { kind: 'indexed', base };
      }
      if (first === 'Pattern') {
        return node.items[1] === undefined
          ? { kind: 'pattern' }
          : { kind: 'pattern', base: resolveRuleNodeColorSpace(node.items[1], colorSpaces, nextOptions) };
      }
      if (first === 'ICCBased') {
        const profile = node.items[1];
        if (profile?.kind === 'stream') {
          return resolveIccStreamColorSpace(profile, {
            ...(colorSpaces !== undefined && { colorSpaces }),
            ...nextOptions,
          });
        }
        return { kind: 'unknown', reason: 'ICCBased profile stream bytes unavailable' };
      }
      if (first === 'Separation' && node.items[1]?.kind === 'name' && node.items[2] !== undefined && node.items[3] !== undefined) {
        if (node.items.length !== SEPARATION_CS_ARRAY_LEN) {
          return { kind: 'unknown', reason: `Separation colour space array must have exactly ${SEPARATION_CS_ARRAY_LEN} elements (got ${node.items.length})` };
        }
        return {
          kind: 'separation',
          name: node.items[1].value,
          alternate: resolveRuleNodeColorSpace(node.items[2], colorSpaces, { ...nextOptions, allowInlineAliases: false }),
          alternateNode: node.items[2],
          tintTransform: node.items[3],
        };
      }
      if (first === 'DeviceN' && node.items[1]?.kind === 'array' && node.items[2] !== undefined && node.items[3] !== undefined) {
        if (node.items.length !== DEVICEN_MIN_ARRAY_LEN && node.items.length !== DEVICEN_MAX_ARRAY_LEN) {
          return { kind: 'unknown', reason: `DeviceN colour space array must have ${DEVICEN_MIN_ARRAY_LEN} or ${DEVICEN_MAX_ARRAY_LEN} elements (got ${node.items.length})` };
        }
        const names: string[] = [];
        for (const item of node.items[1].items) {
          if (item.kind !== 'name') {
            return { kind: 'unknown', reason: 'DeviceN colourant name is not a name' };
          }
          names.push(item.value);
        }
        return {
          kind: 'devicen',
          names,
          alternate: resolveRuleNodeColorSpace(node.items[2], colorSpaces, { ...nextOptions, allowInlineAliases: false }),
          alternateNode: node.items[2],
          tintTransform: node.items[3],
          ...(node.items[4] !== undefined && { attributes: node.items[4] }),
        };
      }
      return { kind: 'unknown', reason: `unsupported colour space ${first ?? 'unknown'}` };
    }
    return { kind: 'unknown', reason: `unsupported colour space node kind ${node.kind}` };
  } finally {
    seen.delete(node);
  }
};

/**
 * Pure RGB predicate over a raw {@link RuleNode}, delegated to
 * {@link inspectColorSpaceForRgb} to keep a single RGB policy definition.
 *
 * @param node - Raw colour space node.
 * @returns True when the node denotes an RGB colour space (AD-7).
 * @throws This function does not throw.
 */
export const isRgbRuleNode = (node: RuleNode): boolean =>
  inspectColorSpaceForRgb(resolveRuleNodeColorSpace(node)).rgb !== null;

/**
 * Inspects a resolved colour space for RGB content (AD-7) or an undetermined
 * colour space that cannot be judged reliably.
 *
 * Note on `CalRGB` policy:
 * - In **artwork mode** (AD-7 pre-conversion RGB check), standalone `CalRGB`
 *   and spot alternates resolving to `CalRGB` are rejected as RGB so RGB artwork
 *   never slips into the conversion pipeline.
 * - In **final PDF/X-4 mode**, standalone `CalRGB` is permitted by
 *   ISO 15930-7 §6.4.3.2, whereas a `Separation`/`DeviceN` spot colour whose
 *   `alternateSpace` is `CalRGB` is rejected as RGB (`R-CS-DEVICE`).
 *
 * @param cs - Resolved colour space.
 * @returns First RGB description or undetermined reason (null when safe).
 * @throws This function does not throw.
 */
export const inspectColorSpaceForRgb = (cs: ResolvedColorSpace): ColorSpaceRgbFinding => {
  switch (cs.kind) {
    case 'device':
      if (cs.name === 'DeviceRGB' || cs.name === 'DefaultRGB') return { rgb: cs.name, undetermined: null };
      return { rgb: null, undetermined: null };
    case 'calrgb':
      return { rgb: 'CalRGB', undetermined: null };
    case 'calgray':
    case 'lab':
      return { rgb: null, undetermined: null };
    case 'icc':
      if (cs.colorSpace === 'RGB ') return { rgb: `ICCBased(RGB profile ${cs.profileId ?? 'unknown'})`, undetermined: null };
      if (cs.colorSpace === 'Lab ' || cs.colorSpace === 'CMYK' || cs.colorSpace === 'GRAY') {
        if (cs.alternate !== undefined) return inspectColorSpaceForRgb(cs.alternate);
        return { rgb: null, undetermined: null };
      }
      return { rgb: null, undetermined: `unsupported ICC data colour space "${cs.colorSpace}"` };
    case 'indexed':
      return inspectColorSpaceForRgb(cs.base);
    case 'pattern':
      return cs.base === undefined ? { rgb: null, undetermined: null } : inspectColorSpaceForRgb(cs.base);
    case 'shading':
      return inspectColorSpaceForRgb(cs.colorSpace);
    case 'separation': {
      const alt = inspectColorSpaceForRgb(cs.alternate);
      if (alt.rgb !== null) return { rgb: `Separation "${cs.name}" (${alt.rgb})`, undetermined: null };
      return alt;
    }
    case 'devicen': {
      const alt = inspectColorSpaceForRgb(cs.alternate);
      if (alt.rgb !== null) return { rgb: `DeviceN (${alt.rgb})`, undetermined: null };
      return alt;
    }
    case 'unknown':
      return { rgb: null, undetermined: cs.reason };
  }
};

/** Context for final colour-space rules. */
export type FinalColorSpaceContext = {
  location: string;
  colorSpaces?: Map<string, ResolvedColorSpace>;
  outputIntentProfileId?: string;
  /** Expected OutputIntent colour space (`'CMYK'`/`'Gray'`/`'RGB'` or Device* alias; default CMYK). */
  outputIntentColorSpace?: string;
  /** OutputIntent conformance mode (`'PDF/X-4'` or `'PDF/X-4p'`) for Annex A diagnostics. */
  outputIntentConformance?: string;
  spotColorPolicy?: SpotColorPolicy;
  spotRegistry?: SpotColorRegistryState;
  /** Target PDF/X profile selecting X-1a-specific restrictions. */
  profile?: PdfxProfile;
  /** PDF/X-1a edition when `profile` is `'pdfx1a'`. */
  pdfx1aVersion?: Pdfx1aVersion;
};

/**
 * Evaluates a resolved spot alternate colour space, rejecting RGB / `CalRGB`
 * alternates with `R-CS-DEVICE` even though standalone `CalRGB` is permitted
 * in final PDF/X-4.
 *
 * @param resolved - Resolved alternate colour space.
 * @param location - Diagnostic location.
 * @param ctx - Final colour-space context.
 * @returns Violations found.
 * @throws This function does not throw.
 */
const evaluateResolvedSpotAlternate = (
  resolved: ResolvedColorSpace,
  location: string,
  ctx: FinalColorSpaceContext,
): RuleViolation[] => {
  const violations = evaluateFinalColorSpace(resolved, { ...ctx, location });
  // PDF 1.6 §4.5.5: Pattern, Indexed, Separation, and DeviceN are prohibited spot alternates.
  if (
    resolved.kind === 'pattern'
    || resolved.kind === 'indexed'
    || resolved.kind === 'separation'
    || resolved.kind === 'devicen'
  ) {
    violations.push(
      violation('R-CS-UNKNOWN', `Spot colour alternateSpace must not be ${resolved.kind}`, location),
    );
  }
  // ISO 15930-7 / AD-7: CalRGB is allowed standalone in final PDF/X-4, but prohibited as a spot alternate.
  const intentFamily = normalizeIntentColorSpaceFamily(ctx.outputIntentColorSpace ?? 'CMYK');
  if (
    intentFamily !== 'RGB'
    && inspectColorSpaceForRgb(resolved).rgb !== null
    && !violations.some((v) => v.ruleId === 'R-CS-DEVICE')
  ) {
    violations.push(violation('R-CS-DEVICE', 'Spot colour alternateSpace is RGB', location));
  }
  return violations;
};

/**
 * Evaluates a raw alternate colour space node (e.g. from DeviceN `/Colorants`
 * or inline `Separation`/`DeviceN`) through full final PDF/X-4 colour-space
 * rules, catching `R-CS-DEVICE` (including RGB / `CalRGB` spot alternates) and
 * `R-CS-ICC-IDENT`.
 *
 * @param node - Raw alternate colour space node.
 * @param location - Diagnostic location.
 * @param ctx - Final colour-space context.
 * @returns Violations found.
 * @throws This function does not throw.
 */
const evaluateSpotAlternateNode = (
  node: RuleNode,
  location: string,
  ctx: FinalColorSpaceContext,
): RuleViolation[] =>
  evaluateResolvedSpotAlternate(resolveRuleNodeColorSpace(node, ctx.colorSpaces), location, ctx);

/**
 * Validates a `DeviceN /Attributes /Process /ColorSpace` node, accepting a
 * valid 4-channel CMYK `ICCBased` space (in addition to literal `DeviceCMYK`,
 * which `spot-color-registry.ts` accepts directly) and running final rules
 * such as `R-CS-ICC-IDENT` on it.
 *
 * @param node - `/Process /ColorSpace` rule node.
 * @param location - Diagnostic location.
 * @param ctx - Final colour-space context.
 * @returns Validity flag and any rule violations emitted for the colour space.
 * @throws This function does not throw.
 */
const evaluateDeviceNProcessColorSpace = (
  node: RuleNode,
  location: string,
  ctx: FinalColorSpaceContext,
): { valid: boolean; reason?: string; violations: RuleViolation[] } => {
  const resolved = resolveRuleNodeColorSpace(node, ctx.colorSpaces);
  const intentFamily = normalizeIntentColorSpaceFamily(ctx.outputIntentColorSpace ?? 'CMYK');
  const expectedDevice = intentFamily === 'CMYK'
    ? 'DeviceCMYK'
    : intentFamily === 'Gray'
      ? 'DeviceGray'
      : intentFamily === 'RGB'
        ? 'DeviceRGB'
        : undefined;
  const expectedIccColorSpace = intentFamily === 'CMYK'
    ? 'CMYK'
    : intentFamily === 'Gray'
      ? 'GRAY'
      : intentFamily === 'RGB'
        ? 'RGB'
        : undefined;
  const expectedIccChannels = intentFamily === 'CMYK'
    ? ICC_CHANNELS_CMYK
    : intentFamily === 'Gray'
      ? ICC_CHANNELS_GRAY
      : intentFamily === 'RGB'
        ? ICC_CHANNELS_RGB_OR_LAB
        : undefined;
  const isDevice = expectedDevice !== undefined
    && resolved.kind === 'device'
    && resolved.name === expectedDevice;
  const isIcc = expectedIccColorSpace !== undefined
    && expectedIccChannels !== undefined
    && resolved.kind === 'icc'
    && resolved.channels === expectedIccChannels
    && resolved.colorSpace.trim() === expectedIccColorSpace;
  const valid = isDevice || isIcc;
  const reason = valid
    ? undefined
    : resolved.kind === 'unknown'
      ? resolved.reason
      : resolved.kind === 'icc'
        ? `ICCBased profile colour space must be ${expectedIccColorSpace ?? 'supported'} (got "${resolved.colorSpace.trim()}")`
        : `unsupported process colour space kind "${resolved.kind}" for ${intentFamily} OutputIntent`;
  return {
    valid,
    ...(reason !== undefined && { reason }),
    violations: valid ? evaluateFinalColorSpace(resolved, { ...ctx, location }) : [],
  };
};

/**
 * Evaluates final PDF colour-space rules (R-CS-DEVICE, R-CS-ICC-IDENT,
 * R-CS-SPOT, R-CS-SPOT-CONSISTENCY, R-CS-DEVICEN).
 *
 * Standalone `CalRGB` is permitted per ISO 15930-7 §6.4.3.2; when used as a
 * `Separation` or `DeviceN` `alternateSpace`, it is rejected via `R-CS-DEVICE`
 * (AD-7) regardless of `spotColorPolicy` or `spotRegistry`.
 *
 * @param cs - Resolved colour space.
 * @param ctx - Rule context.
 * @returns Violations found in the colour space tree.
 * @throws This function does not throw.
 */
export const evaluateFinalColorSpace = (
  cs: ResolvedColorSpace,
  ctx: FinalColorSpaceContext,
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  switch (cs.kind) {
    case 'device': {
      if (cs.name === 'DefaultRGB' || cs.name === 'DefaultGray' || cs.name === 'DefaultCMYK') {
        violations.push(violation('R-CS-DEVICE', `${cs.name} is not supported in v1`, ctx.location));
        break;
      }
      const intentFamily = normalizeIntentColorSpaceFamily(ctx.outputIntentColorSpace ?? 'CMYK');
      const allowed = (intentFamily === 'CMYK' && (cs.name === 'DeviceCMYK' || cs.name === 'DeviceGray'))
        || (intentFamily === 'Gray' && cs.name === 'DeviceGray')
        || (intentFamily === 'RGB' && (cs.name === 'DeviceRGB' || cs.name === 'DeviceGray'));
      if (!allowed) {
        violations.push(
          violation('R-CS-DEVICE', `Device colour space ${cs.name} is not allowed for ${intentFamily} OutputIntent`, ctx.location),
        );
        if (intentFamily !== 'CMYK' || ctx.outputIntentConformance !== undefined) {
          violations.push(
            violation(
              'R-COLORSPACE',
              `Device colour space ${cs.name} is not allowed for ${intentFamily} OutputIntent`,
              ctx.location,
            ),
          );
        }
      }
      break;
    }
    case 'calrgb':
    case 'calgray':
    case 'lab':
      break;
    case 'icc':
      if (
        cs.channels === ICC_CHANNELS_CMYK
        && cs.colorSpace === 'CMYK'
        && ctx.outputIntentProfileId !== undefined
        && cs.profileId !== undefined
        && cs.profileId.toLowerCase() === ctx.outputIntentProfileId.toLowerCase()
      ) {
        violations.push(
          violation(
            'R-CS-ICC-IDENT',
            '4-colour ICCBased profile is identical to the OutputIntent profile',
            ctx.location,
          ),
        );
      }
      if (cs.alternate !== undefined) {
        violations.push(...evaluateFinalColorSpace(cs.alternate, ctx));
      }
      break;
    case 'indexed':
      violations.push(...evaluateFinalColorSpace(cs.base, ctx));
      break;
    case 'pattern':
      if (cs.base !== undefined) violations.push(...evaluateFinalColorSpace(cs.base, ctx));
      break;
    case 'shading':
      violations.push(...evaluateFinalColorSpace(cs.colorSpace, ctx));
      break;
    case 'separation': {
      if (ctx.spotColorPolicy !== 'preserve') {
        violations.push(...evaluateResolvedSpotAlternate(cs.alternate, ctx.location, ctx));
        violations.push(
          violation('R-CS-SPOT', `Separation colour space "${cs.name}" is not allowed in convert-to-process mode`, ctx.location),
        );
      } else if (ctx.spotRegistry !== undefined) {
        violations.push(
          ...registerSpotColorSeparation(ctx.spotRegistry, {
            name: cs.name,
            alternateSpace: cs.alternateNode,
            tintTransform: cs.tintTransform,
            location: ctx.location,
            evaluateAlternateSpace: (node, loc) => (
              node === cs.alternateNode
                ? evaluateResolvedSpotAlternate(cs.alternate, loc, ctx)
                : evaluateSpotAlternateNode(node, loc, ctx)
            ),
          }),
        );
      } else {
        violations.push(...evaluateResolvedSpotAlternate(cs.alternate, ctx.location, ctx));
        violations.push(
          violation(
            'R-CS-SPOT-CONSISTENCY',
            `Spot colour "${cs.name}" consistency cannot be verified without a spotRegistry`,
            ctx.location,
          ),
        );
      }
      break;
    }
    case 'devicen': {
      if (ctx.spotColorPolicy !== 'preserve') {
        violations.push(...evaluateResolvedSpotAlternate(cs.alternate, ctx.location, ctx));
        violations.push(
          violation('R-CS-SPOT', 'DeviceN colour space is not allowed in convert-to-process mode', ctx.location),
        );
        if (ctx.profile === 'pdfx1a') {
          violations.push(...checkX1aDeviceNAttributes(cs.attributes, ctx.location));
        }
      } else {
        const registry = ctx.spotRegistry ?? createSpotColorRegistry();
        violations.push(
          ...checkDeviceNColorSpace(registry, {
            names: cs.names,
            ...(cs.attributes !== undefined && { attributes: cs.attributes }),
            alternateSpace: cs.alternateNode,
            tintTransform: cs.tintTransform,
            location: ctx.location,
            checkNameRaw: checkPdfNameRaw,
            ...(ctx.profile !== undefined && { profile: ctx.profile }),
            ...(ctx.pdfx1aVersion !== undefined && { pdfx1aVersion: ctx.pdfx1aVersion }),
            evaluateAlternateSpace: (node, loc) => (
              node === cs.alternateNode
                ? evaluateResolvedSpotAlternate(cs.alternate, loc, ctx)
                : evaluateSpotAlternateNode(node, loc, ctx)
            ),
            evaluateProcessColorSpace: (node, loc) => evaluateDeviceNProcessColorSpace(node, loc, ctx),
          }),
        );
        if (ctx.spotRegistry === undefined) {
          violations.push(
            violation(
              'R-CS-SPOT-CONSISTENCY',
              'DeviceN consistency cannot be verified document-wide without a spotRegistry',
              ctx.location,
            ),
          );
        }
      }
      break;
    }
    case 'unknown':
      violations.push(violation('R-CS-UNKNOWN', `Unresolved colour space: ${cs.reason}`, ctx.location));
      break;
  }
  return violations;
};

/** Device colour spaces permitted in PDF/X-1a:2001 (ISO 15930-1 §6.2). */
export const X1A_ALLOWED_DEVICE_NAMES: ReadonlySet<string> = new Set(['DeviceGray', 'DeviceCMYK']);
/** Allowed `/BitsPerComponent` values for Image XObjects and inline images in PDF/X-1a. */
export const X1A_ALLOWED_BITS_PER_COMPONENT: ReadonlySet<number> = new Set([1, 2, 4, 8]);
/** Allowed `/ShadingType` values in PDF/X-1a (types 4–7 are PDF 1.4). */
export const X1A_ALLOWED_SHADING_TYPES: ReadonlySet<number> = new Set([1, 2, 3]);

const describeX1aColorSpace = (cs: ResolvedColorSpace): string => {
  switch (cs.kind) {
    case 'device': return cs.name;
    case 'calrgb': return 'CalRGB';
    case 'calgray': return 'CalGray';
    case 'lab': return 'Lab';
    case 'icc': return 'ICCBased';
    case 'indexed': return 'Indexed';
    case 'pattern': return 'Pattern';
    case 'shading': return 'Shading';
    case 'separation': return `Separation "${cs.name}"`;
    case 'devicen': return 'DeviceN';
    case 'unknown': return `unresolved (${cs.reason})`;
  }
};

const checkX1aAlternateSpace = (cs: ResolvedColorSpace, location: string): RuleViolation[] => {
  if (cs.kind === 'device' && X1A_ALLOWED_DEVICE_NAMES.has(cs.name)) return [];
  return [violation(
    'R-X1A-CS-ALT',
    `Separation/DeviceN alternateSpace must be DeviceGray or DeviceCMYK (got ${describeX1aColorSpace(cs)})`,
    location,
  )];
};

const checkX1aBaseColorSpace = (cs: ResolvedColorSpace, location: string): RuleViolation[] => {
  switch (cs.kind) {
    case 'device':
      if (X1A_ALLOWED_DEVICE_NAMES.has(cs.name)) return [];
      return [violation('R-X1A-CS-BASE', `Indexed/Pattern base colour space must be DeviceGray, DeviceCMYK, DeviceN, or Separation (got ${cs.name})`, location)];
    case 'separation':
    case 'devicen':
      return checkX1aAlternateSpace(cs.alternate, location);
    case 'unknown':
      return [violation('R-X1A-CS-BASE', `Indexed/Pattern base colour space is unresolvable (${cs.reason})`, location)];
    default:
      return [violation('R-X1A-CS-BASE', `Indexed/Pattern base colour space must be DeviceGray, DeviceCMYK, DeviceN, or Separation (got ${describeX1aColorSpace(cs)})`, location)];
  }
};

/**
 * Shared PDF/X-1a colour-space allowlist evaluator (`R-X1A-CS-ALLOW`,
 * `R-X1A-CS-ALT`, `R-X1A-CS-BASE`), consumed by both `pdfx1a/rules.ts` and
 * inline-image validation inside `evaluateInlineColorSpaceOperand`.
 *
 * @param cs - Resolved colour space.
 * @param location - Diagnostic location.
 * @returns X-1a colour-space violations.
 * @throws This function does not throw.
 */
export const evaluateX1aColorSpaceRules = (cs: ResolvedColorSpace, location: string): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  switch (cs.kind) {
    case 'device':
      if (!X1A_ALLOWED_DEVICE_NAMES.has(cs.name)) {
        violations.push(violation('R-X1A-CS-ALLOW', `Device colour space ${cs.name} is not allowed in PDF/X-1a`, location));
      }
      break;
    case 'calrgb':
    case 'calgray':
    case 'lab':
      violations.push(violation('R-X1A-CS-ALLOW', `${describeX1aColorSpace(cs)} colour space is not allowed in PDF/X-1a`, location));
      break;
    case 'icc':
      violations.push(violation('R-X1A-CS-ALLOW', 'ICCBased colour space is not allowed in PDF/X-1a', location));
      break;
    case 'indexed':
      violations.push(...checkX1aBaseColorSpace(cs.base, location));
      break;
    case 'pattern':
      if (cs.base !== undefined) violations.push(...checkX1aBaseColorSpace(cs.base, location));
      break;
    case 'shading':
      violations.push(...checkX1aBaseColorSpace(cs.colorSpace, location));
      break;
    case 'separation':
    case 'devicen':
      violations.push(...checkX1aAlternateSpace(cs.alternate, location));
      break;
    case 'unknown':
      break;
  }
  return violations;
};

/** Extracts filter name strings from a direct name or name-array RuleNode. */
export const extractFilterNames = (filter: RuleNode | undefined): string[] => {
  if (filter === undefined) return [];
  if (filter.kind === 'name') return [filter.value];
  if (filter.kind === 'array') {
    const names: string[] = [];
    for (const item of filter.items) {
      if (item.kind === 'name') names.push(item.value);
    }
    return names;
  }
  return [];
};

/** Collected metadata for one entry of an Image XObject `/Alternates` array. */
export type ImageAlternateEntryInfo = {
  /** Array index (0-based). */
  index: number;
  /** True when the entry resolves to a PDF dictionary. */
  isValidDict: boolean;
  /** True when `/DefaultForPrinting` resolves to boolean `true`. */
  defaultForPrinting: boolean;
  /** True when `/DefaultForPrinting` exists but is neither boolean nor explicit null. */
  malformedDefaultForPrinting: boolean;
};

/** Collected Image XObject `/Alternates` structure used by §6.16 validation. */
export type ImageAlternatesInfo = {
  alternates?: ImageAlternateEntryInfo[];
  malformedAlternates?: boolean;
};

/** Collected JPEG 2000 Image XObject metadata used by §6.8/§6.27 validation. */
export type JpxImageInfo = {
  /** Pure JP2/JPX bytes after stripping lossless wrapper filters before JPXDecode. */
  bytes: Uint8Array;
  /** Pre-parsed JP2/JPX metadata reused by JSX validation and transparency checks. */
  parsed?: JpxParseResult;
  /** True when another filter follows JPXDecode in the filter chain. */
  malformedFilterChain?: boolean;
  /** Raw stream extraction/prefix-decoding failure. */
  extractionError?: string;
  /** PDF `/SMaskInData` value (default 0; `NaN` represents a non-numeric value). */
  smaskInData?: number;
  /** True when the Image XObject carries a non-null, non-`None` `/SMask`. */
  hasSmaskDict?: boolean;
  /** Resolved PDF Image `/ColorSpace`, when present. */
  pdfColorSpace?: ResolvedColorSpace;
  /** PDF Image `/BitsPerComponent`, when present. */
  bitsPerComponent?: number;
};

/** Collected OutputIntent `/DestOutputProfileRef` data for PDF/X-4p Annex A validation. */
export type OutputIntentProfileRefInfo = {
  present: boolean;
  isDict: boolean;
  profileName?: string;
  profileCs?: string;
  checkSumBytes?: Buffer;
  iccVersionBytes?: Buffer;
  urls: Array<{ hasUrlFs: boolean; url?: string }>;
  urlsMalformed?: boolean;
  collectionError?: string;
};

const PDFX4P_PROFILE_CS_VALUES: ReadonlySet<string> = new Set(['GRAY', 'RGB ', 'CMYK']);
const PDFX4P_CHECKSUM_BYTES = 16;
const PDFX4P_ICC_VERSION_BYTES = 4;
const PDFX4P_MIN_ICC_MAJOR_VERSION = 1;
const PDFX4P_MAX_ICC_MAJOR_VERSION = 4;

/**
 * Evaluates ISO 15930-7 Annex A `/DestOutputProfileRef` requirements.
 *
 * @param info - Collected `/DestOutputProfileRef` structure.
 * @param location - Diagnostic location.
 * @returns `R-PDFX4P-PROFILE-REF` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluatePdfx4pProfileRef = (
  info: OutputIntentProfileRefInfo,
  location = 'OutputIntent/DestOutputProfileRef',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  if (info.collectionError !== undefined) {
    violations.push(violation('R-PDFX4P-PROFILE-REF', `Cannot resolve /DestOutputProfileRef: ${info.collectionError}`, location));
  }
  if (!info.present || !info.isDict) {
    violations.push(violation('R-PDFX4P-PROFILE-REF', 'PDF/X-4p requires a /DestOutputProfileRef dictionary', location));
    return violations;
  }
  if (info.profileName === undefined || info.profileName.trim().length === 0) {
    violations.push(violation('R-PDFX4P-PROFILE-REF', '/DestOutputProfileRef /ProfileName must be a non-empty string', location));
  }
  if (info.profileCs === undefined || !PDFX4P_PROFILE_CS_VALUES.has(info.profileCs)) {
    violations.push(
      violation(
        'R-PDFX4P-PROFILE-REF',
        '/DestOutputProfileRef /ProfileCS must be "GRAY", "RGB ", or "CMYK"',
        location,
      ),
    );
  }
  if (info.checkSumBytes === undefined || info.checkSumBytes.byteLength !== PDFX4P_CHECKSUM_BYTES) {
    violations.push(
      violation(
        'R-PDFX4P-PROFILE-REF',
        `/DestOutputProfileRef /CheckSum must be exactly ${PDFX4P_CHECKSUM_BYTES} bytes`,
        location,
      ),
    );
  }
  if (info.iccVersionBytes === undefined || info.iccVersionBytes.byteLength !== PDFX4P_ICC_VERSION_BYTES) {
    violations.push(
      violation(
        'R-PDFX4P-PROFILE-REF',
        `/DestOutputProfileRef /ICCVersion must be exactly ${PDFX4P_ICC_VERSION_BYTES} bytes`,
        location,
      ),
    );
  } else {
    const major = info.iccVersionBytes[0] ?? 0;
    if (major < PDFX4P_MIN_ICC_MAJOR_VERSION || major > PDFX4P_MAX_ICC_MAJOR_VERSION) {
      violations.push(
        violation(
          'R-PDFX4P-PROFILE-REF',
          `/DestOutputProfileRef /ICCVersion major version must be ${PDFX4P_MIN_ICC_MAJOR_VERSION}..${PDFX4P_MAX_ICC_MAJOR_VERSION} (got ${major})`,
          location,
        ),
      );
    }
  }
  if (info.urlsMalformed === true || info.urls.length === 0) {
    violations.push(
      violation('R-PDFX4P-PROFILE-REF', '/DestOutputProfileRef /URLs must contain at least one File Specification dictionary', location),
    );
  } else {
    info.urls.forEach((entry, index) => {
      if (!entry.hasUrlFs) {
        violations.push(
          violation(
            'R-PDFX4P-PROFILE-REF',
            `/DestOutputProfileRef /URLs[${index}] must specify /FS /URL`,
            location,
          ),
        );
      }
      if (entry.url === undefined || !isValidHttpUrl(entry.url)) {
        violations.push(
          violation(
            'R-PDFX4P-PROFILE-REF',
            `/DestOutputProfileRef /URLs[${index}] must contain a valid http(s) URL`,
            location,
          ),
        );
      }
    });
  }
  return violations;
};

const JPX_ALLOWED_ENUMERATED_COLOR_SPACES: ReadonlySet<number> = new Set([
  12, // CMYK
  14, // CIELab
  16, // sRGB
  17, // Greyscale
  18, // sYCC
  20, // e-sRGB
  21, // ROMM-RGB
  24, // e-sYCC
]);
const JPX_MAX_BITS_PER_COMPONENT = 16;
const JPX_CMYK_ENUMERATED_COLOR_SPACE = 12;
const JPX_PREC_SIGNED_MAX = 127;
const JPX_PREC_SIGNED_OFFSET = 256;

/**
 * Returns the signed 8-bit interpretation of a JPX `colr` box `PREC` field.
 *
 * @param prec - Raw unsigned `prec` byte.
 * @returns Signed precedence value.
 * @throws This function does not throw.
 */
const getJpxSignedPrec = (prec: number): number =>
  prec > JPX_PREC_SIGNED_MAX ? prec - JPX_PREC_SIGNED_OFFSET : prec;

/**
 * Validates one JPX/JP2 `colr` box colour specification against PDF/X-4 rules.
 *
 * @param spec - Parsed colour specification.
 * @param intentFamily - Normalized OutputIntent colour space family.
 * @returns Violation message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
const getJpxColorSpecError = (
  spec: JpxColorSpec,
  intentFamily: string,
  outputIntentProfileId?: string,
): { ruleId: 'R-JPX-STREAM' | 'R-CS-ICC-IDENT'; message: string } | undefined => {
  if ('enumCs' in spec) {
    if (!JPX_ALLOWED_ENUMERATED_COLOR_SPACES.has(spec.enumCs)) {
      return {
        ruleId: 'R-JPX-STREAM',
        message: `JPX colr box has unsupported enumerated color space ${spec.enumCs}`,
      };
    }
    if (spec.enumCs === JPX_CMYK_ENUMERATED_COLOR_SPACE && intentFamily !== 'CMYK') {
      return {
        ruleId: 'R-JPX-STREAM',
        message: `JPX CMYK enumerated color space requires CMYK OutputIntent (got ${intentFamily})`,
      };
    }
    return undefined;
  }
  if ('iccProfile' in spec) {
    if (spec.iccProfile.byteLength === 0) {
      return { ruleId: 'R-JPX-STREAM', message: 'JPX colr box ICC profile is empty' };
    }
    try {
      const iccInfo = inspectIccProfile(spec.iccProfile);
      if (
        iccInfo.channels === ICC_CHANNELS_CMYK
        && iccInfo.colorSpace === 'CMYK'
        && outputIntentProfileId !== undefined
        && getIccProfileId(spec.iccProfile).toLowerCase() === outputIntentProfileId.toLowerCase()
      ) {
        return {
          ruleId: 'R-CS-ICC-IDENT',
          message: 'JPX colr 4-colour ICC profile is identical to the OutputIntent profile',
        };
      }
      return undefined;
    } catch (error) {
      return {
        ruleId: 'R-JPX-STREAM',
        message: `JPX colr box ICC profile is invalid: ${formatErrorMessage(error, String(error))}`,
      };
    }
  }
  return { ruleId: 'R-JPX-STREAM', message: `JPX colr box uses unknown method ${spec.meth}` };
};

/**
 * Returns the component count used by a resolved PDF colour space for Image
 * `/ColorSpace` comparison.
 *
 * @param colorSpace - Resolved colour space.
 * @returns Component count, or `undefined` when not determinable.
 * @throws This function does not throw.
 */
const getJpxPdfColorSpaceChannelCount = (colorSpace: ResolvedColorSpace): number | undefined => {
  switch (colorSpace.kind) {
    case 'device':
      if (colorSpace.name === 'DeviceGray' || colorSpace.name === 'DefaultGray') return ICC_CHANNELS_GRAY;
      if (colorSpace.name === 'DeviceRGB' || colorSpace.name === 'DefaultRGB') return ICC_CHANNELS_RGB_OR_LAB;
      if (colorSpace.name === 'DeviceCMYK' || colorSpace.name === 'DefaultCMYK') return ICC_CHANNELS_CMYK;
      return undefined;
    case 'calgray':
      return ICC_CHANNELS_GRAY;
    case 'calrgb':
    case 'lab':
      return ICC_CHANNELS_RGB_OR_LAB;
    case 'icc':
      return colorSpace.channels;
    case 'indexed':
    case 'separation':
      return 1;
    case 'devicen':
      return colorSpace.names.length;
    default:
      return undefined;
  }
};

/**
 * Evaluates ISO 15930-7 §6.8/§6.27 JPEG 2000 (`JPXDecode`) image constraints.
 *
 * @param info - Collected JPX stream metadata.
 * @param outputIntentColorSpace - OutputIntent colour space.
 * @param location - Diagnostic location prefix.
 * @returns `R-JPX-STREAM` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluateJpxImage = (
  info: JpxImageInfo,
  outputIntentColorSpace: string,
  location = 'Image/XObject',
  outputIntentProfileId?: string,
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const smaskInData = info.smaskInData ?? 0;
  if (info.malformedFilterChain === true) {
    violations.push(
      violation(
        'R-JPX-STREAM',
        'JPXDecode must be the final filter in the stream filter chain',
        location,
      ),
    );
  }
  if (smaskInData !== 0 && smaskInData !== 1 && smaskInData !== 2) {
    violations.push(
      violation('R-JPX-STREAM', `Image /SMaskInData must be 0, 1, or 2 (got ${String(smaskInData)})`, location),
    );
  }
  if (smaskInData > 0 && info.hasSmaskDict === true) {
    violations.push(
      violation('R-JPX-STREAM', 'Cannot combine /SMask and /SMaskInData > 0', location),
    );
  }
  if (info.malformedFilterChain === true) return violations;
  if (info.extractionError !== undefined) {
    violations.push(
      violation('R-JPX-STREAM', `Cannot extract JPXDecode stream bytes: ${info.extractionError}`, location),
    );
    return violations;
  }
  const parsed = info.parsed ?? parseJpxStream(info.bytes);
  if (!parsed.ok) {
    violations.push(violation('R-JPX-STREAM', `JPXDecode stream is invalid: ${parsed.reason}`, location));
    return violations;
  }
  if (parsed.hasSignedComponent) {
    violations.push(violation('R-JPX-STREAM', 'JPX image has a signed component', location));
  }
  parsed.bitsPerComponent.forEach((bpc, index) => {
    if (bpc < 1 || bpc > JPX_MAX_BITS_PER_COMPONENT) {
      violations.push(
        violation(
          'R-JPX-STREAM',
          `JPX image component ${index} bit depth ${bpc} is outside 1..${JPX_MAX_BITS_PER_COMPONENT}`,
          location,
        ),
      );
    }
  });
  if (parsed.hasPalette) {
    if (parsed.paletteHasSignedChannel === true) {
      violations.push(violation('R-JPX-STREAM', 'JPX palette has a signed channel', location));
    }
    (parsed.paletteBitsPerChannel ?? []).forEach((bpc, index) => {
      if (bpc < 1 || bpc > JPX_MAX_BITS_PER_COMPONENT) {
        violations.push(
          violation(
            'R-JPX-STREAM',
            `JPX palette channel ${index} bit depth ${bpc} is outside 1..${JPX_MAX_BITS_PER_COMPONENT}`,
            location,
          ),
        );
      }
    });
  }
  const totalChannels = parsed.paletteChannelCount ?? parsed.numComponents;
  for (const def of parsed.channelDefs) {
    if (def.channelIndex < 0 || def.channelIndex >= totalChannels) {
      violations.push(
        violation(
          'R-JPX-STREAM',
          `JPX cdef channelIndex ${def.channelIndex} out of range (channel count ${totalChannels})`,
          location,
        ),
      );
    }
  }
  if (smaskInData === 1 || smaskInData === 2) {
    const hasMatchingOpacityChannel = parsed.channelDefs.some(
      (def) => def.channelIndex >= 0
        && def.channelIndex < totalChannels
        && def.channelType === smaskInData,
    );
    if (!hasMatchingOpacityChannel) {
      violations.push(
        violation(
          'R-JPX-STREAM',
          `Image /SMaskInData ${smaskInData} requires a JPX cdef opacity channel with Typ=${smaskInData}`,
          location,
        ),
      );
    }
  }
  const intentFamily = normalizeIntentColorSpaceFamily(outputIntentColorSpace);
  if (parsed.colorSpecs.length === 0) {
    violations.push(violation('R-JPX-STREAM', 'JPX image has no colr box', location));
  } else if (parsed.brand === 'jp2 ') {
    const firstSpec = parsed.colorSpecs[0];
    const error = firstSpec === undefined
      ? { ruleId: 'R-JPX-STREAM' as const, message: 'JPX image has no colr box' }
      : getJpxColorSpecError(firstSpec, intentFamily, outputIntentProfileId);
    if (error !== undefined) violations.push(violation(error.ruleId, error.message, location));
  } else {
    const maxPrec = Math.max(
      ...parsed.colorSpecs.map((spec) => getJpxSignedPrec(spec.prec)),
    );
    const topSpecs = parsed.colorSpecs.filter(
      (spec) => getJpxSignedPrec(spec.prec) === maxPrec,
    );
    for (const spec of topSpecs) {
      const error = getJpxColorSpecError(spec, intentFamily, outputIntentProfileId);
      if (error !== undefined) {
        violations.push(violation(error.ruleId, error.message, location));
      }
    }
  }
  if (info.pdfColorSpace !== undefined) {
    const pdfChannels = getJpxPdfColorSpaceChannelCount(info.pdfColorSpace);
    const opacityChannels = new Set<number>();
    for (const def of parsed.channelDefs) {
      if (
        def.channelIndex >= 0
        && def.channelIndex < totalChannels
        && (def.channelType === 1 || def.channelType === 2)
      ) {
        opacityChannels.add(def.channelIndex);
      }
    }
    const jpxColorChannels = Math.max(0, totalChannels - opacityChannels.size);
    if (pdfChannels !== undefined && pdfChannels !== jpxColorChannels) {
      violations.push(
        violation(
          'R-JPX-STREAM',
          `JPX image colour channel count (${jpxColorChannels}) does not match PDF /ColorSpace channel count (${pdfChannels})`,
          location,
        ),
      );
    }
  }
  return violations;
};

/**
 * Evaluates ISO 15930-7 §6.16 Image XObject `/Alternates` rules.
 *
 * `/Alternates` may be omitted or an explicit null, and when present must be an
 * array of dictionaries whose `/DefaultForPrinting` entry is absent, null, or a
 * boolean — and must never be `true`.
 *
 * @param info - Collected `/Alternates` structure from the resource walker.
 * @param location - Diagnostic location prefix.
 * @returns `R-IMAGE-ALTERNATES` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluateImageAlternates = (
  info: ImageAlternatesInfo,
  location = 'Image/XObject',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  if (info.malformedAlternates === true) {
    violations.push(violation('R-IMAGE-ALTERNATES', 'Image /Alternates entry must be an array', location));
  }
  for (const entry of info.alternates ?? []) {
    if (!entry.isValidDict) {
      violations.push(
        violation('R-IMAGE-ALTERNATES', `Image /Alternates[${entry.index}] is not a dictionary`, location),
      );
      continue;
    }
    if (entry.malformedDefaultForPrinting) {
      violations.push(
        violation('R-IMAGE-ALTERNATES', `Image /Alternates[${entry.index}] /DefaultForPrinting must be boolean`, location),
      );
      continue;
    }
    if (entry.defaultForPrinting) {
      violations.push(
        violation(
          'R-IMAGE-ALTERNATES',
          `ISO 15930-7 §6.16 prohibits /DefaultForPrinting true in Image /Alternates[${entry.index}]`,
          location,
        ),
      );
    }
  }
  return violations;
};

/**
 * Validates stream-level rules (R-STREAM-F, R-FILTER, R-XOBJECT,
 * R-IMAGE-INTENT) for a stream node.
 *
 * @param stream - Stream node.
 * @param location - Diagnostic location.
 * @param options - Optional resource-kind context (`xobject` requires Subtype).
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateStreamRules = (
  stream: Extract<RuleNode, { kind: 'stream' }>,
  location: string,
  options: { resourceKind?: 'xobject'; profile?: PdfxProfile; pdfx1aVersion?: Pdfx1aVersion; allowJpxDecode?: boolean } = {},
): RuleViolation[] => {
  const profile = options.profile ?? 'pdfx4';
  const pdfx1aVersion = options.pdfx1aVersion ?? '2001';
  const violations: RuleViolation[] = [];
  const entries = stream.entries;
  if (entries.has('F')) violations.push(violation('R-STREAM-F', 'Stream dictionary must not contain /F', location));
  if (entries.has('FFilter') || entries.has('FDecodeParms')) {
    violations.push(violation('R-STREAM-F', 'Stream dictionary must not contain /FFilter or /FDecodeParms', location));
  }

  const isXObject = options.resourceKind === 'xobject'
    || getRuleName(entries.get('Type')) === 'XObject'
    || getRuleName(entries.get('Subtype')) === 'Image';
  const isImageXObject = isXObject && getRuleName(entries.get('Subtype')) === 'Image';
  const filterNode = entries.get('Filter');
  violations.push(
    ...evaluateFilterValue(filterNode, location, {
      profile,
      pdfx1aVersion,
      ...(profile === 'pdfx1a' && isImageXObject && {
        allowedSet: pdfx1aVersion === '2003' ? X1A_2003_ALLOWED_IMAGE_FILTERS : X1A_ALLOWED_IMAGE_FILTERS,
      }),
      ...(profile === 'pdfx4' && isImageXObject && options.allowJpxDecode === true && { allowJpxDecode: true }),
    }),
  );
  if (profile === 'pdfx1a' && isImageXObject) {
    const filterNames = extractFilterNames(filterNode);
    if (filterNames.some((n) => n === 'CCITTFaxDecode' || n === 'CCF')) {
      const imageMaskNode = entries.get('ImageMask');
      const isImageMask = imageMaskNode?.kind === 'boolean' && imageMaskNode.value;
      const bpc = getRuleNumber(entries.get('BitsPerComponent'));
      if (!isImageMask && bpc !== 1) {
        violations.push(
          violation(
            'R-X1A-FILTER',
            `CCITTFaxDecode is only allowed in PDF/X-1a for 1-bit images or ImageMask (got BitsPerComponent=${bpc ?? 'missing'})`,
            location,
          ),
        );
      }
    }
  }
  if (isXObject) {
    const subtype = getRuleName(entries.get('Subtype'));
    if (subtype !== 'Form' && subtype !== 'Image') {
      violations.push(violation('R-XOBJECT', `XObject Subtype must be Form or Image (got ${subtype ?? 'missing'})`, location));
    }
    for (const key of ['OPI', 'Ref', 'Subtype2']) {
      const val = entries.get(key);
      if (val !== undefined && !isExplicitNull(val)) {
        violations.push(violation('R-XOBJECT', `XObject must not contain /${key}`, location));
      }
    }
    // ISO 15930-7 §6.16: Image XObjects may carry /Alternates (validated by
    // evaluateImageAlternates); Form XObjects still prohibit the key.
    if (subtype !== 'Image') {
      const alternates = entries.get('Alternates');
      if (alternates !== undefined && !isExplicitNull(alternates)) {
        violations.push(violation('R-XOBJECT', 'XObject must not contain /Alternates', location));
      }
    }
    if (subtype === 'Image') {
      const intent = entries.get('Intent');
      if (intent !== undefined) {
        const intentName = getRuleName(intent);
        if (intentName === undefined || !STANDARD_RENDERING_INTENTS.has(intentName)) {
          violations.push(violation('R-IMAGE-INTENT', 'Image /Intent must be a standard rendering intent', location));
        }
      }
    }
  }
  return violations;
};

/** Input for {@link evaluateMetadataStreamDict}. */
export type MetadataStreamRuleInput = {
  /** Metadata stream node (already dereferenced). */
  stream: Extract<RuleNode, { kind: 'stream' }>;
  /** Resolved `/Type` entry value (if dereferenced without error). */
  resolvedType?: RuleNode;
  /** True when dereferencing `/Type` already recorded an error. */
  typeError?: boolean;
  /** Resolved `/Subtype` entry value (if dereferenced without error). */
  resolvedSubtype?: RuleNode;
  /** True when dereferencing `/Subtype` already recorded an error. */
  subtypeError?: boolean;
  /** Resolved `/Filter` entry value (optional; even direct presence of `Filter` key is forbidden). */
  resolvedFilter?: RuleNode;
  /** Diagnostic location / objectRef string (e.g. `'Catalog/Metadata'`, `'Page[0]/XObject/Im1/Metadata'`, `'12 0 R'`). */
  location: string;
  /** Rule ID to emit for metadata-specific violations (default `'V-XMP'`). */
  ruleId?: string;
};

/**
 * Validates a `/Type /Metadata` stream dictionary per ISO 15930-7:2010 §6.10.1
 * (no `/Filter` key) and ISO 32000-1 §14.3.2 (`/Type /Metadata`, `/Subtype /XML`).
 *
 * @param input - Dereferenced metadata stream and resolved entries.
 * @returns Metadata rule violations, plus stream-level rules (external stream keys, disallowed filters).
 * @throws This function does not throw.
 */
export const evaluateMetadataStreamDict = (input: MetadataStreamRuleInput): RuleViolation[] => {
  const ruleId = input.ruleId ?? 'V-XMP';
  const violations: RuleViolation[] = [];
  if (!input.typeError && getRuleName(input.resolvedType) !== 'Metadata') {
    violations.push({ ruleId, message: 'Metadata /Type must be /Metadata', objectRef: input.location });
  }
  if (!input.subtypeError && getRuleName(input.resolvedSubtype) !== 'XML') {
    violations.push({ ruleId, message: 'Metadata /Subtype must be /XML', objectRef: input.location });
  }
  if (input.stream.entries.has('Filter') || input.resolvedFilter !== undefined) {
    violations.push({
      ruleId,
      message: 'Metadata stream must not contain /Filter (ISO 15930-7 §6.10.1)',
      objectRef: input.location,
    });
  }
  violations.push(...evaluateStreamRules(input.stream, input.location, { profile: 'pdfx4' }));
  return violations;
};

/**
 * Validates a stream or inline image `/Filter` value.
 *
 * @param filter - Filter node (name or array of names).
 * @param location - Diagnostic location.
 * @param options - Optional allowed set and rule override for prohibited filters (inline images).
 * @returns Filter violations.
 * @throws This function does not throw.
 */
export const evaluateFilterValue = (
  filter: RuleNode | undefined,
  location: string,
  options: {
    allowedSet?: ReadonlySet<string>;
    prohibitedRuleId?: string;
    profile?: PdfxProfile;
    pdfx1aVersion?: Pdfx1aVersion;
    allowJpxDecode?: boolean;
  } = {},
): RuleViolation[] => {
  if (filter === undefined) return [];
  const profile = options.profile ?? 'pdfx4';
  const pdfx1aVersion = options.pdfx1aVersion ?? '2001';
  const isX1a2003 = profile === 'pdfx1a' && pdfx1aVersion === '2003';
  const allowedSet = options.allowedSet
    ?? (profile === 'pdfx1a'
      ? (isX1a2003 ? X1A_2003_ALLOWED_STREAM_FILTERS : X1A_ALLOWED_STREAM_FILTERS)
      : ALLOWED_STREAM_FILTERS);
  const prohibitedRuleId = options.prohibitedRuleId
    ?? (profile === 'pdfx1a' ? 'R-X1A-FILTER' : 'R-FILTER');
  const names: string[] = [];
  if (filter.kind === 'name') names.push(filter.value);
  else if (filter.kind === 'array') {
    for (const item of filter.items) {
      if (item.kind === 'name') names.push(item.value);
      else return [violation('R-FILTER', '/Filter array must contain only names', location)];
    }
  } else {
    return [violation('R-FILTER', '/Filter must be a name or name array', location)];
  }
  const violations: RuleViolation[] = [];
  const prohibitedFilters = isX1a2003 ? X1A_2003_PROHIBITED_FILTERS : X1A_PROHIBITED_FILTERS;
  for (const name of names) {
    if (profile === 'pdfx1a' && prohibitedFilters.has(name)) {
      violations.push(violation('R-X1A-FILTER', `Filter ${name} is not allowed in PDF/X-1a`, location));
      continue;
    }
    if (name === 'JPXDecode' || name === 'JPX') {
      if (profile === 'pdfx4' && options.allowJpxDecode === true) continue;
      violations.push(violation('R-FILTER', `Filter ${name} is not allowed in v1`, location));
      continue;
    }
    if (name === 'LZWDecode' || name === 'LZW' || name === 'Crypt') {
      violations.push(violation(prohibitedRuleId, `Filter ${name} is prohibited`, location));
      continue;
    }
    if (!allowedSet.has(name)) {
      violations.push(
        violation(profile === 'pdfx1a' ? 'R-X1A-FILTER' : 'R-FILTER', `Unsupported or unknown filter ${name}`, location),
      );
    }
  }
  return violations;
};

/**
 * Recursively checks halftone dictionaries for `R-HALFTONE` rules.
 *
 * @param node - Halftone node or ancestor container.
 * @param location - Diagnostic location.
 * @param violations - Output list to append violations into.
 * @param seen - Cycle guard set.
 * @param requireHalftoneType - When true, requires `/HalftoneType` on dict/stream nodes.
 * @param insideType5 - When true, restricts sub-halftones to `/HalftoneType 1`.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkHalftoneNode = (
  node: RuleNode,
  location: string,
  violations: RuleViolation[],
  seen: Set<RuleNode>,
  requireHalftoneType = false,
  insideType5 = false,
): void => {
  if (seen.has(node)) return;
  seen.add(node);
  if (node.kind === 'dict' || node.kind === 'stream') {
    const entries = node.entries;
    const type = entries.has('HalftoneType') ? getRuleNumber(entries.get('HalftoneType')) : undefined;
    if (requireHalftoneType && !entries.has('HalftoneType')) {
      violations.push(violation('R-HALFTONE', 'Halftone dictionary is missing required /HalftoneType', location));
    } else if (insideType5 && entries.has('HalftoneType') && type !== HALFTONE_TYPE_SPOT) {
      violations.push(
        violation('R-HALFTONE', `Sub-halftone inside HalftoneType 5 must have /HalftoneType 1 (got ${type ?? 'invalid'})`, location),
      );
    } else if (entries.has('HalftoneType') && type !== HALFTONE_TYPE_SPOT && type !== HALFTONE_TYPE_MULTI) {
      violations.push(violation('R-HALFTONE', `HalftoneType must be 1 or 5 (got ${type ?? 'invalid'})`, location));
    }
    const halftoneName = entries.get('HalftoneName');
    if (halftoneName !== undefined && !isExplicitNull(halftoneName)) {
      violations.push(violation('R-HALFTONE', 'Halftone dictionary must not contain /HalftoneName', location));
    }
    if (entries.has('TransferFunction')) {
      const tf = entries.get('TransferFunction');
      if (getRuleName(tf) !== 'Identity') {
        violations.push(violation('R-HALFTONE', 'Halftone /TransferFunction must be /Identity when present', location));
      }
    }
    for (const [key, value] of entries) {
      if (key === 'SpotFunction' || key === 'TransferFunction') continue;
      if (type === HALFTONE_TYPE_MULTI) {
        if (key === 'Type' || key === 'HalftoneType') continue;
        if (value.kind !== 'dict' && value.kind !== 'stream') {
          violations.push(
            violation('R-HALFTONE', `Sub-halftone /${key} inside HalftoneType 5 must be a dictionary or stream (got ${value.kind})`, location),
          );
          continue;
        }
        checkHalftoneNode(value, location, violations, seen, true, true);
        continue;
      }
      checkHalftoneNode(value, location, violations, seen, false, false);
    }
  } else if (node.kind === 'array') {
    for (const item of node.items) checkHalftoneNode(item, location, violations, seen, false, false);
  }
};

/**
 * Validates an ExtGState dictionary (R-EXTGSTATE, R-HALFTONE, R-BLEND).
 *
 * Explicit PDF `null` values on optional/banned entries are treated as absent
 * per PDF 1.6 §3.2.7 (unless `danglingRef === true`).
 *
 * @param node - ExtGState dict/stream node.
 * @param location - Diagnostic location.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateExtGState = (
  node: RuleNode,
  location: string,
  profile: PdfxProfile = 'pdfx4',
  pdfx1aVersion: Pdfx1aVersion = '2001',
): RuleViolation[] => {
  const entries = getRuleEntries(node);
  if (entries === undefined) return [];
  const violations: RuleViolation[] = [];
  if (profile === 'pdfx1a') {
    if (pdfx1aVersion === '2003') {
      const htp = entries.get('HTP');
      if (htp !== undefined && !isExplicitNull(htp)) {
        violations.push(violation('R-X1A-TRANSPARENCY', 'ExtGState must not contain /HTP', location));
      }
      const smask = entries.get('SMask');
      if (smask !== undefined && !isExplicitNull(smask) && getRuleName(smask) !== 'None') {
        violations.push(violation('R-X1A-TRANSPARENCY', 'ExtGState /SMask must be /None', location));
      }
      const bm = entries.get('BM');
      if (bm !== undefined && !isExplicitNull(bm)) {
        const bmName = getRuleName(bm);
        if (bmName !== 'Normal' && bmName !== 'Compatible') {
          violations.push(violation('R-X1A-TRANSPARENCY', 'ExtGState /BM must be /Normal or /Compatible', location));
        }
      }
      for (const key of ['CA', 'ca'] as const) {
        const val = entries.get(key);
        if (val !== undefined && !isExplicitNull(val) && getRuleNumber(val) !== 1) {
          violations.push(violation('R-X1A-TRANSPARENCY', `ExtGState /${key} must be 1`, location));
        }
      }
    } else {
      for (const key of ['ca', 'CA', 'BM', 'SMask', 'HTP', 'AIS', 'TK'] as const) {
        const val = entries.get(key);
        if (val !== undefined && !isExplicitNull(val)) {
          violations.push(violation('R-X1A-TRANSPARENCY', `ExtGState must not contain /${key}`, location));
        }
      }
    }
    // PDF/X-1a:2001/2003 intentionally rejects every `/HT` value here (not
    // routed through `checkHalftoneNode`): the PDF/X-4 HalftoneType 1/5
    // allowance is a PDF/X-4 rule, while PDF/X-1a requires halftone state to
    // be absent. Keep `/TR`, `/TR2`, `/HT`, `/RI` uniformly prohibited.
    for (const key of ['TR', 'TR2', 'HT', 'RI'] as const) {
      const val = entries.get(key);
      if (val !== undefined && !isExplicitNull(val)) {
        violations.push(violation('R-X1A-EXTGSTATE', `ExtGState must not contain /${key}`, location));
      }
    }
  } else {
    const tr = entries.get('TR');
    if (tr !== undefined && !isExplicitNull(tr)) {
      violations.push(violation('R-EXTGSTATE', '/TR is not allowed in ExtGState', location));
    }
    const htp = entries.get('HTP');
    if (htp !== undefined && !isExplicitNull(htp)) {
      violations.push(violation('R-EXTGSTATE', '/HTP is not allowed in ExtGState', location));
    }
    if (entries.has('TR2')) {
      const tr2 = entries.get('TR2');
      if (getRuleName(tr2) !== 'Default') {
        violations.push(violation('R-EXTGSTATE', '/TR2 must be /Default', location));
      }
    }
  }
  if (entries.has('OPM')) {
    const opm = getRuleNumber(entries.get('OPM'));
    if (opm !== 0 && opm !== 1) {
      violations.push(violation('R-EXTGSTATE', 'ExtGState /OPM must be 0 or 1', location));
    }
  }
  for (const key of ['OP', 'op'] as const) {
    if (entries.has(key)) {
      const value = entries.get(key);
      if (value?.kind !== 'boolean') {
        violations.push(violation('R-EXTGSTATE', `ExtGState /${key} must be a boolean`, location));
      }
    }
  }
  if (profile !== 'pdfx1a') {
    for (const key of ['ca', 'CA'] as const) {
      if (entries.has(key)) {
        const value = getRuleNumber(entries.get(key));
        if (value === undefined || !Number.isFinite(value) || value < 0 || value > 1) {
          violations.push(violation('R-EXTGSTATE', `ExtGState /${key} must be a finite number in [0, 1]`, location));
        }
      }
    }
    for (const key of ['AIS', 'TK'] as const) {
      if (entries.has(key)) {
        const value = entries.get(key);
        if (value?.kind !== 'boolean') {
          violations.push(violation('R-EXTGSTATE', `ExtGState /${key} must be a boolean`, location));
        }
      }
    }
  }
  if (profile === 'pdfx1a') return violations;
  const smask = entries.get('SMask');
  if (smask !== undefined && !isExplicitNull(smask)) {
    if (smask.kind === 'name') {
      if (smask.value !== 'None') {
        violations.push(violation('R-EXTGSTATE', `ExtGState /SMask name must be /None (got /${smask.value})`, location));
      }
    } else {
      const smaskEntries = smask.kind === 'dict' ? smask.entries : undefined;
      if (smaskEntries === undefined) {
        violations.push(violation('R-EXTGSTATE', `ExtGState /SMask must be /None or a dictionary (got ${smask.kind})`, location));
      } else {
        if (smaskEntries.has('Type')) {
          const smaskType = getRuleName(smaskEntries.get('Type'));
          if (smaskType !== 'Mask') {
            violations.push(violation('R-EXTGSTATE', `ExtGState /SMask /Type must be /Mask (got /${smaskType ?? 'invalid'})`, location));
          }
        }
        const smaskSubtype = getRuleName(smaskEntries.get('S'));
        if (smaskSubtype !== 'Alpha' && smaskSubtype !== 'Luminosity') {
          violations.push(
            violation('R-EXTGSTATE', `ExtGState /SMask /S must be /Alpha or /Luminosity (got ${smaskSubtype !== undefined ? `/${smaskSubtype}` : 'missing'})`, location),
          );
        }
        if (!smaskEntries.has('G') || isExplicitNull(smaskEntries.get('G'))) {
          violations.push(violation('R-EXTGSTATE', 'ExtGState /SMask dictionary must contain /G Form XObject stream', location));
        }
        if (smaskEntries.has('BC')) {
          const bc = smaskEntries.get('BC');
          if (bc?.kind !== 'array' || bc.items.some((item) => {
            const n = getRuleNumber(item);
            return n === undefined || !Number.isFinite(n);
          })) {
            violations.push(violation('R-EXTGSTATE', 'ExtGState /SMask /BC must be an array of finite numbers', location));
          }
        }
        if (smaskEntries.has('TR')) {
          const smaskTr = smaskEntries.get('TR');
          if (getRuleName(smaskTr) !== 'Identity') {
            violations.push(violation('R-EXTGSTATE', 'ExtGState /SMask /TR must be /Identity when present', location));
          }
        }
      }
    }
  }
  if (entries.has('RI')) {
    const ri = getRuleName(entries.get('RI'));
    if (ri === undefined || !STANDARD_RENDERING_INTENTS.has(ri)) {
      violations.push(violation('R-EXTGSTATE', '/RI must be a standard rendering intent', location));
    }
  }
  if (entries.has('BM')) {
    const bm = entries.get('BM');
    if (bm?.kind === 'array' && bm.items.length === 0) {
      violations.push(violation('R-BLEND', 'ExtGState /BM array must not be empty', location));
    } else {
      const names: Array<string | undefined> = bm?.kind === 'name'
        ? [bm.value]
        : bm?.kind === 'array'
          ? bm.items.map((item) => getRuleName(item))
          : [undefined];
      for (const name of names) {
        if (name === undefined || !STANDARD_BLEND_MODES.has(name)) {
          violations.push(violation('R-BLEND', 'ExtGState /BM value is not a standard blend mode', location));
        }
      }
    }
  }
  const ht = entries.get('HT');
  if (ht !== undefined) {
    if (ht.kind === 'name') {
      if (ht.value !== 'Default') {
        violations.push(violation('R-HALFTONE', `ExtGState /HT name must be /Default (got /${ht.value})`, location));
      }
    } else if (ht.kind === 'dict' || ht.kind === 'stream') {
      checkHalftoneNode(ht, location, violations, new Set(), true);
    } else {
      violations.push(violation('R-HALFTONE', `ExtGState /HT must be /Default or a halftone dictionary/stream (got ${ht.kind})`, location));
    }
  }
  return violations;
};

/**
 * Validates an SFNT header and every table directory record's byte bounds.
 *
 * @param fontProgram - Embedded TTF or OpenType bytes.
 * @param label - Context label for error messages.
 * @param fontSubtype - Optional parent font subtype used to reject CFF (`OTTO`) outlines on `TrueType`/`CIDFontType2`.
 * @returns Descriptive error message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
const validateSfntDirectoryHeader = (
  fontProgram: Uint8Array,
  label: string,
  fontSubtype?: string,
): string | undefined => {
  if (fontProgram.byteLength < SFNT_HEADER_SIZE) {
    return `${label} header is truncated (${fontProgram.byteLength} bytes)`;
  }
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const sfntVersion = view.getUint32(0, false);
  if (
    sfntVersion !== SFNT_VERSION_TRUETYPE
    && sfntVersion !== SFNT_VERSION_TRUE
    && sfntVersion !== SFNT_VERSION_TYP1
    && sfntVersion !== SFNT_VERSION_OTTO
  ) {
    return `${label} has invalid SFNT version 0x${sfntVersion.toString(16)}`;
  }
  if (sfntVersion === SFNT_VERSION_OTTO && (fontSubtype === 'TrueType' || fontSubtype === 'CIDFontType2')) {
    return `${label} for font subtype "${fontSubtype}" must not use CFF (OTTO) OpenType outlines`;
  }
  const numTables = view.getUint16(SFNT_NUM_TABLES_OFFSET, false);
  if (numTables === 0) {
    return `${label} table directory is empty (0 tables)`;
  }
  if (SFNT_HEADER_SIZE + numTables * SFNT_TABLE_RECORD_SIZE > fontProgram.byteLength) {
    return `${label} table directory (${numTables} tables) exceeds stream size ${fontProgram.byteLength}`;
  }
  for (let i = 0; i < numTables; i++) {
    const record = SFNT_HEADER_SIZE + i * SFNT_TABLE_RECORD_SIZE;
    const offset = view.getUint32(record + SFNT_TABLE_OFFSET_FIELD, false);
    const length = view.getUint32(record + SFNT_TABLE_LENGTH_FIELD, false);
    if (offset > fontProgram.byteLength || length > fontProgram.byteLength - offset) {
      return `${label} table record ${i} (offset=${offset}, length=${length}) exceeds stream size ${fontProgram.byteLength}`;
    }
  }
  return undefined;
};

/**
 * Validates the byte bounds of a CFF 1.0 INDEX starting at `pos` and returns
 * the byte offset immediately after it.
 *
 * @param bytes - Embedded CFF font program bytes.
 * @param pos - Starting byte offset of the INDEX structure.
 * @param label - Human-readable INDEX label for error messages.
 * @param requireNonEmpty - Whether `count === 0` should be rejected.
 * @returns `{ nextOffset }` on success or `{ error }` describing the truncation/bound failure.
 * @throws This function does not throw.
 */
const validateCffIndex = (
  bytes: Uint8Array,
  pos: number,
  label: string,
  requireNonEmpty: boolean,
): { nextOffset: number } | { error: string } => {
  if (pos + CFF_INDEX_COUNT_SIZE > bytes.byteLength) {
    return { error: `${label} is truncated (missing count)` };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(pos, false);
  if (requireNonEmpty && count === 0) {
    return { error: `${label} must contain at least 1 entry` };
  }
  if (count === 0) {
    return { nextOffset: pos + CFF_INDEX_COUNT_SIZE };
  }
  if (pos + CFF_INDEX_HEADER_SIZE > bytes.byteLength) {
    return { error: `${label} is truncated (missing offSize)` };
  }
  const offSize = bytes[pos + CFF_INDEX_COUNT_SIZE] ?? 0;
  if (offSize < CFF_OFFSIZE_MIN || offSize > CFF_OFFSIZE_MAX) {
    return { error: `${label} has invalid offSize ${offSize} (expected 1..4)` };
  }
  const offsetArrayStart = pos + CFF_INDEX_HEADER_SIZE;
  const offsetCount = count + 1;
  const dataBase = offsetArrayStart + offsetCount * offSize - CFF_INDEX_FIRST_OFFSET;
  if (dataBase + CFF_INDEX_FIRST_OFFSET > bytes.byteLength) {
    return { error: `${label} offset array exceeds stream size ${bytes.byteLength}` };
  }
  const readOffset = (index: number): number => {
    let val = 0;
    const base = offsetArrayStart + index * offSize;
    for (let k = 0; k < offSize; k++) {
      val = val * BYTE_VALUE_RADIX + (bytes[base + k] ?? 0);
    }
    return val;
  };
  let prev = readOffset(0);
  if (prev !== CFF_INDEX_FIRST_OFFSET) {
    return { error: `${label} first offset must be ${CFF_INDEX_FIRST_OFFSET} (got ${prev})` };
  }
  for (let i = 1; i <= count; i++) {
    const curr = readOffset(i);
    if (curr < prev || dataBase + curr > bytes.byteLength) {
      return { error: `${label} offset[${i}]=${curr} is out of bounds for stream size ${bytes.byteLength}` };
    }
    prev = curr;
  }
  return { nextOffset: dataBase + prev };
};

/**
 * Validates the SFNT table directory header, checks `offset + length <= byteLength`,
 * and locates a table slice by 4-byte tag.
 *
 * @param fontProgram - Embedded TrueType/SFNT bytes.
 * @param targetTag - Four-character table tag (e.g. `'cmap'`, `'maxp'`).
 * @returns Byte offset and length of the table within `fontProgram`, or undefined when invalid/absent.
 * @throws This function does not throw.
 */
export const findSfntTable = (
  fontProgram: Uint8Array,
  targetTag: string,
): { offset: number; length: number } | undefined => {
  if (validateSfntDirectoryHeader(fontProgram, 'SFNT') !== undefined) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const numTables = view.getUint16(SFNT_NUM_TABLES_OFFSET, false);
  for (let i = 0; i < numTables; i++) {
    const record = SFNT_HEADER_SIZE + i * SFNT_TABLE_RECORD_SIZE;
    const tag = String.fromCharCode(
      fontProgram[record] ?? 0,
      fontProgram[record + 1] ?? 0,
      fontProgram[record + 2] ?? 0,
      fontProgram[record + 3] ?? 0,
    );
    if (tag === targetTag) {
      const offset = view.getUint32(record + SFNT_TABLE_OFFSET_FIELD, false);
      const length = view.getUint32(record + SFNT_TABLE_LENGTH_FIELD, false);
      return { offset, length };
    }
  }
  return undefined;
};

/**
 * Parses TrueType `cmap` encoding subtable records `(platformID, encodingID)`
 * for R-FONT-ENCODING (ISO 15930-7 §6.5.4).
 *
 * Validates the SFNT header version, `cmap` table bounds and version 0, and
 * each subtable's offset and declared length field.
 *
 * @param fontProgram - Embedded TTF bytes (FontFile2).
 * @returns List of encoding records, or undefined when malformed.
 * @throws This function does not throw.
 */
export const readTtfCmapEncodings = (
  fontProgram: Uint8Array,
): Array<{ platformId: number; encodingId: number }> | undefined => {
  const cmapTable = findSfntTable(fontProgram, 'cmap');
  if (cmapTable === undefined || cmapTable.length < CMAP_HEADER_SIZE) return undefined;
  const cmapOffset = cmapTable.offset;
  const cmapEnd = cmapOffset + cmapTable.length;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const cmapVersion = view.getUint16(cmapOffset, false);
  if (cmapVersion !== 0) return undefined;
  const numRecords = view.getUint16(cmapOffset + CMAP_NUM_TABLES_OFFSET, false);
  const records: Array<{ platformId: number; encodingId: number }> = [];
  for (let i = 0; i < numRecords; i++) {
    const recOffset = cmapOffset + CMAP_HEADER_SIZE + i * CMAP_ENCODING_RECORD_SIZE;
    if (recOffset + CMAP_ENCODING_RECORD_SIZE > cmapEnd) return undefined;
    const subtableOffset = view.getUint32(recOffset + CMAP_SUBTABLE_OFFSET_FIELD, false);
    const minSubtableOffset = CMAP_HEADER_SIZE + numRecords * CMAP_ENCODING_RECORD_SIZE;
    if (
      subtableOffset < minSubtableOffset
      || subtableOffset > cmapTable.length
      || CMAP_MIN_SUBTABLE_BYTES > cmapTable.length - subtableOffset
    ) {
      return undefined;
    }
    const subtablePos = cmapOffset + subtableOffset;
    const format = view.getUint16(subtablePos, false);
    const remaining = cmapEnd - subtablePos;
    if (CMAP_SHORT_LENGTH_FORMATS.has(format)) {
      const minBytes = format === 0 ? CMAP_FORMAT0_MIN_BYTES : CMAP_SHORT_MIN_BYTES;
      if (remaining < minBytes) return undefined;
      const declaredLength = view.getUint16(subtablePos + CMAP_SHORT_LENGTH_OFFSET, false);
      if (declaredLength < minBytes || declaredLength > remaining) return undefined;
    } else if (CMAP_LONG_LENGTH_FORMATS.has(format)) {
      if (remaining < CMAP_LONG_MIN_BYTES) return undefined;
      const declaredLength = view.getUint32(subtablePos + CMAP_LONG_LENGTH_OFFSET, false);
      if (declaredLength < CMAP_LONG_MIN_BYTES || declaredLength > remaining) return undefined;
    } else if (format === CMAP_FORMAT_VARIATION) {
      if (remaining < CMAP_VARIATION_MIN_BYTES) return undefined;
      const declaredLength = view.getUint32(subtablePos + CMAP_VARIATION_LENGTH_OFFSET, false);
      if (declaredLength < CMAP_VARIATION_MIN_BYTES || declaredLength > remaining) return undefined;
    } else {
      return undefined;
    }
    records.push({
      platformId: view.getUint16(recOffset, false),
      encodingId: view.getUint16(recOffset + CMAP_ENCODING_RECORD_ENCODING_OFFSET, false),
    });
  }
  return records;
};

/**
 * Parses `maxp.numGlyphs` from an embedded TrueType (`FontFile2`) font program.
 * Validates the `maxp` table version (`0x00005000` or `0x00010000`) and bounds.
 *
 * @param fontProgram - Embedded TTF bytes.
 * @returns Total glyph count, or undefined when malformed or missing `maxp`.
 * @throws This function does not throw.
 */
export const readTtfMaxpNumGlyphs = (fontProgram: Uint8Array): number | undefined => {
  const maxpTable = findSfntTable(fontProgram, 'maxp');
  if (maxpTable === undefined || maxpTable.length < MAXP_MIN_SIZE) return undefined;
  const view = new DataView(fontProgram.buffer, fontProgram.byteOffset, fontProgram.byteLength);
  const version = view.getUint32(maxpTable.offset, false);
  if (version !== MAXP_VERSION_05 && version !== MAXP_VERSION_10) return undefined;
  return view.getUint16(maxpTable.offset + MAXP_NUM_GLYPHS_OFFSET, false);
};

/**
 * Validates the binary header of an embedded Type 1 (`FontFile`), CFF
 * (`FontFile3` `/Type1C` or `/CIDFontType0C`), or OpenType (`FontFile3`
 * `/OpenType`) font program stream.
 *
 * @param key - FontDescriptor entry key (`FontFile` | `FontFile2` | `FontFile3`).
 * @param bytes - Decoded font program bytes.
 * @param ff3Subtype - `/Subtype` name on a `/FontFile3` stream (when applicable).
 * @param fontSubtype - Optional parent font subtype (e.g. `TrueType`, `CIDFontType2`).
 * @returns Descriptive error message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
export const validateEmbeddedFontProgramHeader = (
  key: 'FontFile' | 'FontFile2' | 'FontFile3',
  bytes: Uint8Array,
  ff3Subtype?: string,
  fontSubtype?: string,
): string | undefined => {
  if (bytes.byteLength === 0) {
    return `Embedded font program /${key} is empty`;
  }
  if (key === 'FontFile') {
    if (bytes[0] === PFB_MARKER_BYTE) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let pos = 0;
      let segIndex = 0;
      let sawEof = false;
      while (pos < bytes.byteLength) {
        if (bytes[pos] !== PFB_MARKER_BYTE || pos + PFB_MARKER_HEADER_SIZE > bytes.byteLength) {
          return `Embedded Type1 /FontFile PFB header is truncated at offset ${pos}`;
        }
        const segType = bytes[pos + 1];
        if (segType === PFB_SEG_EOF) {
          if (segIndex === 0) {
            return 'Embedded Type1 /FontFile PFB starts with invalid segment type 3';
          }
          pos += PFB_MARKER_HEADER_SIZE;
          if (pos !== bytes.byteLength) {
            return `Embedded Type1 /FontFile PFB has trailing bytes after EOF marker (${bytes.byteLength - pos} bytes)`;
          }
          sawEof = true;
          break;
        }
        if (pos + PFB_HEADER_SIZE > bytes.byteLength) {
          return 'Embedded Type1 /FontFile PFB header is truncated';
        }
        if (segType !== PFB_SEG_ASCII && segType !== PFB_SEG_BINARY) {
          return `Embedded Type1 /FontFile PFB starts with invalid segment type ${segType ?? 'none'}`;
        }
        const segLen = view.getUint32(pos + PFB_SEGMENT_LENGTH_OFFSET, true);
        if (segLen === 0 || pos + PFB_HEADER_SIZE + segLen > bytes.byteLength) {
          return `Embedded Type1 /FontFile PFB segment length ${segLen} exceeds stream size ${bytes.byteLength}`;
        }
        if (segIndex === 0) {
          if (segType !== PFB_SEG_ASCII) {
            return 'Embedded Type1 /FontFile PFB first segment must be ASCII (type 1)';
          }
          const head = Buffer.from(bytes.subarray(pos + PFB_HEADER_SIZE, pos + PFB_HEADER_SIZE + Math.min(segLen, PFB_HEADER_SAMPLE_BYTES))).toString('latin1');
          if (!head.startsWith(PFA_MAGIC_PS_ADOBE) && !head.startsWith(PFA_MAGIC_TYPE1)) {
            return 'Embedded Type1 /FontFile PFB first segment lacks a valid PostScript font header';
          }
        }
        pos += PFB_HEADER_SIZE + segLen;
        segIndex++;
      }
      if (!sawEof) {
        return 'Embedded Type1 /FontFile PFB is missing EOF marker (0x80 0x03)';
      }
      return undefined;
    }
    const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(PFA_MAGIC_PS_ADOBE.length, bytes.byteLength)).toString('latin1');
    if (head.startsWith(PFA_MAGIC_PS_ADOBE) || head.startsWith(PFA_MAGIC_TYPE1)) {
      const fullText = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
      const eexecMatch = /(?:^|[\s\x00])eexec(?=[\s\x00]|$)/.exec(fullText);
      let clearPos = -1;
      for (const m of fullText.matchAll(/(?:^|[\s\x00])cleartomark(?=[\s\x00]|$)/g)) {
        clearPos = m.index ?? -1;
      }
      if (eexecMatch === null || clearPos === -1 || clearPos <= eexecMatch.index) {
        return 'Embedded Type1 /FontFile PFA body is truncated (must contain eexec followed by cleartomark)';
      }
      return undefined;
    }
    return 'Embedded Type1 /FontFile lacks a valid PFB (0x80) or PFA (%!PS-AdobeFont- / %!FontType1-) header';
  }
  if (key === 'FontFile2') {
    return validateSfntDirectoryHeader(bytes, 'Embedded TrueType /FontFile2', fontSubtype);
  }
  if (key === 'FontFile3') {
    if (ff3Subtype === 'Type1C' || ff3Subtype === 'CIDFontType0C') {
      if (bytes.byteLength < CFF_HEADER_MIN_SIZE) {
        return `Embedded CFF /FontFile3 (/${ff3Subtype}) header is truncated (${bytes.byteLength} bytes)`;
      }
      const major = bytes[0] ?? 0;
      const hdrSize = bytes[2] ?? 0;
      const offSize = bytes[3] ?? 0;
      if (major !== CFF_MAJOR_V1) {
        return `Embedded CFF /FontFile3 (/${ff3Subtype}) has unsupported major version ${major} (expected 1)`;
      }
      if (hdrSize < CFF_HEADER_MIN_SIZE || hdrSize > bytes.byteLength) {
        return `Embedded CFF /FontFile3 (/${ff3Subtype}) has invalid hdrSize ${hdrSize} for stream length ${bytes.byteLength}`;
      }
      if (offSize < CFF_OFFSIZE_MIN || offSize > CFF_OFFSIZE_MAX) {
        return `Embedded CFF /FontFile3 (/${ff3Subtype}) has invalid offSize ${offSize} (expected 1..4)`;
      }
      const nameIdx = validateCffIndex(bytes, hdrSize, `Embedded CFF /FontFile3 (/${ff3Subtype}) Name INDEX`, true);
      if ('error' in nameIdx) return nameIdx.error;
      const topDictIdx = validateCffIndex(bytes, nameIdx.nextOffset, `Embedded CFF /FontFile3 (/${ff3Subtype}) Top DICT INDEX`, true);
      if ('error' in topDictIdx) return topDictIdx.error;
      const strIdx = validateCffIndex(bytes, topDictIdx.nextOffset, `Embedded CFF /FontFile3 (/${ff3Subtype}) String INDEX`, false);
      if ('error' in strIdx) return strIdx.error;
      const subrIdx = validateCffIndex(bytes, strIdx.nextOffset, `Embedded CFF /FontFile3 (/${ff3Subtype}) Global Subr INDEX`, false);
      if ('error' in subrIdx) return subrIdx.error;
      return undefined;
    }
    if (ff3Subtype === 'OpenType') {
      return validateSfntDirectoryHeader(bytes, 'Embedded OpenType /FontFile3', fontSubtype);
    }
    return `Embedded /FontFile3 has unsupported or missing /Subtype (${ff3Subtype ?? 'missing'})`;
  }
  return undefined;
};

/**
 * Parses a TrueType `cmap` table encoding record count for R-FONT-ENCODING.
 *
 * @param fontProgram - Embedded TTF bytes (FontFile2).
 * @returns Number of cmap encoding records, or undefined when malformed.
 * @throws This function does not throw.
 */
export const countTtfCmapEncodings = (fontProgram: Uint8Array): number | undefined =>
  readTtfCmapEncodings(fontProgram)?.length;

/**
 * Validates TrueType encoding rules (R-FONT-ENCODING, ISO 15930-7 §6.5.4).
 *
 * Enforces mutually exclusive `Symbolic` (bit 4) vs `Nonsymbolic` (bit 32)
 * FontDescriptor flags.
 *
 * @param input - Font dictionary facts.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateTrueTypeEncoding = (input: {
  subtype: string;
  fontDict: RuleNode;
  flags: number | undefined;
  cmapEncodingCount: number | undefined;
  cmapEncodings?: Array<{ platformId: number; encodingId: number }>;
  location: string;
}): RuleViolation[] => {
  if (input.subtype !== 'TrueType') return [];
  const entries = getRuleEntries(input.fontDict);
  if (entries === undefined) return [];
  const violations: RuleViolation[] = [];
  const validFlags = input.flags !== undefined && Number.isInteger(input.flags) ? input.flags : undefined;
  if (validFlags === undefined) {
    violations.push(
      violation('R-FONT-ENCODING', 'TrueType FontDescriptor /Flags must be an integer', input.location),
    );
    return violations;
  }
  const symbolic = (validFlags & FONT_FLAG_SYMBOLIC) !== 0;
  const nonsymbolic = (validFlags & FONT_FLAG_NONSYMBOLIC) !== 0;
  if (symbolic === nonsymbolic) {
    violations.push(
      violation(
        'R-FONT-ENCODING',
        symbolic
          ? 'TrueType FontDescriptor /Flags must not set both Symbolic (4) and Nonsymbolic (32)'
          : 'TrueType FontDescriptor /Flags must set either Symbolic (4) or Nonsymbolic (32)',
        input.location,
      ),
    );
    return violations;
  }
  const encoding = entries.get('Encoding');

  if (symbolic) {
    if (encoding !== undefined) {
      violations.push(violation('R-FONT-ENCODING', 'Symbolic TrueType font must not specify /Encoding', input.location));
    }
    const count = input.cmapEncodings?.length ?? input.cmapEncodingCount;
    if (count === undefined) {
      violations.push(violation('R-FONT-ENCODING', 'Cannot inspect TrueType cmap encodings', input.location));
    } else if (count !== 1) {
      violations.push(
        violation(
          'R-FONT-ENCODING',
          `Symbolic TrueType cmap must contain exactly one encoding (got ${count})`,
          input.location,
        ),
      );
    } else if (input.cmapEncodings === undefined) {
      violations.push(
        violation('R-FONT-ENCODING', 'Cannot verify Symbolic TrueType cmap (platformId, encodingId)', input.location),
      );
    } else {
      const only = input.cmapEncodings[0];
      // ISO 15930-7 §6.5.4 requires a single cmap encoding for symbolic TrueType fonts;
      // restricting to (3,0) Microsoft Symbol or (1,0) Mac Roman is a stricter PDF/A-style check.
      const allowedSymbolic = (only?.platformId === CMAP_PLATFORM_WIN && only.encodingId === CMAP_ENCODING_SYMBOL)
        || (only?.platformId === CMAP_PLATFORM_MAC && only.encodingId === CMAP_ENCODING_MAC_ROMAN);
      if (!allowedSymbolic) {
        violations.push(
          violation(
            'R-FONT-ENCODING',
            `Symbolic TrueType cmap encoding (${only?.platformId ?? -1},${only?.encodingId ?? -1}) is not allowed`,
            input.location,
          ),
        );
      }
    }
    return violations;
  }

  if (encoding === undefined) {
    violations.push(
      violation('R-FONT-ENCODING', 'Non-symbolic TrueType font must specify WinAnsiEncoding or MacRomanEncoding', input.location),
    );
    return violations;
  }
  if (encoding.kind === 'name') {
    if (encoding.value !== 'WinAnsiEncoding' && encoding.value !== 'MacRomanEncoding') {
      violations.push(
        violation('R-FONT-ENCODING', `Non-symbolic TrueType Encoding must be WinAnsiEncoding or MacRomanEncoding (got ${encoding.value})`, input.location),
      );
    }
    return violations;
  }
  if (encoding.kind === 'dict') {
    const base = getRuleName(encoding.entries.get('BaseEncoding'));
    if (base !== 'WinAnsiEncoding' && base !== 'MacRomanEncoding') {
      violations.push(
        violation('R-FONT-ENCODING', 'Non-symbolic TrueType BaseEncoding must be WinAnsiEncoding or MacRomanEncoding', input.location),
      );
    }
    // ISO 15930-7 §6.5.4 permits /Differences on non-symbolic TrueType fonts provided
    // entries do not map codes to /.notdef (checked in text glyph evaluation).
    return violations;
  }
  violations.push(violation('R-FONT-ENCODING', 'Non-symbolic TrueType /Encoding has an invalid type', input.location));
  return violations;
};

/**
 * Validates raw PDF name encoding (ISO 15930-7 §6.6): bytes outside 33–126 and
 * PDF delimiter characters `()<>[]{}/%` (PDF 1.6 §3.2.4) must be `#XX` escaped,
 * `#00` is forbidden (PDF 1.6 §3.2.4), rejecting control escapes `#01`–`#1F` is a
 * stricter policy than PDF 1.6 §3.2.4, malformed `#` escapes are rejected, and
 * the expanded bytes must be valid UTF-8.
 *
 * @param raw - Raw name text without the leading slash.
 * @param location - Diagnostic location.
 * @param ruleId - Rule ID to use (default `R-FONT-NAME`).
 * @returns Decoded name and violations.
 * @throws This function does not throw.
 */
export const checkPdfNameRaw = (
  raw: string,
  location: string,
  ruleId = 'R-FONT-NAME',
): { decoded: string; violations: RuleViolation[] } => {
  const violations: RuleViolation[] = [];
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < MIN_PRINTABLE_NAME_BYTE || code > MAX_PRINTABLE_NAME_BYTE) {
      violations.push(
        violation(ruleId, 'Name contains a character outside 33–126 that is not #XX escaped', location),
      );
      if (code <= BYTE_MASK) bytes.push(code);
      continue;
    }
    if (isPdfDelimiterCode(code)) {
      violations.push(
        violation(ruleId, `Name contains unescaped PDF delimiter "${String.fromCharCode(code)}"`, location),
      );
      bytes.push(code);
      continue;
    }
    if (code === BYTE_HASH) {
      const hex = raw.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        const expanded = Number.parseInt(hex, HEX_RADIX);
        if (expanded === BYTE_NULL) {
          violations.push(violation(ruleId, 'Name must not contain null byte escape #00', location));
        } else if (expanded <= MAX_CONTROL_NAME_BYTE || expanded === BYTE_DEL) {
          violations.push(violation(ruleId, `Name contains unexpected control byte escape #${hex.toUpperCase()}`, location));
        }
        bytes.push(expanded);
        i += 2;
        continue;
      }
      violations.push(violation(ruleId, 'Name contains a malformed # escape', location));
      bytes.push(code);
      continue;
    }
    bytes.push(code);
  }
  const buffer = Buffer.from(bytes);
  try {
    const decoded = UTF8_FATAL_DECODER.decode(buffer);
    return { decoded, violations };
  } catch {
    violations.push(violation(ruleId, 'Name is not valid UTF-8 after expanding #XX escapes', location));
    return { decoded: buffer.toString('latin1'), violations };
  }
};

/**
 * Validates subset font name syntax and document-wide subset tag uniqueness.
 *
 * @param decodedName - Decoded BaseFont/FontName.
 * @param objectId - Distinct font object identity.
 * @param seenTags - Document-wide tag → objectId map.
 * @param location - Diagnostic location.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const checkSubsetFontName = (
  decodedName: string,
  objectId: string,
  seenTags: Map<string, string>,
  location: string,
): RuleViolation[] => {
  const plus = decodedName.indexOf('+');
  if (plus < 0) {
    // Heuristic targeting pdf-lib's non-standard subset naming (e.g. "SabmlM-1234").
    if (/^[A-Za-z]{6}-\d+$/.test(decodedName)) {
      return [violation('R-FONT-NAME', `Subset font name "${decodedName}" must use a 6 uppercase-letter tag followed by '+'`, location)];
    }
    return [];
  }
  const prefix = decodedName.slice(0, plus);
  if (!/^[A-Z]{6}$/.test(prefix)) {
    return [violation('R-FONT-NAME', `Font subset tag "${prefix}" must be 6 uppercase letters`, location)];
  }
  if (plus >= decodedName.length - 1) {
    return [violation('R-FONT-NAME', `Subset font name "${decodedName}" must have a PostScript name after '+'`, location)];
  }
  const existing = seenTags.get(prefix);
  if (existing !== undefined && existing !== objectId) {
    return [violation('R-FONT-NAME', `Font subset tag "${prefix}" is duplicated by another font`, location)];
  }
  seenTags.set(prefix, objectId);
  return [];
};

/**
 * Reports whether a byte code is defined in the given PDF simple encoding table
 * (`WinAnsiEncoding`, `MacRomanEncoding`, or `StandardEncoding`, PDF 1.6 Table D.2).
 *
 * @param encoding - Simple encoding name.
 * @param code - Single-byte character code (`0..255`).
 * @returns True when mapped to a defined glyph.
 * @throws This function does not throw.
 */
const isDefinedSimpleEncodingCode = (encoding: string, code: number): boolean => {
  if (code === 0) return false;
  if (encoding === 'WinAnsiEncoding') {
    if (code >= SIMPLE_ENC_ASCII_MIN && code <= SIMPLE_ENC_ASCII_MAX) return true;
    if (code >= WIN_ANSI_UPPER_MIN && code <= SIMPLE_ENC_BYTE_MAX) return true;
    return WIN_ANSI_MID_CODES.has(code);
  }
  if (encoding === 'MacRomanEncoding') {
    // PDF 1.6 Table D.2: 0xF0 (Apple logo) is undefined in MacRomanEncoding.
    return (code >= SIMPLE_ENC_ASCII_MIN && code <= SIMPLE_ENC_ASCII_MAX)
      || (code >= SIMPLE_ENC_HIGH_MIN && code <= SIMPLE_ENC_BYTE_MAX && code !== MAC_ROMAN_APPLE_LOGO);
  }
  // StandardEncoding (PDF 1.6 Table D.2)
  if (code >= SIMPLE_ENC_ASCII_MIN && code <= SIMPLE_ENC_ASCII_MAX) return true;
  return STANDARD_ENCODING_HIGH_CODES.has(code);
};

/**
 * Resolves a single-byte character code to its PostScript glyph name for
 * printable ASCII under StandardEncoding, WinAnsiEncoding, or MacRomanEncoding
 * (PDF 1.6 Table D.2).
 *
 * @param encoding - Simple encoding name.
 * @param code - Character code (`0..255`).
 * @returns PostScript glyph name, or `undefined` when outside the mapped range.
 * @throws This function does not throw.
 */
export const resolveSimpleEncodingGlyphName = (encoding: string, code: number): string | undefined => {
  if (!isDefinedSimpleEncodingCode(encoding, code)) return undefined;
  if (code >= SIMPLE_ENC_HIGH_MIN) {
    if (encoding === 'WinAnsiEncoding') return WIN_ANSI_HIGH_GLYPH_NAMES[code];
    if (encoding === 'MacRomanEncoding') return MAC_ROMAN_HIGH_GLYPH_NAMES[code];
    return STANDARD_ENCODING_HIGH_GLYPH_NAMES[code];
  }
  if (code >= ASCII_DIGIT_MIN && code <= ASCII_DIGIT_MAX) return DIGIT_GLYPH_NAMES[code - ASCII_DIGIT_MIN];
  if (code >= ASCII_UPPER_MIN && code <= ASCII_UPPER_MAX) return String.fromCharCode(code);
  if (code >= ASCII_LOWER_MIN && code <= ASCII_LOWER_MAX) return String.fromCharCode(code);
  if (encoding === 'StandardEncoding') {
    if (code === CODE_QUOTE_RIGHT) return 'quoteright';
    if (code === CODE_QUOTE_LEFT) return 'quoteleft';
  }
  return ASCII_PUNCT_GLYPH_NAMES[code];
};

/**
 * Checks whether a CID has its bit set in a `/CIDSet` bitmap (MSB-first per
 * ISO 32000-1 §9.7.4.2).
 *
 * @param cidSet - Decoded CIDSet bytes.
 * @param cid - CID to test.
 * @returns True when the CID bit is set.
 * @throws This function does not throw.
 */
const isCidMarkedInCidSet = (cidSet: Uint8Array, cid: number): boolean => {
  const byteIndex = cid >> 3;
  const bitMask = 0x80 >> (cid & 7);
  return byteIndex < cidSet.length && (((cidSet[byteIndex] ?? 0) & bitMask) !== 0);
};

/**
 * Validates decoded Type0 CIDs against the descendant font program and
 * `/CIDSet` bitmap.
 *
 * @param font - Resolved Type0 font descriptor.
 * @param cids - Decoded CIDs in text order.
 * @param location - Diagnostic location.
 * @param violations - Violation accumulator.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateType0Cids = (
  font: ResolvedFont,
  cids: readonly number[],
  location: string,
  violations: RuleViolation[],
): void => {
  const fontLabel = font.baseFontName ?? font.key;
  if (font.cidFontType0 === true) {
    if (font.cidFontType0ParseFailed === true) {
      violations.push(
        violation(
          'R-FONT-PROGRAM',
          `CIDFontType0 CFF font program could not be parsed for font "${fontLabel}"`,
          location,
        ),
      );
      return;
    }
    for (const cid of cids) {
      if (cid === 0) {
        violations.push(
          violation('R-NOTDEF', `Text references .notdef glyph (CID 0, GID 0) in font "${fontLabel}"`, location),
        );
        continue;
      }
      if (font.cidFontType0ValidCids !== undefined) {
        if (!font.cidFontType0ValidCids.has(cid)) {
          violations.push(
            violation('R-NOTDEF', `Text references undefined CID ${cid} in CFF font "${fontLabel}"`, location),
          );
        }
      } else if (font.cidFontType0NGlyphs !== undefined && cid >= font.cidFontType0NGlyphs) {
        violations.push(
          violation('R-NOTDEF', `Text references out-of-range CID ${cid} (>= nGlyphs ${font.cidFontType0NGlyphs}) in CFF font "${fontLabel}"`, location),
        );
      }
      if (font.cidSet !== undefined && !isCidMarkedInCidSet(font.cidSet, cid)) {
        violations.push(
          violation('R-FONT-MAPPING', `Text references CID ${cid} not marked in FontDescriptor /CIDSet for font "${fontLabel}"`, location),
        );
      }
    }
    return;
  }
  for (const cid of cids) {
    if (cid === 0) {
      violations.push(
        violation('R-NOTDEF', `Text references .notdef glyph (CID 0, GID 0) in font "${fontLabel}"`, location),
      );
      continue;
    }
    let gid: number;
    if (font.cidToGid === undefined || font.cidToGid === 'identity') {
      gid = cid;
    } else {
      const offset = cid * CID_BYTE_STRIDE;
      gid = offset + 1 < font.cidToGid.length
        ? ((font.cidToGid[offset] ?? 0) << BYTE_SHIFT_BITS) | (font.cidToGid[offset + 1] ?? 0)
        : 0;
    }
    if (gid === 0) {
      violations.push(
        violation('R-NOTDEF', `Text references .notdef glyph (CID ${cid}, GID 0) in font "${fontLabel}"`, location),
      );
    } else if (font.numGlyphs !== undefined && gid >= font.numGlyphs) {
      violations.push(
        violation('R-NOTDEF', `Text references out-of-range glyph (CID ${cid}, GID ${gid} >= numGlyphs ${font.numGlyphs}) in font "${fontLabel}"`, location),
      );
    }
    if (font.cidSet !== undefined && !isCidMarkedInCidSet(font.cidSet, cid)) {
      violations.push(
        violation('R-FONT-MAPPING', `Text references CID ${cid} not marked in FontDescriptor /CIDSet for font "${fontLabel}"`, location),
      );
    }
  }
};

/**
 * Extracts the character codes (simple fonts) or CIDs (Type0 fonts) represented
 * by a text string operand.
 *
 * @param font - Active resolved font descriptor.
 * @param bytes - Decoded text string operand bytes.
 * @returns Character codes/CIDs, or `undefined` when the mapping cannot be decoded.
 * @throws This function does not throw.
 */
export const extractFontCodes = (
  font: ResolvedFont,
  bytes: Buffer,
): readonly number[] | undefined => {
  if (font.subtype === 'Type3') return undefined;
  if (font.encodingKind === 'type0-identity') {
    if (bytes.length % CID_BYTE_STRIDE !== 0) return undefined;
    const cids: number[] = [];
    for (let i = 0; i + 1 < bytes.length; i += CID_BYTE_STRIDE) {
      cids.push(((bytes[i] ?? 0) << BYTE_SHIFT_BITS) | (bytes[i + 1] ?? 0));
    }
    return cids;
  }
  if (font.encodingKind === 'type0-cmap') {
    if (font.cmap === undefined) return undefined;
    return decodeCmapBytes(font.cmap, bytes).cids;
  }
  if (font.encodingKind === 'simple' || font.encodingKind === 'unsupported') {
    return Array.from(bytes);
  }
  return undefined;
};

/**
 * Checks text operands for `.notdef` glyph references (R-NOTDEF) and
 * unsupported mappings (R-FONT-MAPPING).
 *
 * @param font - Selected font descriptor.
 * @param bytes - Decoded text string operand bytes.
 * @param location - Diagnostic location.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const checkTextGlyphBytes = (
  font: ResolvedFont,
  bytes: Buffer,
  location: string,
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  if (font.subtype === 'Type3') {
    if (font.charProcNames === undefined) {
      violations.push(
        violation('R-NOTDEF', `Type3 font "${font.baseFontName ?? font.key}" is missing /CharProcs dictionary`, location),
      );
      return violations;
    }
    for (const code of bytes) {
      const glyphName = font.differences?.get(code);
      if (glyphName !== undefined) {
        if (glyphName === '.notdef') {
          violations.push(
            violation('R-NOTDEF', `Type3 text code ${code} maps to .notdef glyph in font "${font.baseFontName ?? font.key}"`, location),
          );
        } else if (!font.charProcNames.has(glyphName)) {
          violations.push(
            violation('R-NOTDEF', `Type3 glyph "/${glyphName}" (code ${code}) is missing from /CharProcs in font "${font.baseFontName ?? font.key}"`, location),
          );
        }
        continue;
      }
      if (font.simpleEncoding !== undefined) {
        if (font.simpleEncoding === 'unsupported') {
          violations.push(
            violation('R-FONT-MAPPING', `Type3 font "${font.baseFontName ?? font.key}" uses an unsupported BaseEncoding`, location),
          );
        } else if (!isDefinedSimpleEncodingCode(font.simpleEncoding, code)) {
          violations.push(
            violation('R-NOTDEF', `Type3 text code ${code} maps to .notdef in ${font.simpleEncoding} for font "${font.baseFontName ?? font.key}"`, location),
          );
        } else {
          const resolvedName = resolveSimpleEncodingGlyphName(font.simpleEncoding, code);
          if (resolvedName !== undefined && !font.charProcNames.has(resolvedName)) {
            violations.push(
              violation('R-NOTDEF', `Type3 glyph "/${resolvedName}" (code ${code}) is missing from /CharProcs in font "${font.baseFontName ?? font.key}"`, location),
            );
          } else if (resolvedName === undefined) {
            if (font.charProcNames.size === 0) {
              violations.push(
                violation('R-NOTDEF', `Type3 text code ${code} cannot be resolved because /CharProcs is empty in font "${font.baseFontName ?? font.key}"`, location),
              );
            } else {
              violations.push(
                violation(
                  'R-FONT-MAPPING',
                  `Type3 glyph mapping for code ${code} in ${font.simpleEncoding} cannot be verified for font "${font.baseFontName ?? font.key}"`,
                  location,
                ),
              );
            }
          }
        }
        continue;
      }
      violations.push(
        violation('R-NOTDEF', `Type3 text code ${code} maps to .notdef or unmapped glyph in font "${font.baseFontName ?? font.key}"`, location),
      );
    }
    return violations;
  }
  if (font.encodingKind === 'type0-unsupported' || font.encodingKind === 'unsupported') {
    if (font.type0UnsupportedReported !== true) {
      violations.push(
        violation('R-FONT-MAPPING', `Font "${font.baseFontName ?? font.key}" uses an unsupported character mapping`, location),
      );
    }
    return violations;
  }
  if (font.encodingKind === 'type0-identity') {
    if (bytes.length % CID_BYTE_STRIDE !== 0) {
      violations.push(
        violation('R-FONT-MAPPING', `Type0 Identity text string has odd byte length (${bytes.length})`, location),
      );
      return violations;
    }
    const cids: number[] = [];
    for (let i = 0; i + 1 < bytes.length; i += CID_BYTE_STRIDE) {
      cids.push(((bytes[i] ?? 0) << BYTE_SHIFT_BITS) | (bytes[i + 1] ?? 0));
    }
    validateType0Cids(font, cids, location, violations);
    return violations;
  }
  if (font.encodingKind === 'type0-cmap') {
    if (font.cmap === undefined) {
      violations.push(
        violation('R-FONT-MAPPING', `Type0 font "${font.baseFontName ?? font.key}" uses CMap encoding without parsed CMap data`, location),
      );
      return violations;
    }
    const decoded = decodeCmapBytes(font.cmap, bytes);
    for (const invalid of decoded.invalidCodes) {
      violations.push(
        violation(
          'R-FONT-MAPPING',
          `Type0 font "${font.baseFontName ?? font.key}" text contains invalid CMap byte sequence ${invalid.bytes.toString('hex').toUpperCase()} at offset ${invalid.offset}`,
          location,
        ),
      );
    }
    validateType0Cids(font, decoded.cids, location, violations);
    return violations;
  }
  const encoding = font.simpleEncoding ?? 'StandardEncoding';
  if (encoding === 'unsupported') {
    violations.push(
      violation('R-FONT-MAPPING', `Simple font "${font.baseFontName ?? font.key}" has an unsupported Encoding`, location),
    );
    return violations;
  }
  if (font.embeddedGlyphParseFailed === true) {
    violations.push(
      violation(
        'R-FONT-PROGRAM',
        `Embedded simple font program could not be parsed for font "${font.baseFontName ?? font.key}"`,
        location,
      ),
    );
  }
  const resolveEmbeddedGlyph = (glyphName: string): boolean | undefined => {
    if (font.embeddedGlyphNames !== undefined) return font.embeddedGlyphNames.has(glyphName);
    if (font.hasEmbeddedGlyph !== undefined) return font.hasEmbeddedGlyph(glyphName);
    return undefined;
  };
  for (const code of bytes) {
    const difference = font.differences?.get(code);
    if (difference !== undefined) {
      if (difference === '.notdef') {
        violations.push(
          violation('R-NOTDEF', `Text code ${code} maps to /.notdef via Differences in font "${font.baseFontName ?? font.key}"`, location),
        );
      } else if (resolveEmbeddedGlyph(difference) === false) {
        violations.push(
          violation('R-NOTDEF', `Text code ${code} maps to missing glyph "/${difference}" in embedded font "${font.baseFontName ?? font.key}"`, location),
        );
      }
      continue;
    }
    if (encoding === 'built-in') {
      violations.push(
        violation('R-NOTDEF', `Text code ${code} maps to .notdef in built-in encoding for font "${font.baseFontName ?? font.key}"`, location),
      );
      continue;
    }
    if (!isDefinedSimpleEncodingCode(encoding, code)) {
      violations.push(
        violation('R-NOTDEF', `Text code ${code} maps to .notdef in ${encoding} for font "${font.baseFontName ?? font.key}"`, location),
      );
      continue;
    }
    const resolvedName = resolveSimpleEncodingGlyphName(encoding, code);
    if (resolvedName !== undefined && resolveEmbeddedGlyph(resolvedName) === false) {
      violations.push(
        violation(
          'R-NOTDEF',
          `Text code ${code} maps to missing glyph "/${resolvedName}" in ${encoding} for embedded font "${font.baseFontName ?? font.key}"`,
          location,
        ),
      );
    }
  }
  return violations;
};

/**
 * Recursively collects all raw string buffers contained within a content operand.
 *
 * @param operand - Content operand (string or nested array).
 * @param out - Output buffer list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
export const collectOperandStrings = (operand: ContentOperand, out: Buffer[]): void => {
  if (operand.kind === 'string') out.push(operand.bytes);
  else if (operand.kind === 'array') {
    for (const item of operand.items) collectOperandStrings(item, out);
  }
};

/**
 * Extracts raw text string operand buffers for `Tj`, `TJ`, `'`, and `"` operators.
 *
 * @param op - Text-showing content operator.
 * @returns Extracted string buffers and whether a `TJ` operand was not an array.
 * @throws This function does not throw.
 */
export const extractTextOperandStrings = (
  op: Extract<ContentOperation, { kind: 'operator' }>,
): { strings: Buffer[]; invalidTjArray: boolean } => {
  const strings: Buffer[] = [];
  if (op.name === 'TJ') {
    const arr = op.operands[0];
    if (arr?.kind === 'array') {
      for (const item of arr.items) collectOperandStrings(item, strings);
      return { strings, invalidTjArray: false };
    }
    return { strings, invalidTjArray: true };
  }
  if (op.name === '"') {
    const last = op.operands[op.operands.length - 1];
    if (last !== undefined) collectOperandStrings(last, strings);
    return { strings, invalidTjArray: false };
  }
  const first = op.operands[0];
  if (first !== undefined) collectOperandStrings(first, strings);
  return { strings, invalidTjArray: false };
};

/**
 * Resolves the set of Type3 `/CharProcs` glyph names referenced by text byte
 * strings under the font's `/Differences` and `/BaseEncoding`.
 *
 * Returns `undefined` when any byte cannot be mapped deterministically so the
 * caller can safely fall back to checking all `/CharProcs`.
 *
 * @param font - Active Type3 font descriptor.
 * @param strings - Decoded text string operand buffers.
 * @returns Set of referenced glyph names, or undefined when mapping is incomplete.
 * @throws This function does not throw.
 */
export const collectType3GlyphNames = (
  font: ResolvedFont,
  strings: readonly Buffer[],
): ReadonlySet<string> | undefined => {
  const names = new Set<string>();
  for (const bytes of strings) {
    for (const code of bytes) {
      const diff = font.differences?.get(code);
      if (diff !== undefined) {
        if (diff !== '.notdef') names.add(diff);
        continue;
      }
      if (font.simpleEncoding === undefined || font.simpleEncoding === 'unsupported') {
        return undefined;
      }
      const mapped = resolveSimpleEncodingGlyphName(font.simpleEncoding, code);
      if (mapped === undefined) {
        if (!isDefinedSimpleEncodingCode(font.simpleEncoding, code)) continue;
        return undefined;
      }
      names.add(mapped);
    }
  }
  return names;
};

/**
 * Computes raw decoded PDF name byte length using `#XX` expansion when raw token
 * text is available, falling back to UTF-8 byte length otherwise.
 *
 * @param value - Decoded name text.
 * @param raw - Optional raw escaped PDF name text (without leading slash).
 * @returns Expanded byte length.
 * @throws This function does not throw.
 */
export const getPdfNameByteLength = (value: string, raw?: string): number =>
  raw !== undefined ? decodePdfNameBytes(raw).length : Buffer.byteLength(value, 'utf8');

/**
 * Enforces structural byte-length limits on content-stream string and name operands.
 *
 * @param operand - Content operand to inspect.
 * @param location - Diagnostic location.
 * @param violations - Output list to append `R-STRUCT-LIMIT` violations into.
 * @throws This function does not throw.
 */
const checkContentOperandLimits = (
  operand: ContentOperand,
  location: string,
  violations: RuleViolation[],
): void => {
  if (operand.kind === 'string' && operand.bytes.length > MAX_CONTENT_STRING_BYTES) {
    violations.push(
      violation('R-STRUCT-LIMIT', `Content string operand exceeds ${MAX_CONTENT_STRING_BYTES} bytes (${operand.bytes.length})`, location),
    );
  } else if (operand.kind === 'name') {
    const byteLength = getPdfNameByteLength(operand.value, operand.raw);
    if (byteLength > MAX_PDF_NAME_BYTES) {
      violations.push(
        violation('R-STRUCT-LIMIT', `Name exceeds ${MAX_PDF_NAME_BYTES} bytes (${byteLength})`, location),
      );
    }
  } else if (operand.kind === 'array') {
    for (const item of operand.items) checkContentOperandLimits(item, location, violations);
  } else if (operand.kind === 'dict') {
    for (const [key, value] of operand.entries) {
      const keyBytes = getPdfNameByteLength(key, operand.rawKeys?.get(key));
      if (keyBytes > MAX_PDF_NAME_BYTES) {
        violations.push(
          violation('R-STRUCT-LIMIT', `Dictionary key name exceeds ${MAX_PDF_NAME_BYTES} bytes (${keyBytes})`, location),
        );
      }
      checkContentOperandLimits(value, location, violations);
    }
  }
};

/**
 * Returns a shallow clone of a graphics-state snapshot.
 *
 * @param state - Source graphics state.
 * @returns Cloned graphics state object.
 * @throws This function does not throw.
 */
const cloneGState = (state: ContentGState): ContentGState => ({ ...state });

/** Stateful graphics-state tracker shared by both final and artwork content evaluation. */
export type GStateTracker = {
  readonly state: ContentGState;
  readonly qDepth: number;
  push: () => number;
  pop: () => boolean;
  applyExtGState: (name: string, extGStates: Map<string, ResolvedExtGState>) => boolean;
  applyFont: (name: string | undefined, fonts: Map<string, ResolvedFont>) => { found: boolean; name?: string };
  applyTextRenderMode: (mode: number | undefined) => void;
  applyColorSpaceName: (
    name: string,
    isStroke: boolean,
    colorSpaces: Map<string, ResolvedColorSpace>,
  ) => ResolvedColorSpace;
  applyDeviceColorSpace: (deviceName: string, isStroke: boolean) => void;
};

/**
 * Creates a mutable PDF graphics-state stack tracker shared between
 * `evaluateContentOperations` (final mode) and `evaluateArtworkOperations`
 * (artwork mode) so `q`/`Q`/`gs`/`Tf`/`Tr`/`cs`/`CS`/device-colour transitions
 * never diverge.
 *
 * @param initialGState - Inherited caller graphics state.
 * @param baseQDepth - Inherited caller `q`/`Q` nesting depth.
 * @returns {@link GStateTracker} instance.
 * @throws This function does not throw.
 */
export const createGStateTracker = (
  initialGState?: ContentGState,
  baseQDepth = 0,
): GStateTracker => {
  const initial: ContentGState = initialGState !== undefined
    ? cloneGState(initialGState)
    : createInitialContentGState();
  const stack: ContentGState[] = [initial];

  const getCurrent = (): ContentGState => stack[stack.length - 1] ?? initial;
  const setCurrent = (patch: Partial<ContentGState>): void => {
    stack[stack.length - 1] = { ...getCurrent(), ...patch };
  };

  return {
    get state(): ContentGState {
      return getCurrent();
    },
    get qDepth(): number {
      return baseQDepth + (stack.length - 1);
    },
    push: (): number => {
      stack.push(cloneGState(getCurrent()));
      return baseQDepth + (stack.length - 1);
    },
    pop: (): boolean => {
      if (stack.length <= 1) return false;
      stack.pop();
      return true;
    },
    applyExtGState: (name, extGStates): boolean => {
      const gs = extGStates.get(name);
      if (gs === undefined) return false;
      setCurrent({
        ...(gs.overprintStroke !== undefined && { overprintStroke: gs.overprintStroke }),
        ...(gs.overprintFill !== undefined && { overprintFill: gs.overprintFill }),
        ...(gs.overprintMode !== undefined && { opm: gs.overprintMode }),
        ...(gs.font !== undefined && { font: gs.font }),
      });
      return true;
    },
    applyFont: (name, fonts): { found: boolean; name?: string } => {
      const font = name === undefined ? undefined : fonts.get(name);
      setCurrent({ font });
      if (name !== undefined && font === undefined) {
        return { found: false, name };
      }
      return { found: true, ...(name !== undefined && { name }) };
    },
    applyTextRenderMode: (mode): void => {
      if (mode !== undefined) setCurrent({ textRenderMode: mode });
    },
    applyColorSpaceName: (name, isStroke, colorSpaces): ResolvedColorSpace => {
      let resolved: ResolvedColorSpace;
      const deviceName = normalizeDeviceColorSpaceName(name, false);
      if (deviceName === 'DeviceRGB') {
        resolved = { kind: 'device', name: 'DeviceRGB' };
      } else if (deviceName !== undefined) {
        const preservedName = name.startsWith('Default') ? name : deviceName;
        resolved = { kind: 'device', name: preservedName };
      } else if (name === 'Pattern') {
        resolved = { kind: 'pattern' };
      } else {
        resolved = colorSpaces.get(name) ?? { kind: 'unknown', reason: `colour space resource /${name} not found` };
      }
      setCurrent(isStroke ? { strokeCS: resolved } : { fillCS: resolved });
      return resolved;
    },
    applyDeviceColorSpace: (deviceName, isStroke): void => {
      const cs: ResolvedColorSpace = { kind: 'device', name: deviceName };
      setCurrent(isStroke ? { strokeCS: cs } : { fillCS: cs });
    },
  };
};

/**
 * Returns the deterministic component count required by `scn`/`SCN` for a
 * non-Pattern colour space, or `undefined` when unknown.
 *
 * @param cs - Active resolved colour space.
 * @returns Expected operand count, or `undefined`.
 * @throws This function does not throw.
 */
const getExpectedColorSpaceComponents = (cs: ResolvedColorSpace): number | undefined => {
  switch (cs.kind) {
    case 'device':
      if (cs.name === 'DeviceGray' || cs.name === 'DefaultGray') return ICC_CHANNELS_GRAY;
      if (cs.name === 'DeviceCMYK' || cs.name === 'DefaultCMYK') return ICC_CHANNELS_CMYK;
      if (cs.name === 'DeviceRGB' || cs.name === 'DefaultRGB') return ICC_CHANNELS_RGB_OR_LAB;
      return undefined;
    case 'calgray':
    case 'separation':
    case 'indexed':
      return 1;
    case 'calrgb':
    case 'lab':
      return ICC_CHANNELS_RGB_OR_LAB;
    case 'icc':
      return cs.channels;
    case 'devicen':
      return cs.names.length;
    case 'pattern':
    case 'shading':
    case 'unknown':
      return undefined;
  }
};

/**
 * Reports `R-CS-ICC-OPM` when a 4-colour ICCBased colour space is overprinted with OPM 1.
 *
 * @param cs - Active colour space being painted.
 * @param overprint - Active overprint boolean (`/OP` or `/op`).
 * @param opm - Active overprint mode (`/OPM`).
 * @param ctx - Content rule context for location reporting.
 * @param violations - Output violation list.
 * @throws This function does not throw.
 */
const checkOverprintIcc = (
  cs: ResolvedColorSpace,
  overprint: boolean,
  opm: number,
  ctx: ContentRuleContext,
  violations: RuleViolation[],
): void => {
  if (!overprint || opm === 0) return;
  if (isFourColorIcc(cs)) {
    violations.push(
      violation('R-CS-ICC-OPM', '4-colour ICCBased colour overprinted with OPM 1', ctx.location),
    );
  }
};

/**
 * Runs content-stream rules over parsed operations: operator whitelist,
 * colour spaces, overprint OPM, glyph coverage, ExtGState state, limits and
 * inline images.
 *
 * Accepts inherited `initialGState` and `initialQDepth` so nested Form,
 * Pattern, and Type3 streams inherit caller state accurately.
 *
 * @param operations - Parsed content operations.
 * @param ctx - Resource maps, document policy, and optional execution hooks.
 * @returns All violations in stream order.
 * @throws This function does not throw.
 */
export const evaluateContentOperations = (
  operations: readonly ContentOperation[],
  ctx: ContentRuleContext,
  profile: PdfxProfile = 'pdfx4',
  pdfx1aVersion: Pdfx1aVersion = '2001',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const prohibitedOperators = profile === 'pdfx1a' && pdfx1aVersion === '2003'
    ? X1A_2003_PROHIBITED_OPERATORS
    : X1A_PROHIBITED_OPERATORS;
  const initialQDepth = ctx.initialQDepth ?? 0;
  const tracker = createGStateTracker(ctx.initialGState, initialQDepth);
  let textObjectDepth = 0;
  let markedContentDepth = 0;
  let compatDepth = 0;

  const intentFamily = normalizeIntentColorSpaceFamily(ctx.outputIntentColorSpace ?? 'CMYK');
  const fillSpace = (name: string, isStroke: boolean): void => {
    const deviceName = normalizeDeviceColorSpaceName(name, false);
    if (deviceName === 'DeviceRGB') {
      if (intentFamily !== 'RGB' || profile === 'pdfx1a') {
        violations.push(violation(profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-OP-RGB', `${isStroke ? 'CS' : 'cs'} operand ${name} is prohibited`, ctx.location));
      }
      tracker.applyDeviceColorSpace('DeviceRGB', isStroke);
      return;
    }
    if (deviceName === 'DeviceCMYK' && intentFamily !== 'CMYK') {
      violations.push(violation(profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-COLORSPACE', `DeviceCMYK colour space is not allowed for ${intentFamily} OutputIntent`, ctx.location));
      tracker.applyDeviceColorSpace('DeviceCMYK', isStroke);
      return;
    }
    if (name === 'DefaultRGB' || name === 'DefaultGray' || name === 'DefaultCMYK') {
      violations.push(violation(profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-CS-DEVICE', `${name} is not supported in v1`, ctx.location));
    }
    const resolved = tracker.applyColorSpaceName(name, isStroke, ctx.colorSpaces);
    if (resolved.kind === 'unknown') {
      violations.push(violation('R-CS-UNKNOWN', `${isStroke ? 'CS' : 'cs'} operand /${name}: ${resolved.reason}`, ctx.location));
    }
  };

  for (const op of operations) {
    if (op.kind === 'inlineImage') {
      for (const [key, value] of op.dict) {
        const keyBytes = getPdfNameByteLength(key, op.rawKeys?.get(key));
        if (keyBytes > MAX_PDF_NAME_BYTES) {
          violations.push(
            violation('R-STRUCT-LIMIT', `Inline image dictionary key exceeds ${MAX_PDF_NAME_BYTES} bytes (${keyBytes})`, ctx.location),
          );
        }
        checkContentOperandLimits(value, ctx.location, violations);
      }
      violations.push(...evaluateInlineImage(op.dict, ctx, profile, pdfx1aVersion));
      const st = tracker.state;
      const imOperand = op.dict.get('IM') ?? op.dict.get('ImageMask');
      if (imOperand?.kind === 'boolean' && imOperand.value) {
        checkOverprintIcc(st.fillCS, st.overprintFill, st.opm, ctx, violations);
        ctx.onPaintColorSpace?.(st.fillCS);
      } else {
        const csOperand = op.dict.get('CS') ?? op.dict.get('ColorSpace');
        if (csOperand !== undefined) {
          const inlineCs = resolveRuleNodeColorSpace(
            convertContentOperandToRuleNode(csOperand),
            ctx.colorSpaces,
            { allowInlineAliases: true },
          );
          checkOverprintIcc(inlineCs, st.overprintFill, st.opm, ctx, violations);
          ctx.onPaintColorSpace?.(inlineCs);
        }
      }
      continue;
    }

    if (!ALLOWED_CONTENT_OPERATORS.has(op.name)) {
      if (profile === 'pdfx1a' && prohibitedOperators.has(op.name)) {
        violations.push(violation('R-X1A-OPERATOR', `${op.name} operator is prohibited in PDF/X-1a`, ctx.location));
      } else {
        violations.push(violation('R-OPERATOR', `Unknown or prohibited content operator "${op.name}"`, ctx.location));
      }
    }
    for (const operand of op.operands) checkContentOperandLimits(operand, ctx.location, violations);

    switch (op.name) {
      case 'q': {
        const depth = tracker.push();
        if (depth > MAX_Q_NESTING_DEPTH) {
          violations.push(
            violation('R-STRUCT-LIMIT', `q/Q graphics state nesting exceeds ${MAX_Q_NESTING_DEPTH} (depth ${depth})`, ctx.location),
          );
        }
        break;
      }
      case 'Q': {
        if (!tracker.pop()) {
          violations.push(
            violation('R-OPERATOR', 'Unmatched Q operator (graphics state stack underflow)', ctx.location),
          );
        }
        break;
      }
      case 'gs': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          violations.push(violation('R-OPERATOR', 'gs operand must be a name', ctx.location));
        } else if (tracker.applyExtGState(name, ctx.extGStates)) {
          ctx.onInvokeExtGState?.(name, cloneGState(tracker.state), tracker.qDepth);
        } else {
          violations.push(
            violation('R-EXTGSTATE', `gs references unknown ExtGState resource /${name}`, ctx.location),
          );
        }
        break;
      }
      case 'Tf': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        const sizeOp = op.operands[1];
        const nameValid = name !== undefined;
        const sizeValid = sizeOp?.kind === 'number' && Number.isFinite(sizeOp.value);
        if (!nameValid) {
          violations.push(violation('R-OPERATOR', 'Tf first operand must be a font name', ctx.location));
        }
        if (!sizeValid) {
          violations.push(violation('R-OPERATOR', 'Tf second operand must be a finite number', ctx.location));
        }
        if (nameValid) {
          if (sizeValid) {
            const result = tracker.applyFont(name, ctx.fonts);
            if (!result.found && result.name !== undefined) {
              violations.push(
                violation('R-FONT-MAPPING', `Tf references unknown font resource /${result.name}`, ctx.location),
              );
            }
          } else if (!ctx.fonts.has(name)) {
            violations.push(
              violation('R-FONT-MAPPING', `Tf references unknown font resource /${name}`, ctx.location),
            );
          }
        }
        break;
      }
      case 'Tr': {
        const mode = op.operands[0]?.kind === 'number' ? op.operands[0].value : undefined;
        if (mode === undefined || !Number.isInteger(mode) || mode < MIN_TEXT_RENDER_MODE || mode > MAX_TEXT_RENDER_MODE) {
          violations.push(
            violation('R-OPERATOR', 'Tr operand must be an integer between 0 and 7', ctx.location),
          );
        } else {
          tracker.applyTextRenderMode(mode);
        }
        break;
      }
      case 'cs': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          violations.push(violation('R-OPERATOR', 'cs operand must be a name', ctx.location));
        } else {
          fillSpace(name, false);
        }
        break;
      }
      case 'CS': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          violations.push(violation('R-OPERATOR', 'CS operand must be a name', ctx.location));
        } else {
          fillSpace(name, true);
        }
        break;
      }
      case 'BT': {
        if (textObjectDepth > 0) {
          violations.push(violation('R-OPERATOR', 'Nested BT operator inside an active text object', ctx.location));
        }
        textObjectDepth += 1;
        break;
      }
      case 'ET': {
        if (textObjectDepth === 0) {
          violations.push(violation('R-OPERATOR', 'Unmatched ET operator (no active BT text object)', ctx.location));
        } else {
          textObjectDepth -= 1;
        }
        break;
      }
      case 'BMC':
      case 'BDC': {
        markedContentDepth += 1;
        break;
      }
      case 'EMC': {
        if (markedContentDepth === 0) {
          violations.push(violation('R-OPERATOR', 'Unmatched EMC operator (no active BMC/BDC)', ctx.location));
        } else {
          markedContentDepth -= 1;
        }
        break;
      }
      case 'BX': {
        compatDepth += 1;
        break;
      }
      case 'EX': {
        if (compatDepth === 0) {
          violations.push(violation('R-OPERATOR', 'Unmatched EX operator (no active BX)', ctx.location));
        } else {
          compatDepth -= 1;
        }
        break;
      }
      case 'd0':
      case 'd1': {
        if (ctx.inType3CharProc !== true) {
          violations.push(violation('R-OPERATOR', `${op.name} operator is only permitted inside Type3 CharProcs`, ctx.location));
        }
        break;
      }
      case 'sc':
      case 'SC': {
        const activeCs = op.name === 'SC' ? tracker.state.strokeCS : tracker.state.fillCS;
        // Per PDF Reference 1.6 Table 4.24 / ISO 32000-1 Table 74, SC/sc are permitted
        // for Device, CalGray, CalRGB, Lab, ICCBased, and Indexed colour spaces.
        // Only Pattern, Separation, and DeviceN require SCN/scn.
        if (
          activeCs.kind === 'pattern'
          || activeCs.kind === 'separation'
          || activeCs.kind === 'devicen'
        ) {
          violations.push(
            violation(
              'R-OPERATOR',
              `${op.name} operator is not permitted for active ${activeCs.kind} colour space`,
              ctx.location,
            ),
          );
          break;
        }
        const expectedCount = getExpectedColorSpaceComponents(activeCs);
        if (expectedCount !== undefined && op.operands.length !== expectedCount) {
          violations.push(
            violation(
              'R-OPERATOR',
              `${op.name} expects ${expectedCount} operand(s) for active colour space (got ${op.operands.length})`,
              ctx.location,
            ),
          );
        } else if (op.operands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
          violations.push(
            violation('R-OPERATOR', `${op.name} operands must be finite numbers`, ctx.location),
          );
        }
        break;
      }
      case 'scn':
      case 'SCN': {
        const activeCs = op.name === 'SCN' ? tracker.state.strokeCS : tracker.state.fillCS;
        if (activeCs.kind === 'pattern') {
          const last = op.operands[op.operands.length - 1];
          const colorOperands = op.operands.slice(0, -1);
          if (last?.kind !== 'name') {
            violations.push(
              violation('R-OPERATOR', `${op.name} in Pattern colour space requires a pattern name as final operand`, ctx.location),
            );
          } else {
            if (activeCs.base !== undefined) {
              const expectedBase = getExpectedColorSpaceComponents(activeCs.base);
              if (expectedBase !== undefined && colorOperands.length !== expectedBase) {
                violations.push(
                  violation(
                    'R-OPERATOR',
                    `${op.name} in uncolored Pattern expects ${expectedBase} colour operand(s) before pattern name (got ${colorOperands.length})`,
                    ctx.location,
                  ),
                );
              } else if (colorOperands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
                violations.push(
                  violation('R-OPERATOR', `${op.name} colour operands in uncolored Pattern must be finite numbers`, ctx.location),
                );
              }
            } else if (colorOperands.length > 0) {
              violations.push(
                violation(
                  'R-OPERATOR',
                  `${op.name} in colored Pattern must not include extra colour operands (got ${colorOperands.length})`,
                  ctx.location,
                ),
              );
            }
            if (activeCs.base !== undefined) ctx.onPaintColorSpace?.(activeCs.base);
            if (ctx.patterns !== undefined && !ctx.patterns.has(last.value)) {
              violations.push(
                violation('R-OPERATOR', `${op.name} references unknown Pattern resource /${last.value}`, ctx.location),
              );
            } else {
              ctx.onInvokePattern?.(last.value, cloneGState(tracker.state), tracker.qDepth);
            }
          }
        } else {
          const expectedCount = getExpectedColorSpaceComponents(activeCs);
          if (expectedCount !== undefined && op.operands.length !== expectedCount) {
            violations.push(
              violation(
                'R-OPERATOR',
                `${op.name} expects ${expectedCount} operand(s) for active colour space (got ${op.operands.length})`,
                ctx.location,
              ),
            );
          } else if (op.operands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
            violations.push(
              violation('R-OPERATOR', `${op.name} operands must be finite numbers`, ctx.location),
            );
          }
        }
        break;
      }
      case 'rg':
      case 'RG': {
        if (op.operands.length !== ICC_CHANNELS_RGB_OR_LAB) {
          violations.push(
            violation(
              'R-OPERATOR',
              `${op.name} expects ${ICC_CHANNELS_RGB_OR_LAB} operand(s) (got ${op.operands.length})`,
              ctx.location,
            ),
          );
        } else if (op.operands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
          violations.push(
            violation('R-OPERATOR', `${op.name} operands must be finite numbers`, ctx.location),
          );
        }
        if (profile === 'pdfx1a' && prohibitedOperators.has(op.name)) {
          violations.push(violation('R-X1A-OPERATOR', `${op.name} operator is prohibited in PDF/X-1a`, ctx.location));
        } else if (intentFamily !== 'RGB') {
          violations.push(violation('R-OP-RGB', `${op.name} operator is prohibited`, ctx.location));
        }
        tracker.applyDeviceColorSpace('DeviceRGB', op.name === 'RG');
        break;
      }
      case 'g':
      case 'G': {
        if (op.operands.length !== ICC_CHANNELS_GRAY) {
          violations.push(
            violation(
              'R-OPERATOR',
              `${op.name} expects ${ICC_CHANNELS_GRAY} operand(s) (got ${op.operands.length})`,
              ctx.location,
            ),
          );
        } else if (op.operands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
          violations.push(
            violation('R-OPERATOR', `${op.name} operands must be finite numbers`, ctx.location),
          );
        }
        tracker.applyDeviceColorSpace('DeviceGray', op.name === 'G');
        break;
      }
      case 'k':
      case 'K': {
        if (op.operands.length !== ICC_CHANNELS_CMYK) {
          violations.push(
            violation(
              'R-OPERATOR',
              `${op.name} expects ${ICC_CHANNELS_CMYK} operand(s) (got ${op.operands.length})`,
              ctx.location,
            ),
          );
        } else if (op.operands.some((operand) => operand.kind !== 'number' || !Number.isFinite(operand.value))) {
          violations.push(
            violation('R-OPERATOR', `${op.name} operands must be finite numbers`, ctx.location),
          );
        }
        if (intentFamily !== 'CMYK') {
          violations.push(violation('R-COLORSPACE', `DeviceCMYK operator ${op.name} is not allowed for ${intentFamily} OutputIntent`, ctx.location));
        }
        tracker.applyDeviceColorSpace('DeviceCMYK', op.name === 'K');
        break;
      }
      case 'ri': {
        if (profile === 'pdfx1a' && prohibitedOperators.has(op.name)) {
          violations.push(violation('R-X1A-OPERATOR', 'ri operator is prohibited in PDF/X-1a', ctx.location));
          break;
        }
        const intent = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (intent === undefined || !STANDARD_RENDERING_INTENTS.has(intent)) {
          violations.push(violation('R-RI', 'ri operand must be a standard rendering intent', ctx.location));
        }
        break;
      }
      case 'f':
      case 'F':
      case 'f*':
      case 'B':
      case 'B*':
      case 'b':
      case 'b*': {
        const st = tracker.state;
        checkOverprintIcc(st.fillCS, st.overprintFill, st.opm, ctx, violations);
        ctx.onPaintColorSpace?.(st.fillCS);
        if (op.name === 'B' || op.name === 'B*' || op.name === 'b' || op.name === 'b*') {
          checkOverprintIcc(st.strokeCS, st.overprintStroke, st.opm, ctx, violations);
          ctx.onPaintColorSpace?.(st.strokeCS);
        }
        break;
      }
      case 'S':
      case 's': {
        const st = tracker.state;
        checkOverprintIcc(st.strokeCS, st.overprintStroke, st.opm, ctx, violations);
        ctx.onPaintColorSpace?.(st.strokeCS);
        break;
      }
      case 'Tj':
      case "'":
      case '"':
      case 'TJ': {
        if (textObjectDepth === 0) {
          violations.push(
            violation('R-OPERATOR', `${op.name} operator is only permitted inside a BT/ET text object`, ctx.location),
          );
        }
        const { strings, invalidTjArray } = extractTextOperandStrings(op);
        if (invalidTjArray) {
          violations.push(
            violation('R-OPERATOR', 'TJ operand must be an array', ctx.location),
          );
        }
        const st = tracker.state;
        if (st.font === undefined) {
          violations.push(
            violation('R-FONT-MAPPING', `${op.name} executed with no active font`, ctx.location),
          );
        } else {
          for (const bytes of strings) {
            violations.push(...checkTextGlyphBytes(st.font, bytes, ctx.location));
            if (st.textRenderMode !== 3) ctx.onUsedGlyphs?.(st.font, bytes);
          }
          if (st.font.subtype === 'Type3') {
            ctx.onInvokeFont?.(st.font, cloneGState(st), tracker.qDepth, collectType3GlyphNames(st.font, strings));
          }
        }
        const mode = st.textRenderMode;
        if (TR_FILL_MODES.has(mode)) {
          checkOverprintIcc(st.fillCS, st.overprintFill, st.opm, ctx, violations);
          ctx.onPaintColorSpace?.(st.fillCS);
        }
        if (TR_STROKE_MODES.has(mode)) {
          checkOverprintIcc(st.strokeCS, st.overprintStroke, st.opm, ctx, violations);
          ctx.onPaintColorSpace?.(st.strokeCS);
        }
        break;
      }
      case 'Do': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          violations.push(violation('R-OPERATOR', 'Do operand must be a name', ctx.location));
          break;
        }
        const xobj = ctx.xObjects.get(name);
        if (xobj === undefined) {
          violations.push(
            violation('R-XOBJECT', `Do references unknown XObject resource /${name}`, ctx.location),
          );
          break;
        }
        const st = tracker.state;
        if (xobj.kind === 'image') {
          if (xobj.usesTransparency === true) ctx.onTransparency?.();
          if (xobj.imageMask === true) {
            // ImageMask paints with the current non-stroking colour space (PDF 1.6 §4.8.5).
            checkOverprintIcc(st.fillCS, st.overprintFill, st.opm, ctx, violations);
            ctx.onPaintColorSpace?.(st.fillCS);
          } else if (xobj.colorSpace !== undefined) {
            checkOverprintIcc(xobj.colorSpace, st.overprintFill, st.opm, ctx, violations);
            ctx.onPaintColorSpace?.(xobj.colorSpace);
          }
        } else if (xobj.kind === 'form') {
          ctx.onInvokeXObject?.(name, cloneGState(st), tracker.qDepth);
        }
        break;
      }
      case 'sh': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          violations.push(violation('R-OPERATOR', 'sh operand must be a name', ctx.location));
          break;
        }
        const shadingCs = ctx.shadings.get(name);
        if (shadingCs === undefined) {
          violations.push(
            violation('R-CS-UNKNOWN', `sh references unknown Shading resource /${name}`, ctx.location),
          );
          break;
        }
        const st = tracker.state;
        checkOverprintIcc(shadingCs, st.overprintFill, st.opm, ctx, violations);
        ctx.onPaintColorSpace?.(shadingCs);
        break;
      }
      default:
        break;
    }
  }
  if (tracker.qDepth > initialQDepth) {
    violations.push(
      violation('R-OPERATOR', `Unbalanced q/Q graphics state stack (${tracker.qDepth - initialQDepth} unclosed q)`, ctx.location),
    );
  }
  if (textObjectDepth > 0) {
    violations.push(
      violation('R-OPERATOR', 'Unclosed BT text object at end of content stream', ctx.location),
    );
  }
  if (markedContentDepth > 0) {
    violations.push(
      violation('R-OPERATOR', `Unclosed BMC/BDC marked-content sequence (${markedContentDepth})`, ctx.location),
    );
  }
  if (compatDepth > 0) {
    violations.push(
      violation('R-OPERATOR', `Unclosed BX compatibility section (${compatDepth})`, ctx.location),
    );
  }
  return violations;
};

/**
 * Converts a parsed {@link ContentOperand} into the shared {@link RuleNode} representation.
 *
 * @param op - Content stream operand.
 * @returns Equivalent {@link RuleNode}.
 * @throws This function does not throw.
 */
export const convertContentOperandToRuleNode = (op: ContentOperand): RuleNode => {
  switch (op.kind) {
    case 'name': return { kind: 'name', value: op.value, ...(op.raw !== undefined && { raw: op.raw }) };
    case 'number': return { kind: 'number', value: op.value };
    case 'boolean': return { kind: 'boolean', value: op.value };
    case 'null': return { kind: 'null' };
    case 'string': return { kind: 'string', bytes: op.bytes };
    case 'array': return { kind: 'array', items: op.items.map(convertContentOperandToRuleNode) };
    case 'dict': {
      const entries = new Map<string, RuleNode>();
      for (const [k, v] of op.entries) entries.set(k, convertContentOperandToRuleNode(v));
      return {
        kind: 'dict',
        entries,
        ...(op.rawKeys !== undefined && op.rawKeys.size > 0 && { rawKeys: op.rawKeys }),
      };
    }
  }
};

/**
 * Checks whether a CIE-based inline colour space array (`CalGray`, `CalRGB`,
 * `Lab`) carries a parameter dictionary with a 3-number `/WhitePoint` array
 * (PDF 1.6 Tables 4.13–4.15).
 *
 * @param items - Colour space array operands.
 * @returns Error message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
const validateCieInlineParams = (items: readonly ContentOperand[]): string | undefined =>
  validateCieColorSpaceParams(items.map(convertContentOperandToRuleNode), 'inline ');

/**
 * Checks whether an inline `Separation`/`DeviceN` alternate colour space is a
 * prohibited special colour space (`Pattern`, `Indexed`, `I`, `Separation`,
 * `DeviceN`) per PDF 1.6 §4.5.5.
 *
 * @param alt - Alternate colour-space operand.
 * @returns Name of prohibited special space, or `undefined` when allowed.
 * @throws This function does not throw.
 */
const getProhibitedSpotAlternate = (alt: ContentOperand): string | undefined => {
  if (alt.kind === 'name' && (alt.value === 'Pattern' || alt.value === 'Indexed' || alt.value === 'Separation' || alt.value === 'DeviceN')) {
    return alt.value;
  }
  if (alt.kind === 'array') {
    const first = getOperandName(alt.items[0]);
    if (first === 'Pattern' || first === 'Indexed' || first === 'I' || first === 'Separation' || first === 'DeviceN') {
      return first;
    }
  }
  return undefined;
};

/**
 * Inspects an inline image colour-space operand for RGB usage or undetermined
 * colour spaces (artwork mode AD-7). Shared with `pdf-resource-walker.ts`.
 *
 * Bounds recursion by {@link MAX_CS_DEPTH}, rejects prohibited nested
 * `Indexed`/`Pattern` bases and special `Separation`/`DeviceN` alternates,
 * validates required CIE/Indexed parameters, and inspects `DeviceN /Attributes
 * /Colorants` and `/Process /ColorSpace`.
 *
 * @param operand - Inline image `/CS` or `/ColorSpace` operand.
 * @param colorSpaces - Resolved page/form colour-space resource map.
 * @param allowInlineAliases - Whether top-level inline abbreviations (`RGB`/`G`/`CMYK`/`I`) are permitted.
 * @param depth - Current recursion depth.
 * @returns RGB finding or undetermined reason (null when safe).
 * @throws This function does not throw.
 */
export const inspectInlineColorSpaceForRgb = (
  operand: ContentOperand | undefined,
  colorSpaces: Map<string, ResolvedColorSpace>,
  allowInlineAliases = true,
  depth = 0,
): ColorSpaceRgbFinding => {
  if (operand === undefined) return { rgb: null, undetermined: null };
  if (depth > MAX_CS_DEPTH) {
    return { rgb: null, undetermined: 'inline colour space nesting too deep' };
  }
  if (operand.kind === 'name') {
    const name = operand.value;
    if (name === 'Pattern') {
      return { rgb: null, undetermined: 'inline image must not use Pattern colour space' };
    }
    const deviceName = normalizeDeviceColorSpaceName(name, allowInlineAliases);
    if (deviceName === 'DeviceRGB') {
      return { rgb: 'DeviceRGB', undetermined: null };
    }
    if (deviceName === 'DeviceGray' || deviceName === 'DeviceCMYK') {
      return { rgb: null, undetermined: null };
    }
    const cs = colorSpaces.get(name);
    if (cs !== undefined) return inspectColorSpaceForRgb(cs);
    return { rgb: null, undetermined: `unresolved inline colour space /${name}` };
  }
  if (operand.kind === 'array') {
    const first = getOperandName(operand.items[0]);
    if (first === 'CalRGB') return { rgb: 'CalRGB', undetermined: null };
    if (first === 'Indexed' || (allowInlineAliases && first === 'I')) {
      const base = operand.items[1];
      if (base === undefined) {
        return { rgb: null, undetermined: `inline ${first} colour space is missing base colour space` };
      }
      const prohibitedBase = getProhibitedIndexedBaseNode(base);
      if (prohibitedBase !== undefined) {
        return { rgb: null, undetermined: `inline ${first} base colour space must not be ${prohibitedBase}` };
      }
      const baseFinding = inspectInlineColorSpaceForRgb(base, colorSpaces, allowInlineAliases, depth + 1);
      if (baseFinding.rgb !== null || baseFinding.undetermined !== null) return baseFinding;
      const indexedError = validateIndexedColorSpace(operand.items, { allowStreamLookup: false, prefix: 'inline ' });
      if (indexedError !== undefined) {
        return { rgb: null, undetermined: indexedError };
      }
      return { rgb: null, undetermined: null };
    }
    if (first === 'Pattern') {
      return { rgb: null, undetermined: 'inline image must not use Pattern colour space' };
    }
    if (first === 'Separation') {
      if (operand.items.length !== SEPARATION_CS_ARRAY_LEN) {
        return { rgb: null, undetermined: `inline Separation colour space array must have exactly ${SEPARATION_CS_ARRAY_LEN} elements (got ${operand.items.length})` };
      }
      const alt = operand.items[2];
      if (alt === undefined) {
        return { rgb: null, undetermined: 'inline Separation colour space is missing alternateSpace' };
      }
      const prohibitedAlt = getProhibitedSpotAlternate(alt);
      if (prohibitedAlt !== undefined) {
        return { rgb: null, undetermined: `inline Separation alternateSpace must not be a special colour space (${prohibitedAlt})` };
      }
      const altFinding = inspectInlineColorSpaceForRgb(alt, colorSpaces, false, depth + 1);
      if (altFinding.rgb !== null) return altFinding;
      if (altFinding.undetermined !== null) return altFinding;
      if (operand.items[3] === undefined) {
        return { rgb: null, undetermined: 'inline Separation colour space is missing tintTransform' };
      }
      return { rgb: null, undetermined: null };
    }
    if (first === 'DeviceN') {
      if (operand.items.length !== DEVICEN_MIN_ARRAY_LEN && operand.items.length !== DEVICEN_MAX_ARRAY_LEN) {
        return { rgb: null, undetermined: `inline DeviceN colour space array must have ${DEVICEN_MIN_ARRAY_LEN} or ${DEVICEN_MAX_ARRAY_LEN} elements (got ${operand.items.length})` };
      }
      const alt = operand.items[2];
      if (alt === undefined) {
        return { rgb: null, undetermined: 'inline DeviceN colour space is missing alternateSpace' };
      }
      const prohibitedAlt = getProhibitedSpotAlternate(alt);
      let firstUndetermined: string | null = prohibitedAlt !== undefined
        ? `inline DeviceN alternateSpace must not be a special colour space (${prohibitedAlt})`
        : null;
      if (prohibitedAlt === undefined) {
        const altFinding = inspectInlineColorSpaceForRgb(alt, colorSpaces, false, depth + 1);
        if (altFinding.rgb !== null) return altFinding;
        firstUndetermined = altFinding.undetermined;
      }
      if (firstUndetermined === null && operand.items[3] === undefined) {
        firstUndetermined = 'inline DeviceN colour space is missing tintTransform';
      }
      const attrs = operand.items[4];
      if (attrs !== undefined) {
        if (attrs.kind !== 'dict') {
          if (firstUndetermined === null) {
            firstUndetermined = 'inline DeviceN /Attributes must be a dictionary';
          }
        } else {
          const colorants = attrs.entries.get('Colorants');
          if (colorants !== undefined) {
            if (colorants.kind !== 'dict') {
              if (firstUndetermined === null) {
                firstUndetermined = 'inline DeviceN /Attributes /Colorants must be a dictionary';
              }
            } else {
              for (const entry of colorants.entries.values()) {
                if (entry.kind !== 'array' || getOperandName(entry.items[0]) !== 'Separation') {
                  if (firstUndetermined === null) {
                    firstUndetermined = 'inline DeviceN /Attributes /Colorants entry must be a Separation array';
                  }
                  continue;
                }
                const cFinding = inspectInlineColorSpaceForRgb(entry, colorSpaces, false, depth + 1);
                if (cFinding.rgb !== null) return cFinding;
                if (firstUndetermined === null && cFinding.undetermined !== null) {
                  firstUndetermined = cFinding.undetermined;
                }
              }
            }
          }
          const process = attrs.entries.get('Process');
          if (process !== undefined) {
            if (process.kind !== 'dict') {
              if (firstUndetermined === null) {
                firstUndetermined = 'inline DeviceN /Attributes /Process must be a dictionary';
              }
            } else {
              const procCs = process.entries.get('ColorSpace');
              if (procCs !== undefined) {
                const pFinding = inspectInlineColorSpaceForRgb(procCs, colorSpaces, false, depth + 1);
                if (pFinding.rgb !== null) return pFinding;
                if (firstUndetermined === null && pFinding.undetermined !== null) {
                  firstUndetermined = pFinding.undetermined;
                }
              }
            }
          }
        }
      }
      return { rgb: null, undetermined: firstUndetermined };
    }
    if (first === 'CalGray' || first === 'Lab') {
      const paramError = validateCieInlineParams(operand.items);
      return paramError !== undefined ? { rgb: null, undetermined: paramError } : { rgb: null, undetermined: null };
    }
    return { rgb: null, undetermined: `unsupported inline colour space ${first ?? 'unknown'}` };
  }
  return { rgb: null, undetermined: `unsupported inline colour space operand kind ${operand.kind}` };
};

type AlternateCanonicalizer = (node: RuleNode, location: string) => RuleNode;

/**
 * Applies the inline alternate canonicalizer to a DeviceN `/Attributes`
 * dictionary's `/Colorants` Separation alternates without mutating the input.
 *
 * @param attributes - DeviceN `/Attributes` rule node.
 * @param location - Diagnostic location prefix for the DeviceN node.
 * @param canonicalizeAlternate - Alternate canonicalizer hook.
 * @returns Canonicalized attributes node, or the original node when not a dict.
 * @throws This function does not throw.
 */
const canonicalizeDeviceNAttributes = (
  attributes: RuleNode | undefined,
  location: string,
  canonicalizeAlternate: AlternateCanonicalizer,
): RuleNode | undefined => {
  if (attributes?.kind !== 'dict') return attributes;
  const colorantsNode = attributes.entries.get('Colorants');
  if (colorantsNode?.kind !== 'dict') return attributes;
  const nextColorants = new Map<string, RuleNode>();
  for (const [colorantKey, colorantVal] of colorantsNode.entries) {
    if (
      colorantVal.kind === 'array'
      && colorantVal.items[0]?.kind === 'name'
      && colorantVal.items[0].value === 'Separation'
      && colorantVal.items[2] !== undefined
    ) {
      const items = [...colorantVal.items];
      items[2] = canonicalizeAlternate(
        colorantVal.items[2],
        `${location}/DeviceN/Attributes/Colorants/${colorantKey}/alternate`,
      );
      nextColorants.set(colorantKey, { kind: 'array', items });
    } else {
      nextColorants.set(colorantKey, colorantVal);
    }
  }
  const nextAttrEntries = new Map(attributes.entries);
  nextAttrEntries.set('Colorants', {
    kind: 'dict',
    entries: nextColorants,
    ...(colorantsNode.rawKeys !== undefined && colorantsNode.rawKeys.size > 0 && { rawKeys: colorantsNode.rawKeys }),
  });
  return {
    kind: 'dict',
    entries: nextAttrEntries,
    ...(attributes.rawKeys !== undefined && attributes.rawKeys.size > 0 && { rawKeys: attributes.rawKeys }),
  };
};

/**
 * Canonicalizes inline Separation/DeviceN alternate nodes (including nested
 * DeviceN `/Attributes /Colorants` Separation alternates).
 *
 * @param node - Rule node to inspect.
 * @param location - Diagnostic location prefix.
 * @param canonicalizeAlternate - Alternate canonicalizer hook.
 * @returns Canonicalized node or the original node.
 * @throws This function does not throw.
 */
const canonicalizeSpotRuleNode = (
  node: RuleNode,
  location: string,
  canonicalizeAlternate?: AlternateCanonicalizer,
): RuleNode => {
  if (canonicalizeAlternate === undefined || node.kind !== 'array') return node;
  const first = getRuleName(node.items[0]);
  if (first === 'Separation' && node.items[2] !== undefined) {
    const items = [...node.items];
    items[2] = canonicalizeAlternate(node.items[2], `${location}/Separation/alternate`);
    return { kind: 'array', items };
  }
  if (first === 'DeviceN' && node.items[2] !== undefined) {
    const items = [...node.items];
    items[2] = canonicalizeAlternate(node.items[2], `${location}/DeviceN/alternate`);
    if (items[4] !== undefined) {
      const canonicalAttributes = canonicalizeDeviceNAttributes(items[4], location, canonicalizeAlternate);
      if (canonicalAttributes !== undefined) items[4] = canonicalAttributes;
    }
    return { kind: 'array', items };
  }
  return node;
};

/**
 * Evaluates an inline image `/CS` or `/ColorSpace` operand against final
 * PDF/X-4 colour-space and spot-colour rules.
 *
 * @param operand - Inline image colour-space operand.
 * @param ctx - Resources and document policy.
 * @param violations - Output violation list.
 * @param allowInlineAliases - Whether top-level inline abbreviations (`RGB`/`G`/`CMYK`/`I`) are permitted.
 * @param depth - Current recursion depth.
 * @param profile - Target PDF/X profile (defaults to `ctx.profile ?? 'pdfx4'`).
 * @throws This function does not throw.
 */
export const evaluateInlineColorSpaceOperand = (
  operand: ContentOperand | undefined,
  ctx: {
    location: string;
    colorSpaces: Map<string, ResolvedColorSpace>;
    outputIntentProfileId?: string;
    outputIntentColorSpace?: string;
    outputIntentConformance?: string;
    spotColorPolicy?: SpotColorPolicy;
    spotRegistry?: SpotColorRegistryState;
    canonicalizeAlternate?: (node: RuleNode, location: string) => RuleNode;
    profile?: PdfxProfile;
    pdfx1aVersion?: Pdfx1aVersion;
  },
  violations: RuleViolation[],
  allowInlineAliases = true,
  depth = 0,
  profile: PdfxProfile = ctx.profile ?? 'pdfx4',
): void => {
  if (operand === undefined) return;
  const intentFamily = normalizeIntentColorSpaceFamily(ctx.outputIntentColorSpace ?? 'CMYK');
  if (depth > MAX_CS_DEPTH) {
    violations.push(violation('R-CS-UNKNOWN', 'Inline image colour space nesting too deep', ctx.location));
    return;
  }
  if (operand.kind === 'name') {
    if (operand.value === 'Pattern') {
      // PDF 1.6 §4.8.6 prohibits Pattern colour spaces in inline images.
      violations.push(violation('R-INLINE-IMAGE', 'Inline image must not use Pattern colour space', ctx.location));
      return;
    }
    const deviceName = normalizeDeviceColorSpaceName(operand.value, allowInlineAliases);
    if (deviceName === 'DeviceRGB' || operand.value === 'RGB') {
      if (intentFamily === 'RGB' && profile !== 'pdfx1a') return;
      violations.push(
        violation(
          profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-INLINE-IMAGE',
          `Inline image uses RGB colour space /${operand.value}`,
          ctx.location,
        ),
      );
      if (profile !== 'pdfx1a' && (intentFamily === 'Gray' || ctx.outputIntentConformance !== undefined)) {
        violations.push(violation('R-COLORSPACE', `Inline image DeviceRGB is not allowed for ${intentFamily} OutputIntent`, ctx.location));
      }
      return;
    }
    if (operand.value === 'DefaultRGB' || operand.value === 'DefaultGray' || operand.value === 'DefaultCMYK') {
      violations.push(
        violation(
          profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-CS-DEVICE',
          profile === 'pdfx1a'
            ? `${operand.value} is not allowed in PDF/X-1a`
            : `${operand.value} is not supported in v1`,
          ctx.location,
        ),
      );
      return;
    }
    if (deviceName === 'DeviceGray') {
      return;
    }
    if (deviceName === 'DeviceCMYK') {
      if (intentFamily !== 'CMYK') {
        violations.push(
          violation(
            profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-COLORSPACE',
            `Inline image DeviceCMYK is not allowed for ${intentFamily} OutputIntent`,
            ctx.location,
          ),
        );
      }
      return;
    }
    const resolved = ctx.colorSpaces.get(operand.value);
    if (resolved !== undefined) {
      const finalCtx: FinalColorSpaceContext = {
        location: ctx.location,
        colorSpaces: ctx.colorSpaces,
        ...(ctx.outputIntentProfileId !== undefined && { outputIntentProfileId: ctx.outputIntentProfileId }),
        ...(ctx.outputIntentColorSpace !== undefined && { outputIntentColorSpace: ctx.outputIntentColorSpace }),
        ...(ctx.outputIntentConformance !== undefined && { outputIntentConformance: ctx.outputIntentConformance }),
        ...(ctx.spotColorPolicy !== undefined && { spotColorPolicy: ctx.spotColorPolicy }),
        ...(ctx.spotRegistry !== undefined && { spotRegistry: ctx.spotRegistry }),
        profile,
        ...(ctx.pdfx1aVersion !== undefined && { pdfx1aVersion: ctx.pdfx1aVersion }),
      };
      violations.push(...evaluateFinalColorSpace(resolved, finalCtx));
      if (profile === 'pdfx1a') {
        violations.push(...evaluateX1aColorSpaceRules(resolved, ctx.location));
      }
    } else {
      violations.push(
        violation('R-CS-UNKNOWN', `Inline image uses unknown colour space /${operand.value}`, ctx.location),
      );
    }
    return;
  }
  if (operand.kind === 'array') {
    const first = getOperandName(operand.items[0]);
    if (first === 'ICCBased') {
      if (profile === 'pdfx1a') {
        violations.push(violation('R-X1A-CS-ALLOW', 'Inline image ICCBased colour space is not allowed in PDF/X-1a', ctx.location));
      } else {
        violations.push(violation('R-CS-UNKNOWN', 'Inline image uses unsupported colour space ICCBased', ctx.location));
      }
      return;
    }
    if (first === 'CalRGB') {
      if (profile === 'pdfx1a') {
        violations.push(violation('R-X1A-CS-ALLOW', 'Inline image CalRGB colour space is not allowed in PDF/X-1a', ctx.location));
        return;
      }
      // ISO 15930-7 §6.4.3.2 permits standalone CalRGB in final PDF/X-4 when valid.
      const paramError = validateCieInlineParams(operand.items);
      if (paramError !== undefined) {
        violations.push(violation('R-CS-UNKNOWN', paramError, ctx.location));
      }
      return;
    }
    if (first === 'Indexed' || (allowInlineAliases && first === 'I')) {
      const base = operand.items[1];
      if (base === undefined) {
        violations.push(violation('R-CS-UNKNOWN', `Inline image ${first} colour space is missing base colour space`, ctx.location));
        return;
      }
      const prohibitedBase = getProhibitedIndexedBaseNode(base);
      if (prohibitedBase !== undefined) {
        violations.push(violation('R-CS-UNKNOWN', `Inline image ${first} base colour space must not be ${prohibitedBase}`, ctx.location));
      } else if (profile === 'pdfx1a') {
        const rawBaseNode = convertContentOperandToRuleNode(base);
        const baseNode = canonicalizeSpotRuleNode(
          rawBaseNode,
          `${ctx.location}/Indexed/base`,
          ctx.canonicalizeAlternate,
        );
        const resolvedBase = resolveRuleNodeColorSpace(baseNode, ctx.colorSpaces, { allowInlineAliases });
        const indexedCs: ResolvedColorSpace = { kind: 'indexed', base: resolvedBase };
        const finalCtx: FinalColorSpaceContext = {
          location: ctx.location,
          colorSpaces: ctx.colorSpaces,
          ...(ctx.outputIntentProfileId !== undefined && { outputIntentProfileId: ctx.outputIntentProfileId }),
          ...(ctx.outputIntentColorSpace !== undefined && { outputIntentColorSpace: ctx.outputIntentColorSpace }),
          ...(ctx.outputIntentConformance !== undefined && { outputIntentConformance: ctx.outputIntentConformance }),
          ...(ctx.spotColorPolicy !== undefined && { spotColorPolicy: ctx.spotColorPolicy }),
          ...(ctx.spotRegistry !== undefined && { spotRegistry: ctx.spotRegistry }),
          profile,
          ...(ctx.pdfx1aVersion !== undefined && { pdfx1aVersion: ctx.pdfx1aVersion }),
        };
        violations.push(...evaluateFinalColorSpace(indexedCs, finalCtx));
        violations.push(...evaluateX1aColorSpaceRules(indexedCs, ctx.location));
      } else {
        evaluateInlineColorSpaceOperand(base, ctx, violations, allowInlineAliases, depth + 1, profile);
      }
      const indexedError = validateIndexedColorSpace(operand.items, {
        allowStreamLookup: false,
        prefix: 'Inline image ',
        skipBaseCheck: true,
      });
      if (indexedError !== undefined) {
        violations.push(violation('R-CS-UNKNOWN', indexedError, ctx.location));
      }
      return;
    }
    if (first === 'Pattern') {
      // PDF 1.6 §4.8.6 prohibits Pattern colour spaces in inline images.
      violations.push(violation('R-INLINE-IMAGE', 'Inline image must not use Pattern colour space', ctx.location));
      return;
    }
    if (first === 'Separation' || first === 'DeviceN') {
      const alt = operand.items[2];
      const transform = operand.items[3];
      const finalCtx: FinalColorSpaceContext = {
        location: ctx.location,
        colorSpaces: ctx.colorSpaces,
        ...(ctx.outputIntentProfileId !== undefined && { outputIntentProfileId: ctx.outputIntentProfileId }),
        ...(ctx.outputIntentColorSpace !== undefined && { outputIntentColorSpace: ctx.outputIntentColorSpace }),
        ...(ctx.outputIntentConformance !== undefined && { outputIntentConformance: ctx.outputIntentConformance }),
        ...(ctx.spotColorPolicy !== undefined && { spotColorPolicy: ctx.spotColorPolicy }),
        ...(ctx.spotRegistry !== undefined && { spotRegistry: ctx.spotRegistry }),
        profile,
        ...(ctx.pdfx1aVersion !== undefined && { pdfx1aVersion: ctx.pdfx1aVersion }),
      };
      const evalInlineAlt = (node: RuleNode, loc: string): RuleViolation[] => {
        const altViolations = evaluateSpotAlternateNode(node, loc, finalCtx);
        if (profile !== 'pdfx1a') return altViolations;
        const resolvedAlt = resolveRuleNodeColorSpace(node, ctx.colorSpaces, { allowInlineAliases: false });
        return [...altViolations, ...checkX1aAlternateSpace(resolvedAlt, loc)];
      };

      if (ctx.spotColorPolicy !== 'preserve') {
        violations.push(violation('R-CS-SPOT', `Inline image uses ${first} colour space in convert-to-process mode`, ctx.location));
        if (alt !== undefined) {
          violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
        }
        if (first === 'DeviceN' && profile === 'pdfx1a' && operand.items[4] !== undefined) {
          violations.push(
            ...checkX1aDeviceNAttributes(
              convertContentOperandToRuleNode(operand.items[4]),
              ctx.location,
            ),
          );
        }
        return;
      }

      if (first === 'Separation') {
        if (operand.items.length !== SEPARATION_CS_ARRAY_LEN) {
          violations.push(
            violation('R-CS-SPOT', `Inline Separation colour space array must have exactly ${SEPARATION_CS_ARRAY_LEN} elements (got ${operand.items.length})`, ctx.location),
          );
          if (alt !== undefined) {
            violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
          }
          return;
        }
        const spotNameOp = operand.items[1];
        if (spotNameOp?.kind !== 'name' || alt === undefined || transform === undefined) {
          violations.push(violation('R-CS-SPOT', 'Inline Separation colour space is missing name, alternateSpace, or tintTransform', ctx.location));
          if (alt !== undefined) {
            violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
          }
          return;
        }
        // Plan §3.11: raw PDF Name checks for BaseFont, FontName, and spot colour names use R-FONT-NAME.
        violations.push(...checkPdfNameRaw(spotNameOp.raw ?? spotNameOp.value, ctx.location, 'R-FONT-NAME').violations);
        const prohibitedAlt = getProhibitedSpotAlternate(alt);
        if (prohibitedAlt !== undefined) {
          violations.push(
            violation('R-CS-SPOT', `Inline Separation alternateSpace must not be a special colour space (${prohibitedAlt})`, ctx.location),
          );
          violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
          return;
        }
        const rawAltNode = convertContentOperandToRuleNode(alt);
        const altNode = ctx.canonicalizeAlternate !== undefined
          ? ctx.canonicalizeAlternate(rawAltNode, `${ctx.location}/Separation/alternate`)
          : rawAltNode;
        if (ctx.spotRegistry !== undefined) {
          violations.push(
            ...registerSpotColorSeparation(ctx.spotRegistry, {
              name: spotNameOp.value,
              alternateSpace: altNode,
              tintTransform: convertContentOperandToRuleNode(transform),
              location: ctx.location,
              evaluateAlternateSpace: evalInlineAlt,
            }),
          );
        } else {
          violations.push(...evalInlineAlt(altNode, ctx.location));
          violations.push(
            violation(
              'R-CS-SPOT-CONSISTENCY',
              `Inline spot colour "${spotNameOp.value}" consistency cannot be verified without a spotRegistry`,
              ctx.location,
            ),
          );
        }
        return;
      }

      // DeviceN strict validation
      if (operand.items.length !== DEVICEN_MIN_ARRAY_LEN && operand.items.length !== DEVICEN_MAX_ARRAY_LEN) {
        violations.push(
          violation('R-CS-DEVICEN', `Inline DeviceN colour space array must have ${DEVICEN_MIN_ARRAY_LEN} or ${DEVICEN_MAX_ARRAY_LEN} elements (got ${operand.items.length})`, ctx.location),
        );
        if (alt !== undefined) {
          violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
        }
        return;
      }
      const namesOp = operand.items[1];
      if (namesOp?.kind !== 'array' || alt === undefined || transform === undefined) {
        violations.push(violation('R-CS-DEVICEN', 'Inline DeviceN colour space is missing names array, alternateSpace, or tintTransform', ctx.location));
        if (alt !== undefined) {
          violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
        }
        return;
      }
      const prohibitedAlt = getProhibitedSpotAlternate(alt);
      if (prohibitedAlt !== undefined) {
        violations.push(
          violation('R-CS-DEVICEN', `Inline DeviceN alternateSpace must not be a special colour space (${prohibitedAlt})`, ctx.location),
        );
      }
      const names: string[] = [];
      for (const item of namesOp.items) {
        if (item.kind !== 'name') {
          violations.push(violation('R-CS-DEVICEN', 'Inline DeviceN colourant list must contain only name operands', ctx.location));
          violations.push(...evalInlineAlt(convertContentOperandToRuleNode(alt), ctx.location));
          return;
        }
        // Plan §3.11: raw PDF Name checks for BaseFont, FontName, and spot colour names use R-FONT-NAME.
        violations.push(...checkPdfNameRaw(item.raw ?? item.value, ctx.location, 'R-FONT-NAME').violations);
        names.push(item.value);
      }
      const rawAltNode = convertContentOperandToRuleNode(alt);
      const rawAttributesNode = operand.items[4] !== undefined
        ? convertContentOperandToRuleNode(operand.items[4])
        : undefined;
      const rawDeviceNNode: RuleNode = {
        kind: 'array',
        items: [
          { kind: 'name', value: 'DeviceN' },
          convertContentOperandToRuleNode(namesOp),
          rawAltNode,
          convertContentOperandToRuleNode(transform),
          ...(rawAttributesNode !== undefined ? [rawAttributesNode] : []),
        ],
      };
      const canonicalDeviceNNode = canonicalizeSpotRuleNode(
        rawDeviceNNode,
        ctx.location,
        ctx.canonicalizeAlternate,
      );
      const altNode = canonicalDeviceNNode.kind === 'array'
        && canonicalDeviceNNode.items[2] !== undefined
        ? canonicalDeviceNNode.items[2]
        : rawAltNode;
      const attributesNode = canonicalDeviceNNode.kind === 'array'
        ? canonicalDeviceNNode.items[4] ?? rawAttributesNode
        : rawAttributesNode;
      const registry = ctx.spotRegistry ?? createSpotColorRegistry();
      violations.push(
        ...checkDeviceNColorSpace(registry, {
          names,
          alternateSpace: altNode,
          tintTransform: convertContentOperandToRuleNode(transform),
          ...(attributesNode !== undefined && { attributes: attributesNode }),
          location: ctx.location,
          checkNameRaw: checkPdfNameRaw,
          profile,
          ...(ctx.pdfx1aVersion !== undefined && { pdfx1aVersion: ctx.pdfx1aVersion }),
          evaluateAlternateSpace: evalInlineAlt,
          evaluateProcessColorSpace: (node, loc) => evaluateDeviceNProcessColorSpace(node, loc, finalCtx),
        }),
      );
      if (ctx.spotRegistry === undefined) {
        violations.push(
          violation(
            'R-CS-SPOT-CONSISTENCY',
            'Inline DeviceN consistency cannot be verified document-wide without a spotRegistry',
            ctx.location,
          ),
        );
      }
      return;
    }
    if (first === 'CalGray' || first === 'Lab') {
      if (profile === 'pdfx1a') {
        violations.push(violation('R-X1A-CS-ALLOW', `Inline image ${first} colour space is not allowed in PDF/X-1a`, ctx.location));
        return;
      }
      const paramError = validateCieInlineParams(operand.items);
      if (paramError !== undefined) {
        violations.push(violation('R-CS-UNKNOWN', paramError, ctx.location));
      }
      return;
    }
    violations.push(
      violation('R-CS-UNKNOWN', `Inline image uses unsupported colour space ${first ?? 'unknown'}`, ctx.location),
    );
  }
};

/**
 * Evaluates inline image dictionary rules (R-INLINE-IMAGE, R-FILTER,
 * R-IMAGE-INTENT, R-CS-UNKNOWN, and colour-space rules).
 *
 * @param dict - Inline image dictionary operands.
 * @param ctx - Resources and policy.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateInlineImage = (
  dict: Map<string, ContentOperand>,
  ctx: {
    location: string;
    colorSpaces: Map<string, ResolvedColorSpace>;
    outputIntentProfileId?: string;
    outputIntentColorSpace?: string;
    outputIntentConformance?: string;
    spotColorPolicy?: SpotColorPolicy;
    spotRegistry?: SpotColorRegistryState;
    canonicalizeAlternate?: (node: RuleNode, location: string) => RuleNode;
  },
  profile: PdfxProfile = 'pdfx4',
  pdfx1aVersion: Pdfx1aVersion = '2001',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const filter = dict.get('F') ?? dict.get('Filter');
  if (filter !== undefined) {
    const inlineAllowedFilters = profile === 'pdfx1a'
      ? (pdfx1aVersion === '2003' ? X1A_2003_ALLOWED_INLINE_FILTERS : X1A_ALLOWED_INLINE_FILTERS)
      : ALLOWED_INLINE_FILTERS;
    violations.push(
      ...evaluateFilterValue(convertContentOperandToRuleNode(filter), ctx.location, {
        allowedSet: inlineAllowedFilters,
        prohibitedRuleId: profile === 'pdfx1a' ? 'R-X1A-FILTER' : 'R-INLINE-IMAGE',
        profile,
        pdfx1aVersion,
      }),
    );
  }
  const intent = dict.get('Intent');
  if (intent !== undefined) {
    const intentName = intent.kind === 'name' ? intent.value : undefined;
    if (intentName === undefined || !STANDARD_RENDERING_INTENTS.has(intentName)) {
      violations.push(violation('R-IMAGE-INTENT', 'Inline image /Intent must be a standard rendering intent', ctx.location));
    }
  }
  const im = dict.get('IM') ?? dict.get('ImageMask');
  const isImageMask = im?.kind === 'boolean' && im.value;
  if (profile === 'pdfx1a') {
    const bpcOp = dict.get('BPC') ?? dict.get('BitsPerComponent');
    const bpc = bpcOp?.kind === 'number' ? bpcOp.value : undefined;
    if (bpcOp !== undefined && (bpc === undefined || !X1A_ALLOWED_BITS_PER_COMPONENT.has(bpc))) {
      violations.push(
        violation(
          'R-X1A-IMAGE',
          `Inline image /BitsPerComponent must be 1, 2, 4, or 8 (got ${bpc ?? bpcOp.kind})`,
          ctx.location,
        ),
      );
    }
    if (filter !== undefined) {
      const filterNames = extractFilterNames(convertContentOperandToRuleNode(filter));
      if (filterNames.some((n) => n === 'CCITTFaxDecode' || n === 'CCF') && !isImageMask && bpc !== 1) {
        violations.push(
          violation(
            'R-X1A-FILTER',
            `Inline image CCITTFaxDecode/CCF is only allowed in PDF/X-1a for 1-bit images or ImageMask (got BPC=${bpc ?? 'missing'})`,
            ctx.location,
          ),
        );
      }
    }
  }
  const cs = dict.get('CS') ?? dict.get('ColorSpace');
  if (cs === undefined) {
    if (!isImageMask) {
      violations.push(violation('R-CS-UNKNOWN', 'Non-ImageMask inline image omits /ColorSpace', ctx.location));
    }
  } else if (isImageMask) {
    violations.push(violation('R-INLINE-IMAGE', 'Inline ImageMask must not specify /ColorSpace', ctx.location));
  } else {
    evaluateInlineColorSpaceOperand(
      cs,
      { ...ctx, profile, pdfx1aVersion },
      violations,
      true,
      0,
      profile,
    );
  }
  return violations;
};

/** Resolved metadata for a single Optional Content Group (`/OCG`). */
export type OcGroupInfo = {
  refKey: string;
  typeName?: string;
  name?: string;
};

/** Resolved metadata for an Optional Content Usage Application dictionary (`/AS`). */
export type OcUsageEventInfo = {
  event?: string;
  category?: ReadonlyArray<string>;
};

/** Resolved metadata for an Optional Content Configuration dictionary (`/D` or `/Configs[i]`). */
export type OcConfigInfo = {
  location: string;
  isDefault: boolean;
  name?: string;
  baseState?: string;
  onRefs: ReadonlyArray<string>;
  offRefs: ReadonlyArray<string>;
  lockedRefs?: ReadonlyArray<string>;
  rbgroupRefs?: ReadonlyArray<string>;
  orderRefs?: ReadonlyArray<string>;
  /** Number of raw entries in the `/Order` array when `/Order` is present (including string labels). */
  orderEntryCount?: number;
  /** True when the configuration dictionary contains an `/AS` key (even when empty). */
  hasAsKey?: boolean;
  asOcgRefs?: ReadonlyArray<string>;
  asEvents?: ReadonlyArray<OcUsageEventInfo>;
};

/** Catalog `/ViewerPreferences` keys constrained by ISO 15930-7 §6.21. */
export const VIEWER_PREF_BOX_KEYS = ['ViewArea', 'ViewClip', 'PrintArea', 'PrintClip'] as const;

/**
 * Validates Catalog `/ViewerPreferences` box references per ISO 15930-7:2010 §6.21.
 *
 * @param prefs - Resolved name values keyed by ViewerPreferences name (undefined when absent).
 * @param allPagesHaveBleedBox - True when every page in the document defines a BleedBox.
 * @param location - Diagnostic location prefix.
 * @returns Array of `R-VIEWER-PREFS` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluateViewerPreferences = (
  prefs: Readonly<Record<string, string | undefined>>,
  allPagesHaveBleedBox: boolean,
  location = 'Catalog/ViewerPreferences',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  for (const key of VIEWER_PREF_BOX_KEYS) {
    const value = prefs[key];
    if (value === undefined) continue;
    if (value === 'MediaBox') continue;
    if (value === 'BleedBox') {
      if (!allPagesHaveBleedBox) {
        violations.push(
          violation(
            'R-VIEWER-PREFS',
            `ViewerPreferences /${key} is /BleedBox but not all pages define a BleedBox (ISO 15930-7 §6.21)`,
            location,
          ),
        );
      }
      continue;
    }
    violations.push(
      violation(
        'R-VIEWER-PREFS',
        `ViewerPreferences /${key} must be /MediaBox or /BleedBox (got /${value}) (ISO 15930-7 §6.21)`,
        location,
      ),
    );
  }
  return violations;
};

/** Input to {@link evaluateOcProperties}. */
export type OcPropertiesInput = {
  hasOcgs: boolean;
  ocgsValidArray: boolean;
  ocgs: ReadonlyArray<OcGroupInfo>;
  defaultConfig?: OcConfigInfo;
  configs?: ReadonlyArray<OcConfigInfo>;
};

const VALID_OC_BASE_STATES: ReadonlySet<string> = new Set(['ON', 'OFF', 'Unchanged']);

const validateSingleOcConfig = (
  config: OcConfigInfo,
  allOcgRefKeys: ReadonlySet<string>,
  violations: RuleViolation[],
): void => {
  if (config.name === undefined || config.name.trim().length === 0) {
    violations.push(
      violation('R-OCG-CONFIG', 'OCProperties configuration dictionary must have a non-empty /Name string', config.location),
    );
  }
  if (config.baseState !== undefined && !VALID_OC_BASE_STATES.has(config.baseState)) {
    violations.push(
      violation(
        'R-OCG-CONFIG',
        `OCProperties /BaseState must be /ON, /OFF, or /Unchanged (got /${config.baseState})`,
        config.location,
      ),
    );
  }
  const onSet = new Set(config.onRefs);
  const offSet = new Set(config.offRefs);
  for (const refKey of onSet) {
    if (offSet.has(refKey)) {
      violations.push(
        violation(
          'R-OCG-CONFIG',
          `OCG ${refKey} appears in both /ON and /OFF arrays`,
          config.location,
        ),
      );
    }
  }
  const configRefLists: Array<{ label: string; refs: ReadonlyArray<string> | undefined }> = [
    { label: '/ON', refs: config.onRefs },
    { label: '/OFF', refs: config.offRefs },
    { label: '/Locked', refs: config.lockedRefs },
    { label: '/RBGroups', refs: config.rbgroupRefs },
    { label: '/Order', refs: config.orderRefs },
    { label: '/AS /OCGs', refs: config.asOcgRefs },
  ];
  for (const { label, refs } of configRefLists) {
    if (refs === undefined) continue;
    for (const refKey of new Set(refs)) {
      if (!allOcgRefKeys.has(refKey)) {
        violations.push(
          violation(
            'R-OCG-CONFIG',
            `OCProperties ${label} references OCG ${refKey} not registered in /OCGs`,
            config.location,
          ),
        );
      }
    }
  }
  if (config.baseState === 'Unchanged') {
    for (const refKey of allOcgRefKeys) {
      if (!onSet.has(refKey) && !offSet.has(refKey)) {
        violations.push(
          violation(
            'R-OCG-CONFIG',
            `OCG ${refKey} must be listed in /ON or /OFF when /BaseState is /Unchanged`,
            config.location,
          ),
        );
      }
    }
  }
  if (config.hasAsKey === true || (config.asEvents !== undefined && config.asEvents.length > 0)) {
    violations.push(
      violation(
        'R-OCG-CONFIG',
        'OCProperties configuration dictionary must not contain /AS (ISO 15930-7 §6.24)',
        config.location,
      ),
    );
  }
  const orderEntryCount = config.orderEntryCount ?? (config.orderRefs?.length ?? 0);
  if (orderEntryCount > 0) {
    const orderSet = new Set(config.orderRefs ?? []);
    for (const refKey of allOcgRefKeys) {
      if (!orderSet.has(refKey)) {
        violations.push(
          violation(
            'R-OCG-CONFIG',
            `OCProperties /Order must reference all OCGs listed in /OCGs; missing OCG ${refKey} (ISO 15930-7 §6.24)`,
            config.location,
          ),
        );
      }
    }
  }
};

/**
 * Validates Catalog `/OCProperties` per ISO 15930-7:2010 §6.24.
 *
 * @param input - Pre-resolved `/OCGs`, `/D`, and `/Configs` entries.
 * @param location - Diagnostic location prefix (default: `'Catalog/OCProperties'`).
 * @returns Array of `R-OCG-CONFIG` violations (empty when compliant).
 * @throws This function does not throw.
 */
export const evaluateOcProperties = (
  input: OcPropertiesInput,
  location = 'Catalog/OCProperties',
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  if (!input.hasOcgs || !input.ocgsValidArray) {
    violations.push(
      violation('R-OCG-CONFIG', 'Catalog /OCProperties must contain an /OCGs array', location),
    );
  }
  const allOcgRefKeys = new Set<string>();
  for (const ocg of input.ocgs) {
    allOcgRefKeys.add(ocg.refKey);
    if (ocg.typeName !== 'OCG') {
      violations.push(
        violation(
          'R-OCG-CONFIG',
          `OCProperties /OCGs entry ${ocg.refKey} must have /Type /OCG (got ${ocg.typeName !== undefined ? `/${ocg.typeName}` : 'missing'})`,
          location,
        ),
      );
    }
    if (ocg.name === undefined || ocg.name.trim().length === 0) {
      violations.push(
        violation(
          'R-OCG-CONFIG',
          `OCProperties /OCGs entry ${ocg.refKey} must have a non-empty /Name string`,
          location,
        ),
      );
    }
  }
  const seenConfigNames = new Set<string>();
  const validateConfig = (config: OcConfigInfo): void => {
    if (config.name !== undefined) {
      const nameKey = config.name.trim();
      if (seenConfigNames.has(nameKey)) {
        violations.push(
          violation(
            'R-OCG-CONFIG',
            `Duplicate OCProperties configuration /Name "${config.name}" (ISO 15930-7 §6.24)`,
            config.location,
          ),
        );
      } else {
        seenConfigNames.add(nameKey);
      }
    }
    validateSingleOcConfig(config, allOcgRefKeys, violations);
  };
  if (input.defaultConfig === undefined) {
    violations.push(
      violation('R-OCG-CONFIG', 'Catalog /OCProperties must contain a default configuration dictionary /D', location),
    );
  } else {
    validateConfig(input.defaultConfig);
  }
  if (input.configs !== undefined) {
    for (const cfg of input.configs) {
      validateConfig(cfg);
    }
  }
  return violations;
};
