/**
 * PDF `/Separation` · `/DeviceN` colour-space builders and Type 2/4
 * `TintTransform` emitters for spot-colour output (WU-SC03-02).
 *
 * Single source of truth for constructing PDF/X-4 spot colour spaces consumed
 * by the shared `@publix/pdf-renderer` pipeline. This module emits the raw PDF
 * objects; downstream helpers (`pdf-units.ts`, `draw-*`) attach them to page
 * `/Resources /ColorSpace` and emit `cs`/`scn` operators.
 *
 * @module pdf/spot-color-space
 */

import { PDFArray, PDFDict, PDFName, PDFRef } from 'pdf-lib';
import type { PDFDocument, PDFPage } from 'pdf-lib';
import {
  MAX_DEVICEN_CHANNELS,
  MAX_PDF_NAME_BYTES,
  PDF_NAME_DELIMITER_BYTES,
  PDF_PROCESS_COLORANT_ORDER,
  PDF_RESERVED_SPOT_NAMES,
  VALID_INK_TYPES,
  getPdfNameInternalByteLength,
  hasLoneUtf16Surrogate,
  type CMYKColor,
  type InkType,
  type SpotAlternateSpec,
} from '@publix/core';
import { D50_WHITE_POINT } from '../color/lab-conversion.js';
import { PROCESS_COLORANT_VECTORS, isProcessColorantName } from './process-colorants.js';

/**
 * Fully-resolved colour emitted to the PDF renderer (mirrors `PrintColorSpec`
 * from `@publix/core`, extended with the PDF-specific `separation`/`devicen`
 * forms). Downstream WU-01/03/06/07/08 consume this shape.
 */
export type ResolvedPdfColor =
  | { kind: 'none' }
  | { kind: 'paper' }
  | { kind: 'cmyk'; cmyk: CMYKColor; overprint?: boolean; overprintMode?: 0 | 1 }
  | { kind: 'registration'; tint: number; overprint?: boolean; overprintMode?: 0 | 1 }
  | {
      kind: 'separation';
      spotName: string;
      tint: number;
      alternate: SpotAlternateSpec;
      solidity?: number;
      inkType?: InkType;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    }
  | {
      kind: 'devicen';
      colorants: Array<{
        name: string;
        type: 'process' | 'spot';
        tint: number;
        alternate?: SpotAlternateSpec;
        cmyk?: CMYKColor;
        solidity?: number;
        inkType?: InkType;
      }>;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    };

/** Definition of a single spot ink `/Separation` colour space. */
export type PdfSeparationDefinition = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  inkType?: InkType;
};

/** One colourant in a `/DeviceN`/`NChannel` colour space. */
export type PdfDeviceNColorantDefinition = {
  name: string;
  type: 'process' | 'spot';
  alternate?: SpotAlternateSpec;
  cmyk?: CMYKColor;
  solidity?: number;
  inkType?: InkType;
};

/** Definition of a mixed-ink `/DeviceN` colour space. */
export type PdfDeviceNDefinition = {
  colorants: PdfDeviceNColorantDefinition[];
  printingOrder?: readonly string[];
  solidities?: Readonly<Record<string, number>>;
};

/** Target PDF/X profile for spot colour-space emission. */
export type PdfSpotProfile = 'pdfx4' | 'pdfx1a';

/** Shared options applied when building `/MixingHints` for `/DeviceN` spaces. */
export type PdfMixingHintOptions = {
  printingOrder?: readonly string[];
  solidities?: Readonly<Record<string, number>>;
  /**
   * Target PDF profile. `'pdfx4'` (default) emits PDF 1.6 `/Subtype /NChannel`,
   * `/Process`, and `/MixingHints`. `'pdfx1a'` emits PDF 1.3-compatible
   * `/DeviceN` Attributes (`/Colorants` only — no `/Subtype /NChannel`,
   * `/Process`, or `/MixingHints`) per ISO 15930-1:2001 §2 and ISO 32000-1:2008
   * §8.6.6.5 Table 71.
   */
  profile?: PdfSpotProfile;
};

/** Page-registry options, optionally sharing a document-scoped colour-space factory. */
export type PdfColorSpaceRegistryOptions = PdfMixingHintOptions & {
  /** Document-scoped factory so all pages share `/Separation` refs and conflicts. */
  factory?: PdfColorSpaceFactory;
};

/** Colour-space object factory scoped to one `PDFDocument`. */
export type PdfColorSpaceFactory = {
  /** Builds (and caches) the `/Separation` array ref for a spot definition. */
  getSeparationRef(def: PdfSeparationDefinition): PDFRef;
  /** Builds the `/DeviceN` (or `/NChannel`) colour-space array. */
  getDeviceNArray(def: PdfDeviceNDefinition): PDFArray;
  /** Factory-level `/MixingHints` defaults used when a page registry reuses it. */
  readonly defaultOptions: PdfMixingHintOptions;
};

/** Page-local colour-space registry that attaches spaces to `/Resources`. */
export type PdfColorSpaceRegistry = {
  readonly page: PDFPage;
  /** Effective PDF/X profile configured on this registry (`'pdfx4'` by default). */
  readonly profile?: PdfSpotProfile;
  /** Registers (or reuses) a `/Separation` colour space and returns its resource key. */
  registerSeparation(def: PdfSeparationDefinition): PDFName;
  /** Registers (or reuses) a `/DeviceN` colour space and returns its resource key. */
  registerDeviceN(def: PdfDeviceNDefinition): PDFName;
  /** Registers the registration-colour `/Separation /All` space. */
  registerRegistration(): PDFName;
};

/** PDF 1.7 §7.3.5 name delimiters that must be escaped even inside `0x21..0x7E` (SSOT: `@publix/core`). */
const NAME_DELIMITER_BYTES = PDF_NAME_DELIMITER_BYTES;

/** Lowest printable name byte (excludes space 0x20). */
const MIN_PRINTABLE_NAME_BYTE = 0x21;
/** Highest printable name byte. */
const MAX_PRINTABLE_NAME_BYTE = 0x7e;
/** Hex radix for `#XX` escapes. */
const HEX_RADIX = 16;
/** Channel count for CMYK. */
const CMYK_CHANNELS = 4;
/** Canonical CMYK process component order per ISO 32000-1 Table 72 (SSOT: `@publix/core`). */
const CANONICAL_CMYK_COMPONENTS = PDF_PROCESS_COLORANT_ORDER;
/** Maximum colourant count supported by the Type 4 tint transform (SSOT: `@publix/core`). */
const MAX_DEVICE_N_COLORANTS = MAX_DEVICEN_CHANNELS;

/**
 * Standard `[Registration]` alternate colour: all CMYK process channels at 100%.
 * UI 스와치 미리보기/기본값은 시각적 검정(`{ c: 0, m: 0, y: 0, k: 255 }`, `@publix/core`)을
 * 사용하지만, PDF `/Separation /All` alternateSpace는 모든 분판 100% 인쇄를 나타내기 위해
 * 의도적으로 `{ c: 255, m: 255, y: 255, k: 255 }`로 구분된다.
 */
export const REGISTRATION_CMYK: Readonly<CMYKColor> = Object.freeze({
  c: 255,
  m: 255,
  y: 255,
  k: 255,
});

/**
 * Maximum fractional decimal places emitted in Type 4 PostScript tint
 * transform literals. Keeps numeric tokens within 10 characters for `[0, 1]`
 * weights (ISO 32000-1 Annex C.2 single-precision real range and Ghostscript
 * `pdfi` Type 4 calculator token limits, which reject ≥15 fractional digits
 * with `/syntaxerror`) while preserving ≤5e-9 accuracy (3,000× finer than
 * 16-bit sample quantization).
 */
const PS_DECIMAL_PLACES = 8;

/**
 * CIE Lab alternate-space `/WhitePoint` (D50, ASTM E308 / ICC.1).
 * ISO 32000-1 Table 65 compliant (Yw = 1.0, Xw/Zw > 0).
 */
const LAB_WHITE_POINT: readonly [number, number, number] = D50_WHITE_POINT;
/** CIE Lab `/Range` [aMin aMax bMin bMax]. */
const LAB_RANGE = [-128, 127, -128, 127];

const validateSpotMetadata = (
  solidity: number | undefined,
  inkType: string | undefined,
  context: string,
): void => {
  if (solidity !== undefined) {
    if (typeof solidity !== 'number' || !Number.isFinite(solidity) || solidity < 0 || solidity > 1) {
      throw new RangeError(`${context} solidity must be a finite number in 0–1, got ${String(solidity)}`);
    }
  }
  if (inkType !== undefined && !VALID_INK_TYPES.has(inkType)) {
    throw new Error(`${context} inkType "${inkType}" is invalid`);
  }
};

/**
 * Formats a finite number as a PostScript numeric literal without scientific
 * notation and bounded to {@link PS_DECIMAL_PLACES} fractional digits so
 * commercial RIPs and Ghostscript `pdfi` Type 4 calculators parse every
 * token reliably.
 *
 * @param value - Numeric value (finite).
 * @returns PostScript-compatible decimal literal (`-0` normalized to `'0'`).
 * @throws This function does not throw.
 */
const formatPsNumber = (value: number): string => {
  if (Object.is(value, -0) || value === 0) return '0';
  if (Number.isInteger(value)) {
    return Math.abs(value) < 1e21 ? String(value) : BigInt(value).toString();
  }
  let out = value.toFixed(PS_DECIMAL_PLACES);
  out = out.replace(/0+$/, '');
  if (out.endsWith('.')) out = out.slice(0, -1);
  return out === '-0' ? '0' : out;
};

const cloneSoliditiesRecord = (
  source: Readonly<Record<string, number>>,
): Record<string, number> => {
  const out = Object.create(null) as Record<string, number>;
  for (const [key, value] of Object.entries(source)) {
    out[key] = value;
  }
  return out;
};

const validateMixingHintDefaults = (
  options: PdfMixingHintOptions,
  profile: PdfSpotProfile = 'pdfx4',
): void => {
  if (options.printingOrder !== undefined) {
    if (!Array.isArray(options.printingOrder)) {
      throw new RangeError('DeviceN MixingHints /PrintingOrder must be an array');
    }
    const seen = new Set<string>();
    for (const name of options.printingOrder) {
      validateSpotColorantName(name, 'DeviceN PrintingOrder', profile);
      if (seen.has(name)) {
        throw new Error(`DeviceN MixingHints /PrintingOrder contains duplicate colorant "${name}"`);
      }
      seen.add(name);
    }
  }
  if (options.solidities !== undefined) {
    if (!isPlainRecord(options.solidities)) {
      throw new RangeError('DeviceN MixingHints /Solidities must be a non-null plain object');
    }
    for (const [name, value] of Object.entries(options.solidities)) {
      validateSpotColorantName(name, 'DeviceN Solidities', profile);
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(
          `Invalid DeviceN solidity for "${name}": ${String(value)} (expected finite number in [0, 1])`,
        );
      }
    }
  }
};

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const serializeSignatureNumber = (v: unknown): number | string =>
  typeof v === 'number' && Number.isFinite(v) ? v : `__invalid__:${String(v)}`;

/**
 * Encodes a UTF-8 string or validated UTF-8 bytes as a raw PDF name token
 * (PDF 1.7 §7.3.5) **without** the leading `/`. Printable ASCII bytes
 * (`0x21..0x7E`, excluding delimiters and space) pass through; every other
 * byte becomes `#XX` (uppercase hex).
 *
 * Round-trips exactly with `decodePdfNameBytes` in `@publix/pdf-renderer`.
 *
 * @param name - UTF-8 spot/plate name or UTF-8 byte array.
 * @returns Raw encoded name token text (no leading slash).
 * @throws {Error} When bytes contain a NUL byte (ISO 32000-1 §7.3.5) or an invalid RFC 3629 UTF-8 sequence (ISO 15930-7 §6.6).
 *
 * @example
 * ```ts
 * encodePdfSpotName('PANTONE 185 C');   // 'PANTONE#20185#20C'
 * encodePdfSpotName('금색');            // '#EA#B8#88#EC#83#89'
 * encodePdfSpotName('a(b)#c');          // 'a#28b#29#23c'
 * ```
 */
export const encodePdfSpotName = (name: string | Uint8Array): string => {
  let bytes: Uint8Array;
  if (typeof name === 'string') {
    if (name.length > MAX_PDF_NAME_BYTES) {
      throw new Error(
        `PDF Name exceeds ISO 32000-1 §7.3.5 / Annex C.2 ${MAX_PDF_NAME_BYTES}-byte internal length limit (got >${MAX_PDF_NAME_BYTES} bytes)`,
      );
    }
    if (hasLoneUtf16Surrogate(name)) {
      throw new Error('PDF Name string must not contain lone UTF-16 surrogates (ISO 15930-7 §6.6)');
    }
    bytes = Buffer.from(name, 'utf8');
  } else if (name instanceof Uint8Array) {
    if (name.byteLength > MAX_PDF_NAME_BYTES) {
      throw new Error(
        `PDF Name exceeds ISO 32000-1 §7.3.5 / Annex C.2 ${MAX_PDF_NAME_BYTES}-byte internal length limit (got ${name.byteLength} bytes)`,
      );
    }
    try {
      UTF8_FATAL_DECODER.decode(name);
    } catch {
      throw new Error('PDF Name bytes must be a valid UTF-8 sequence (ISO 15930-7 §6.6 / RFC 3629)');
    }
    bytes = name;
  } else {
    throw new TypeError('PDF Name must be a string or Uint8Array');
  }
  if (bytes.length > MAX_PDF_NAME_BYTES) {
    throw new Error(
      `PDF Name exceeds ISO 32000-1 §7.3.5 / Annex C.2 ${MAX_PDF_NAME_BYTES}-byte internal length limit (got ${bytes.length} bytes)`,
    );
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    if (byte === 0) {
      throw new Error('PDF Name must not contain null byte (ISO 32000-1 §7.3.5)');
    }
    if (
      byte >= MIN_PRINTABLE_NAME_BYTE
      && byte <= MAX_PRINTABLE_NAME_BYTE
      && !NAME_DELIMITER_BYTES.has(byte)
    ) {
      out += String.fromCharCode(byte);
    } else {
      out += `#${byte.toString(HEX_RADIX).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
};

/**
 * Builds the PostScript program for a Type 4 `DeviceN` `TintTransform`.
 *
 * For each output channel `k ∈ {0..3}` computes the subtractive blend
 * `1 - Πᵢ (1 - tᵢ·wᵢₖ)` using only stack operators (`index`, `mul`, `sub`,
 * `roll`, `pop`) plus numeric literals, so the emitted stream is a valid
 * PostScript calculator function with `Domain` length `2·N` and `Range` 8.
 *
 * @param weights - `N` normalized CMYK weight 4-tuples (values in `0..1`).
 * @returns PostScript calculator program enclosed in outer `{ ... }` braces.
 * @throws {Error} When `weights` is empty, exceeds 16 colourants, or contains a non-finite number.
 *
 * @example
 * ```ts
 * buildDeviceNTintTransformPs([[1, 0, 0, 0], [0, 0, 0, 1]]);
 * // 2-input Type 4 body: out = 1 - (1 - t0)(1 - t1·k)
 * ```
 */
export const buildDeviceNTintTransformPs = (
  weights: ReadonlyArray<readonly [number, number, number, number]>,
): string => {
  if (!Array.isArray(weights)) {
    throw new RangeError('DeviceN tint transform weights must be an array');
  }
  if (weights.length === 0) {
    throw new Error('DeviceN tint transform requires at least one colourant');
  }
  if (weights.length > MAX_DEVICE_N_COLORANTS) {
    throw new Error(`DeviceN tint transform supports at most ${MAX_DEVICE_N_COLORANTS} colourants`);
  }
  for (let i = 0; i < weights.length; i += 1) {
    const row = weights[i];
    if (!Array.isArray(row) || row.length !== CMYK_CHANNELS) {
      throw new RangeError(
        `DeviceN tint transform weight row at index ${i} must be a 4-element tuple`,
      );
    }
    for (let k = 0; k < CMYK_CHANNELS; k += 1) {
      const w = row[k];
      if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 1) {
        throw new RangeError(
          `DeviceN tint transform weights must be finite numbers in [0, 1], got ${String(w)}`,
        );
      }
    }
  }

  const n = weights.length;
  const tokens: string[] = [];
  for (let k = 0; k < CMYK_CHANNELS; k += 1) {
    tokens.push('1'); // final minuend
    tokens.push('1'); // product accumulator P
    for (let i = 0; i < n; i += 1) {
      // Depth of t_i measured from the top of the operand stack.
      const depth = 2 + k + (n - 1 - i);
      const w = weights[i]?.[k] ?? 0;
      tokens.push(`${depth} index`);
      tokens.push(formatPsNumber(w));
      tokens.push('mul');
      tokens.push('1');
      tokens.push('sub');
      tokens.push('-1');
      tokens.push('mul');
      tokens.push('mul');
    }
    tokens.push('sub'); // 1 - P = out_k
  }
  tokens.push(`${n + CMYK_CHANNELS} ${CMYK_CHANNELS} roll`);
  for (let i = 0; i < n; i += 1) tokens.push('pop');
  return `{\n${tokens.join('\n')}\n}\n`;
};

/** Resolved colourant: alternate spec plus CMYK weights. */
type ResolvedSpotColorant = {
  alternate: SpotAlternateSpec;
  cmyk: CMYKColor;
};

/**
 * Resolves a spot colourant's alternate space and CMYK tint weights.
 *
 * @param colorant - Spot colourant definition.
 * @returns Alternate spec and normalized-source CMYK value.
 * @throws {Error} When the colourant lacks both `alternate` and `cmyk`, or a Lab alternate lacks resolved `cmyk`.
 */
const resolveSpotColorant = (colorant: PdfDeviceNColorantDefinition): ResolvedSpotColorant => {
  const alternate: SpotAlternateSpec | undefined =
    colorant.alternate !== undefined
      ? colorant.alternate
      : (colorant.cmyk !== undefined ? { model: 'cmyk', cmyk: colorant.cmyk } : undefined);
  if (alternate === undefined) {
    throw new Error(`DeviceN spot colourant "${colorant.name}" requires alternate or cmyk`);
  }
  assertValidAlternateModel(alternate, `DeviceN spot colourant "${colorant.name}"`);
  if (alternate.model === 'cmyk' && colorant.cmyk !== undefined) {
    validateAlternateCmyk(alternate.cmyk, `DeviceN spot colourant "${colorant.name}"`);
    validateAlternateCmyk(colorant.cmyk, `DeviceN spot colourant "${colorant.name}"`);
    const a = alternate.cmyk;
    const b = colorant.cmyk;
    if (a.c !== b.c || a.m !== b.m || a.y !== b.y || a.k !== b.k) {
      throw new RangeError(
        `DeviceN spot colourant "${colorant.name}" has conflicting alternate.cmyk (${a.c},${a.m},${a.y},${a.k}) and cmyk (${b.c},${b.m},${b.y},${b.k})`,
      );
    }
  }
  const cmyk: CMYKColor | undefined = colorant.cmyk
    ?? (alternate.model === 'cmyk' ? alternate.cmyk : undefined);
  if (cmyk === undefined) {
    throw new Error(`DeviceN spot colourant "${colorant.name}" with a Lab alternate requires resolved cmyk weights`);
  }
  return { alternate, cmyk };
};

/**
 * Canonical conflict signature for a `/Separation` definition (ISO 15930-7 §6.4.3.4).
 * Compares only the PDF `/Separation` alternateSpace/tintTransform, not metadata
 * like `solidity` or `inkType` (tracked separately in `recordedSolidities`).
 *
 * @param def - Separation definition.
 * @returns Deterministic signature string.
 * @throws This function does not throw.
 */
const separationSignature = (
  def: PdfSeparationDefinition,
  _profile: PdfSpotProfile = 'pdfx4',
): string => {
  const alt = def.alternate;
  if (!isPlainRecord(alt)) {
    return `__invalid_alternate__:${String(alt)}`;
  }
  if (alt.model === 'cmyk') {
    if (!isPlainRecord(alt.cmyk)) {
      return `cmyk(__invalid__:${String(alt.cmyk)})`;
    }
    const c = serializeSignatureNumber(alt.cmyk.c);
    const m = serializeSignatureNumber(alt.cmyk.m);
    const y = serializeSignatureNumber(alt.cmyk.y);
    const k = serializeSignatureNumber(alt.cmyk.k);
    return `cmyk(${c},${m},${y},${k})`;
  }
  if (alt.model === 'lab') {
    if (!isPlainRecord(alt.lab)) {
      return `lab(__invalid__:${String(alt.lab)})`;
    }
    const l = serializeSignatureNumber(alt.lab.l);
    const a = serializeSignatureNumber(alt.lab.a);
    const b = serializeSignatureNumber(alt.lab.b);
    return `lab(${l},${a},${b})`;
  }
  return `__unsupported_model__:${String((alt as { model?: unknown }).model)}`;
};

const assertValidAlternateModel = (
  alt: unknown,
  context: string,
  profile?: PdfSpotProfile,
): void => {
  if (!isPlainRecord(alt)) {
    throw new Error(`${context} alternate must be a non-null object`);
  }
  const model = (alt as { model?: unknown }).model;
  if (model !== 'cmyk' && model !== 'lab') {
    throw new Error(
      `${context} unsupported alternate color model "${String(model)}" (expected "cmyk" or "lab")`,
    );
  }
  if (profile === 'pdfx1a' && model !== 'cmyk') {
    throw new Error(
      `${context} PDF/X-1a Separation alternate space cannot be Lab; convert via ICC to DeviceCMYK first (ISO 15930-1 §6.3.3)`,
    );
  }
};

const validateAlternateCmyk = (
  cmyk: { c: number; m: number; y: number; k: number },
  context: string,
): void => {
  if (!isPlainRecord(cmyk)) {
    throw new Error(`${context} CMYK alternate must be a non-null object`);
  }
  const channels = [cmyk.c, cmyk.m, cmyk.y, cmyk.k];
  if (channels.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 255)) {
    throw new Error(
      `${context} CMYK alternate channels must be finite numbers in 0–255, got (${cmyk.c}, ${cmyk.m}, ${cmyk.y}, ${cmyk.k})`,
    );
  }
};

const validateAlternateLab = (
  lab: { l: number; a: number; b: number },
  context: string,
): void => {
  if (!isPlainRecord(lab)) {
    throw new Error(`${context} Lab alternate must be a non-null object`);
  }
  if (
    typeof lab.l !== 'number' || !Number.isFinite(lab.l) || lab.l < 0 || lab.l > 100 ||
    typeof lab.a !== 'number' || !Number.isFinite(lab.a) || lab.a < -128 || lab.a > 127 ||
    typeof lab.b !== 'number' || !Number.isFinite(lab.b) || lab.b < -128 || lab.b > 127
  ) {
    throw new Error(
      `${context} Lab alternate values must be finite (L* 0–100, a*/b* -128–127), got (${lab.l}, ${lab.a}, ${lab.b})`,
    );
  }
};

const hasDirectedPath = (
  adj: ReadonlyMap<string, ReadonlySet<string>>,
  start: string,
  target: string,
): boolean => {
  if (start === target) return true;
  const visited = new Set<string>([start]);
  const stack: string[] = [start];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const neighbors = adj.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === target) return true;
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
  }
  return false;
};

/**
 * Validates a PDF `/Separation` or `/DeviceN` colorant name.
 * Note: PDF Names are case-sensitive per ISO 32000-1 §7.3.5, so DeviceN checks
 * exact `PDF_RESERVED_SPOT_NAMES` (`'All'`, `'None'`), whereas `@publix/core`
 * applies stricter case-insensitive checks at swatch authoring time.
 */
const validateSpotColorantName = (
  rawName: string,
  context: 'Separation' | 'DeviceN' | 'DeviceN PrintingOrder' | 'DeviceN Solidities',
  profile: PdfSpotProfile = 'pdfx4',
): void => {
  if (typeof rawName !== 'string' || rawName.trim().length === 0) {
    throw new Error(`${context} colorant name must not be empty or whitespace-only`);
  }
  if (rawName.includes('\0')) {
    throw new Error(`${context} colorant name must not contain null byte (ISO 32000-1 §7.3.5)`);
  }
  if (rawName !== rawName.trim()) {
    throw new Error(`${context} colorant name "${rawName}" must not have leading or trailing whitespace`);
  }
  /**
   * Note: ISO 32000-1 §8.6.6.5 allows `/None` in non-NChannel DeviceN,
   * but this engine intentionally rejects `/None` in all DeviceN definitions
   * for consistency with PDF/X-4 NChannel and to avoid accidental empty channels.
   */
  if (context !== 'Separation' && PDF_RESERVED_SPOT_NAMES.has(rawName)) {
    throw new Error(`${context} colorant name "${rawName}" is reserved (ISO 32000-1 §8.6.6.5)`);
  }
  if (context === 'DeviceN Solidities' && rawName === 'Default' && profile !== 'pdfx1a') {
    throw new Error(
      'DeviceN MixingHints /Solidities must not include the "Default" key in PDF/X-4 (recommended against by ISO 15930-7 §6.4.3.4)',
    );
  }
  // Validate RFC 3629 UTF-8 (rejects lone UTF-16 surrogates before byte-length measurement).
  if (hasLoneUtf16Surrogate(rawName)) {
    throw new Error(
      `${context} colorant name must not contain lone UTF-16 surrogates (ISO 15930-7 §6.6)`,
    );
  }
  if (getPdfNameInternalByteLength(rawName) > MAX_PDF_NAME_BYTES) {
    throw new Error(
      `${context} colorant name "${rawName}" exceeds ISO 32000-1 §7.3.5 / Annex C.2 127-byte PDF Name internal length limit`,
    );
  }
};

const buildSeparationArray = (doc: PDFDocument, def: PdfSeparationDefinition): PDFArray => {
  validateSpotColorantName(def.spotName, 'Separation');
  assertValidAlternateModel(def.alternate, `Separation "${def.spotName}"`);
  const name = PDFName.of(encodePdfSpotName(def.spotName));
  if (def.alternate.model === 'cmyk') {
    validateAlternateCmyk(def.alternate.cmyk, `Separation "${def.spotName}"`);
    const { c, m, y, k } = def.alternate.cmyk;
    return doc.context.obj([
      'Separation',
      name,
      'DeviceCMYK',
      {
        FunctionType: 2,
        Domain: [0, 1],
        N: 1,
        C0: [0, 0, 0, 0],
        C1: [c / 255, m / 255, y / 255, k / 255],
      },
    ]);
  }
  validateAlternateLab(def.alternate.lab, `Separation "${def.spotName}"`);
  const { l, a, b } = def.alternate.lab;
  return doc.context.obj([
    'Separation',
    name,
    ['Lab', { WhitePoint: LAB_WHITE_POINT, Range: LAB_RANGE }],
    {
      FunctionType: 2,
      Domain: [0, 1],
      N: 1,
      C0: [100, 0, 0],
      C1: [l, a, b],
    },
  ]);
};

/**
 * Resolves `/MixingHints` options with definition values taking precedence over
 * factory/registry defaults.
 *
 * @param def - DeviceN definition.
 * @param defaults - Factory-level fallback defaults.
 * @returns Effective printing order and solidities, omitting absent values.
 * @throws This function does not throw.
 */
const resolveMixingHints = (
  def: PdfDeviceNDefinition,
  defaults: PdfMixingHintOptions,
): PdfMixingHintOptions => {
  const printingOrder = def.printingOrder !== undefined ? def.printingOrder : defaults.printingOrder;
  const solidities = def.solidities !== undefined ? def.solidities : defaults.solidities;
  return {
    ...(printingOrder !== undefined && { printingOrder }),
    ...(solidities !== undefined && { solidities }),
  };
};

const isValidOptionalSolidity = (solidity: unknown): boolean =>
  solidity === undefined ||
  (typeof solidity === 'number' && Number.isFinite(solidity) && solidity >= 0 && solidity <= 1);

const isValidOptionalInkType = (inkType: unknown): boolean =>
  inkType === undefined || (typeof inkType === 'string' && VALID_INK_TYPES.has(inkType));

const isValidLabTuple = (lab: unknown): boolean => {
  if (!isPlainRecord(lab)) return false;
  const rec = lab as { l?: unknown; a?: unknown; b?: unknown };
  return (
    typeof rec.l === 'number' && Number.isFinite(rec.l) && rec.l >= 0 && rec.l <= 100 &&
    typeof rec.a === 'number' && Number.isFinite(rec.a) && rec.a >= -128 && rec.a <= 127 &&
    typeof rec.b === 'number' && Number.isFinite(rec.b) && rec.b >= -128 && rec.b <= 127
  );
};

/**
 * Canonical CMYK tuple independent of object property insertion order.
 *
 * @param cmyk - CMYK value, if present.
 * @returns `[c, m, y, k]` tuple or `null`.
 * @throws This function does not throw.
 */
const canonicalizeCmykTuple = (
  cmyk: CMYKColor | undefined,
): [number | string, number | string, number | string, number | string] | string | null => {
  if (cmyk === undefined) return null;
  if (!isPlainRecord(cmyk)) {
    return `__invalid_cmyk__:${String(cmyk)}`;
  }
  return [
    serializeSignatureNumber(cmyk.c),
    serializeSignatureNumber(cmyk.m),
    serializeSignatureNumber(cmyk.y),
    serializeSignatureNumber(cmyk.k),
  ];
};

/**
 * Canonical alternate-colour tuple independent of object property insertion order.
 *
 * @param alternate - Spot alternate colour specification.
 * @returns Deterministic tuple for the alternate variant, or `null`.
 * @throws This function does not throw.
 */
const canonicalizeAlternateTuple = (alternate: SpotAlternateSpec | undefined): unknown => {
  if (alternate === undefined) return null;
  if (!isPlainRecord(alternate)) {
    return `__invalid_alternate__:${String(alternate)}`;
  }
  if (alternate.model === "cmyk") {
    const tuple = canonicalizeCmykTuple(alternate.cmyk);
    return Array.isArray(tuple) ? ["cmyk", ...tuple] : ["cmyk", tuple ?? [0, 0, 0, 0]];
  }
  if (alternate.model === "lab") {
    if (!isPlainRecord(alternate.lab)) {
      return ["lab", `__invalid_lab__:${String(alternate.lab)}`, canonicalizeCmykTuple(alternate.fallbackCmyk)];
    }
    return [
      "lab",
      serializeSignatureNumber(alternate.lab.l),
      serializeSignatureNumber(alternate.lab.a),
      serializeSignatureNumber(alternate.lab.b),
      canonicalizeCmykTuple(alternate.fallbackCmyk),
    ];
  }
  return ["__unsupported_model__", String((alternate as { model?: unknown }).model)];
};

/**
 * Canonical signature for a `/DeviceN` definition (used for per-page caching).
 * Applies the same option precedence as the builder, normalizes CMYK/Lab object
 * key order, and excludes `/MixingHints` fields in PDF/X-1a mode (where they are
 * not emitted). Solidity keys are sorted for deterministic caching.
 *
 * @param def - DeviceN definition.
 * @param options - Effective `/MixingHints` overrides.
 * @param profile - Target PDF/X profile; `pdfx1a` omits mixing hints from output.
 * @returns Deterministic signature string.
 * @throws This function does not throw.
 */
const deviceNSignature = (
  def: PdfDeviceNDefinition,
  options: PdfMixingHintOptions = {},
  profile: PdfSpotProfile = "pdfx4",
): string => {
  const hints = resolveMixingHints(def, options);
  const rawSolidities = hints.solidities;
  const solidities =
    profile === "pdfx1a" || rawSolidities === undefined
      ? null
      : !isPlainRecord(rawSolidities)
        ? ["__invalid_solidities__", String(rawSolidities)]
        : Object.keys(rawSolidities).length === 0
          ? null
          : Object.keys(rawSolidities)
            .sort()
            .map((name) => [name, serializeSignatureNumber(rawSolidities[name])]);
  const serializedPrintingOrder =
    profile === "pdfx1a"
      ? null
      : hints.printingOrder === undefined
        ? null
        : Array.isArray(hints.printingOrder)
          ? hints.printingOrder.length === 0
            ? null
            : hints.printingOrder
          : ["__invalid_printing_order__", String(hints.printingOrder)];
  const colorantTuple = (c: PdfDeviceNColorantDefinition): unknown[] => {
    if (!isPlainRecord(c)) {
      return ['__invalid_colorant__', String(c)];
    }
    if (profile !== "pdfx1a") {
      if (c.type === "process") {
        const invalidInkTypeTag = isValidOptionalInkType(c.inkType)
          ? null
          : ["__invalid_inkType__", String(c.inkType)];
        return [
          c.name,
          c.type,
          c.solidity === undefined ? null : serializeSignatureNumber(c.solidity),
          invalidInkTypeTag,
        ];
      }
      return [
        c.name,
        c.type,
        canonicalizeAlternateTuple(c.alternate),
        canonicalizeCmykTuple(c.cmyk),
        c.solidity === undefined ? null : serializeSignatureNumber(c.solidity),
        c.inkType === undefined
          ? null
          : isValidOptionalInkType(c.inkType)
            ? c.inkType
            : ["__invalid_inkType__", String(c.inkType)],
      ];
    }
    if (c.type === "spot") {
      let alternateOrCmyk: unknown;
      try {
        alternateOrCmyk = canonicalizeCmykTuple(resolveSpotColorant(c).cmyk);
      } catch {
        alternateOrCmyk = canonicalizeAlternateTuple(c.alternate);
      }
      const hasInvalidAlternate =
        c.alternate !== undefined &&
        (!isPlainRecord(c.alternate) ||
          (c.alternate.model !== "cmyk" && c.alternate.model !== "lab"));
      const invalidAlternateTag = hasInvalidAlternate
        ? ["__invalid_alternate__", canonicalizeAlternateTuple(c.alternate)]
        : null;
      const invalidLabTag =
        c.alternate?.model === "lab" && !isValidLabTuple(c.alternate.lab)
          ? ["__invalid_lab__", canonicalizeAlternateTuple(c.alternate)]
          : null;
      const invalidSolidityTag = isValidOptionalSolidity(c.solidity)
        ? null
        : ["__invalid_solidity__", serializeSignatureNumber(c.solidity)];
      const invalidInkTypeTag = isValidOptionalInkType(c.inkType)
        ? null
        : ["__invalid_inkType__", String(c.inkType)];
      return [
        c.name,
        c.type,
        alternateOrCmyk,
        invalidAlternateTag,
        invalidLabTag,
        invalidSolidityTag,
        invalidInkTypeTag,
      ];
    }
    const invalidSolidityTag = isValidOptionalSolidity(c.solidity)
      ? null
      : ["__invalid_solidity__", serializeSignatureNumber(c.solidity)];
    const invalidInkTypeTag = isValidOptionalInkType(c.inkType)
      ? null
      : ["__invalid_inkType__", String(c.inkType)];
    if (c.type === "process") {
      return [c.name, c.type, invalidSolidityTag, invalidInkTypeTag];
    }
    return [
      c.name,
      c.type,
      canonicalizeAlternateTuple(c.alternate),
      canonicalizeCmykTuple(c.cmyk),
      invalidSolidityTag,
      invalidInkTypeTag,
    ];
  };
  const serializedColorants = Array.isArray(def.colorants)
    ? def.colorants.map(colorantTuple)
    : ['__invalid_colorants__', String(def.colorants)];
  return JSON.stringify([
    serializedColorants,
    serializedPrintingOrder,
    solidities,
  ]);
};

/**
 * Creates a document-scoped colour-space factory that caches `/Separation`
 * definitions by spot name and rejects conflicting re-registrations.
 *
 * @param doc - Target PDF document.
 * @param options - Shared `/MixingHints` options (printing order / solidities).
 * @returns A {@link PdfColorSpaceFactory}.
 * @throws {Error} When the same spot name is registered with a conflicting definition.
 *
 * @example
 * ```ts
 * const factory = createPdfColorSpaceFactory(doc);
 * const ref = factory.getSeparationRef({ spotName: 'PANTONE 185 C', alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } } });
 * ```
 */
export const createPdfColorSpaceFactory = (
  doc: PDFDocument,
  options: PdfMixingHintOptions = {},
): PdfColorSpaceFactory => {
  if (!isPlainRecord(options)) {
    throw new RangeError('PdfColorSpaceFactory options must be a non-null plain object');
  }
  if (options.profile !== undefined && options.profile !== 'pdfx4' && options.profile !== 'pdfx1a') {
    throw new Error(
      `Unsupported PdfSpotProfile "${String(options.profile)}" (expected "pdfx4" or "pdfx1a")`,
    );
  }
  const effectiveProfile: PdfSpotProfile = options.profile ?? 'pdfx4';
  validateMixingHintDefaults(options, effectiveProfile);
  const defaultOptions: PdfMixingHintOptions = Object.freeze({
    ...(options.printingOrder !== undefined && { printingOrder: Object.freeze([...options.printingOrder]) }),
    ...(options.solidities !== undefined && { solidities: Object.freeze(cloneSoliditiesRecord(options.solidities)) }),
    ...(options.profile !== undefined && { profile: options.profile }),
  });
  const profile: PdfSpotProfile = defaultOptions.profile ?? 'pdfx4';
  const separations = new Map<string, { ref: PDFRef; signature: string }>();
  const recordedSolidities = new Map<string, number>();
  const printingOrderAdj = new Map<string, Set<string>>();

  const assertSeparationCompatible = (def: PdfSeparationDefinition): string => {
    if (!isPlainRecord(def)) {
      throw new RangeError('Separation definition must be a non-null plain object');
    }
    validateSpotColorantName(def.spotName, 'Separation');
    validateSpotMetadata(def.solidity, def.inkType, `Separation "${def.spotName}"`);
    assertValidAlternateModel(def.alternate, `Separation "${def.spotName}"`, profile);
    if (def.alternate.model === 'cmyk') {
      validateAlternateCmyk(def.alternate.cmyk, `Separation "${def.spotName}"`);
    } else {
      validateAlternateLab(def.alternate.lab, `Separation "${def.spotName}"`);
    }
    const signature = separationSignature(def, profile);
    const existing = separations.get(def.spotName);
    if (existing !== undefined && existing.signature !== signature) {
      throw new Error(`Conflicting /Separation definition for spot colour "${def.spotName}"`);
    }
    if (profile !== 'pdfx1a' && def.solidity !== undefined) {
      const prevSolidity = recordedSolidities.get(def.spotName);
      if (prevSolidity !== undefined && prevSolidity !== def.solidity) {
        throw new Error(
          `Conflicting solidity value for "${def.spotName}" across /Separation and /MixingHints (ISO 15930-7 §6.4.3.4)`,
        );
      }
    }
    return signature;
  };

  const getSeparationRef = (def: PdfSeparationDefinition): PDFRef => {
    const signature = assertSeparationCompatible(def);
    const existing = separations.get(def.spotName);
    if (existing !== undefined) {
      if (profile !== 'pdfx1a' && def.solidity !== undefined) {
        recordedSolidities.set(def.spotName, def.solidity);
      }
      return existing.ref;
    }
    const array = buildSeparationArray(doc, def);
    const ref = doc.context.register(array);
    separations.set(def.spotName, { ref, signature });
    if (profile !== 'pdfx1a' && def.solidity !== undefined) {
      recordedSolidities.set(def.spotName, def.solidity);
    }
    return ref;
  };

  const getDeviceNArray = (def: PdfDeviceNDefinition): PDFArray => {
    if (!isPlainRecord(def)) {
      throw new RangeError('DeviceN definition must be a non-null plain object');
    }
    if (!Array.isArray(def.colorants) || def.colorants.length === 0) {
      throw new Error('DeviceN colour space must contain at least one colourant');
    }
    if (def.colorants.length > MAX_DEVICE_N_COLORANTS) {
      throw new Error(`DeviceN colour space supports at most ${MAX_DEVICE_N_COLORANTS} colourants`);
    }

    const seen = new Set<string>();
    const weights: Array<readonly [number, number, number, number]> = [];
    const spotColorantDefs: PdfSeparationDefinition[] = [];
    const processColorants: string[] = [];
    const processSolidityDefs: Array<{ name: string; solidity: number }> = [];
    for (const colorant of def.colorants) {
      if (!isPlainRecord(colorant)) {
        throw new Error('DeviceN colorant entry must be a non-null plain object');
      }
      validateSpotColorantName(colorant.name, 'DeviceN');
      if (seen.has(colorant.name)) {
        throw new Error(`DeviceN colorant name "${colorant.name}" must not be duplicated`);
      }
      seen.add(colorant.name);
      if (colorant.type === 'process') {
        const vector = Object.prototype.hasOwnProperty.call(PROCESS_COLORANT_VECTORS, colorant.name)
          ? PROCESS_COLORANT_VECTORS[colorant.name]
          : undefined;
        if (vector === undefined) {
          throw new Error(
            `DeviceN process colourant "${colorant.name}" must be one of Cyan|Magenta|Yellow|Black`,
          );
        }
        validateSpotMetadata(colorant.solidity, colorant.inkType, `DeviceN process colorant "${colorant.name}"`);
        if (profile !== 'pdfx1a' && colorant.solidity !== undefined) {
          processSolidityDefs.push({ name: colorant.name, solidity: colorant.solidity });
        }
        processColorants.push(colorant.name);
        weights.push(vector);
        continue;
      }
      if (colorant.type !== 'spot') {
        throw new Error(
          `DeviceN colourant "${colorant.name}" has invalid type "${String(colorant.type)}" (expected "process" or "spot")`,
        );
      }
      if (isProcessColorantName(colorant.name)) {
        throw new Error(
          `DeviceN spot colorant name "${colorant.name}" is a reserved process colorant (ISO 32000-1 §8.6.6.5)`,
        );
      }
      const resolved = resolveSpotColorant(colorant);
      validateSpotMetadata(colorant.solidity, colorant.inkType, `DeviceN colorant "${colorant.name}"`);
      validateAlternateCmyk(resolved.cmyk, `DeviceN colorant "${colorant.name}"`);
      if (resolved.alternate.model === 'lab') {
        validateAlternateLab(resolved.alternate.lab, `DeviceN colorant "${colorant.name}"`);
      }
      const { c, m, y, k } = resolved.cmyk;
      weights.push([c / 255, m / 255, y / 255, k / 255]);
      const colorantAlternate: SpotAlternateSpec =
        profile === 'pdfx1a'
          ? { model: 'cmyk', cmyk: resolved.cmyk }
          : resolved.alternate;
      spotColorantDefs.push({
        spotName: colorant.name,
        alternate: colorantAlternate,
        ...(profile !== 'pdfx1a' && colorant.solidity !== undefined
          ? { solidity: colorant.solidity }
          : {}),
        ...(profile !== 'pdfx1a' && colorant.inkType !== undefined
          ? { inkType: colorant.inkType }
          : {}),
      });
    }

    const hasProcess = processColorants.length > 0;
    const ps = buildDeviceNTintTransformPs(weights);

    // Pre-validate all PDF/X-4 MixingHints BEFORE registering tintStream or any
    // /Separation ref so failed calls never leave orphan objects or partial state (W2-M3).
    const pendingEdges: Array<[string, string]> = [];
    const pendingSolidities: Array<[string, number]> = [];
    const pendingProcessSolidities: Array<[string, number]> = [];
    let resolvedMixingHints: {
      hasOrder: boolean;
      hasSolidities: boolean;
      printingOrder: readonly string[] | undefined;
      solidities: Record<string, number> | undefined;
    } | undefined;
    if (profile !== 'pdfx1a') {
      const { printingOrder, solidities } = resolveMixingHints(def, defaultOptions);
      if (printingOrder !== undefined && !Array.isArray(printingOrder)) {
        throw new RangeError('DeviceN MixingHints /PrintingOrder must be an array');
      }
      if (solidities !== undefined && !isPlainRecord(solidities)) {
        throw new RangeError('DeviceN MixingHints /Solidities must be a non-null plain object');
      }
      const hasOrder = printingOrder !== undefined && printingOrder.length > 0;
      const explicitSolidities = solidities ?? {};
      const hasExplicitSolidities = Object.keys(explicitSolidities).length > 0;
      const mergedSolidities = cloneSoliditiesRecord(explicitSolidities);
      const colorantSolidities: Array<{ name: string; solidity: number }> = [
        ...spotColorantDefs
          .filter((d): d is PdfSeparationDefinition & { solidity: number } => d.solidity !== undefined)
          .map((d) => ({ name: d.spotName, solidity: d.solidity })),
        ...processSolidityDefs,
      ];
      for (const { name, solidity } of colorantSolidities) {
        const hasExplicitKey = Object.prototype.hasOwnProperty.call(explicitSolidities, name);
        const explicit = hasExplicitKey ? explicitSolidities[name] : undefined;
        if (hasExplicitKey && explicit !== solidity) {
          throw new RangeError(
            `Conflicting solidity for DeviceN colorant "${name}": colorant.solidity=${solidity} vs solidities[${name}]=${String(explicit)}`,
          );
        }
        if (hasOrder && !hasExplicitKey) {
          mergedSolidities[name] = solidity;
        }
      }
      if (hasOrder || hasExplicitSolidities) {
        for (const { name, solidity } of processSolidityDefs) {
          const prev = recordedSolidities.get(name);
          if (prev !== undefined && prev !== solidity) {
            throw new Error(
              `Conflicting /Solidities value for "${name}" across DeviceN MixingHints (ISO 15930-7 §6.4.3.4)`,
            );
          }
          pendingProcessSolidities.push([name, solidity]);
        }
      }
      const hasSolidities = hasExplicitSolidities || (hasOrder && Object.keys(mergedSolidities).length > 0);
      if (hasOrder) {
        const seenOrder = new Set<string>();
        for (const name of printingOrder) {
          validateSpotColorantName(name, 'DeviceN PrintingOrder');
          if (seenOrder.has(name)) {
            throw new Error(`DeviceN MixingHints /PrintingOrder contains duplicate colorant "${name}"`);
          }
          seenOrder.add(name);
        }
        for (const c of def.colorants) {
          if (!seenOrder.has(c.name)) {
            throw new Error(
              'DeviceN MixingHints /PrintingOrder must include every colorant in DeviceN names array (ISO 32000-1 Table 73)',
            );
          }
        }
        // Adding a simple path P = (v_0 -> ... -> v_{k-1}) to a DAG G creates a cycle
        // if and only if some 0 <= i < j < k already has a directed path v_j ~> v_i in G
        // (ISO 15930-7 §6.4.3.4).
        for (let i = 0; i < printingOrder.length; i += 1) {
          const u = printingOrder[i]!;
          for (let j = i + 1; j < printingOrder.length; j += 1) {
            const v = printingOrder[j]!;
            if (hasDirectedPath(printingOrderAdj, v, u)) {
              throw new Error(
                'Conflicting /PrintingOrder across DeviceN MixingHints in the same PDF/X-4 document (ISO 15930-7 §6.4.3.4)',
              );
            }
          }
          if (i + 1 < printingOrder.length) {
            pendingEdges.push([u, printingOrder[i + 1]!]);
          }
        }
      }
      if (hasSolidities) {
        for (const [name, value] of Object.entries(mergedSolidities)) {
          validateSpotColorantName(name, 'DeviceN Solidities');
          if (!Number.isFinite(value) || value < 0 || value > 1) {
            throw new RangeError(
              `Invalid DeviceN solidity for "${name}": ${String(value)} (expected finite number in [0, 1])`,
            );
          }
          const prev = recordedSolidities.get(name);
          if (prev !== undefined && prev !== value) {
            throw new Error(
              `Conflicting /Solidities value for "${name}" across DeviceN MixingHints (ISO 15930-7 §6.4.3.4)`,
            );
          }
          pendingSolidities.push([name, value]);
        }
        if (!hasOrder && hasExplicitSolidities) {
          throw new Error(
            'DeviceN MixingHints /Solidities requires /PrintingOrder (ISO 32000-1 Table 73)',
          );
        }
      }
      resolvedMixingHints = { hasOrder, hasSolidities, printingOrder, solidities: hasSolidities ? mergedSolidities : solidities };
    }

    // Pre-validate every spot /Separation compatibility BEFORE registering tintStream or
    // earlier /Separation refs so conflicts never leave orphan objects (WU-P18-06 / W3-M4).
    for (const spotDef of spotColorantDefs) {
      assertSeparationCompatible(spotDef);
    }

    const domain: number[] = [];
    for (let i = 0; i < def.colorants.length; i += 1) domain.push(0, 1);
    const tintStream = doc.context.stream(ps, {
      FunctionType: 4,
      Domain: domain,
      Range: [0, 1, 0, 1, 0, 1, 0, 1],
    });
    const tintRef = doc.context.register(tintStream);

    const attributesDict = PDFDict.withContext(doc.context);
    if (spotColorantDefs.length > 0) {
      const colorantsDict = PDFDict.withContext(doc.context);
      for (const spotDef of spotColorantDefs) {
        colorantsDict.set(PDFName.of(encodePdfSpotName(spotDef.spotName)), getSeparationRef(spotDef));
      }
      attributesDict.set(PDFName.of('Colorants'), colorantsDict);
    }
    if (profile !== 'pdfx1a' && resolvedMixingHints !== undefined) {
      const { hasOrder, hasSolidities, printingOrder } = resolvedMixingHints;
      const needsNChannel = hasProcess || hasOrder || hasSolidities;
      attributesDict.set(PDFName.of('Subtype'), PDFName.of(needsNChannel ? 'NChannel' : 'DeviceN'));
      if (hasProcess) {
        const processDict = PDFDict.withContext(doc.context);
        processDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
        // ISO 32000-1 Table 72: always emit all four canonical CMYK component names in order.
        processDict.set(
          PDFName.of('Components'),
          doc.context.obj(CANONICAL_CMYK_COMPONENTS.map((name) => PDFName.of(name))),
        );
        attributesDict.set(PDFName.of('Process'), processDict);
      }

      if (hasOrder || hasSolidities) {
        const mixingHints = PDFDict.withContext(doc.context);
        if (hasOrder && printingOrder !== undefined) {
          mixingHints.set(
            PDFName.of('PrintingOrder'),
            doc.context.obj(printingOrder.map((name) => PDFName.of(encodePdfSpotName(name)))),
          );
        }
        if (hasSolidities) {
          const soliditiesDict = PDFDict.withContext(doc.context);
          for (const [name, value] of pendingSolidities) {
            soliditiesDict.set(PDFName.of(encodePdfSpotName(name)), doc.context.obj(value));
          }
          mixingHints.set(PDFName.of('Solidities'), soliditiesDict);
        }
        // Commit document-wide MixingHints state atomically after all validation & object creation.
        for (const [u, v] of pendingEdges) {
          let neighbors = printingOrderAdj.get(u);
          if (!neighbors) {
            neighbors = new Set<string>();
            printingOrderAdj.set(u, neighbors);
          }
          neighbors.add(v);
        }
        for (const [name, value] of pendingSolidities) {
          recordedSolidities.set(name, value);
        }
        for (const [name, value] of pendingProcessSolidities) {
          recordedSolidities.set(name, value);
        }
        attributesDict.set(PDFName.of('MixingHints'), mixingHints);
      }
    }

    const colorantNames = doc.context.obj(
      def.colorants.map((c) => PDFName.of(encodePdfSpotName(c.name))),
    );
    // ISO 32000-1 §8.6.6.5: the Attributes dictionary is optional. In
    // PDF/X-1a mode a process-only (or otherwise attribute-free) DeviceN space
    // must omit the empty fifth element instead of emitting `<< >>`.
    if (profile === 'pdfx1a' && attributesDict.entries().length === 0) {
      return doc.context.obj(['DeviceN', colorantNames, 'DeviceCMYK', tintRef]);
    }
    return doc.context.obj([
      'DeviceN',
      colorantNames,
      'DeviceCMYK',
      tintRef,
      attributesDict,
    ]);
  };

  return { getSeparationRef, getDeviceNArray, defaultOptions };
};

/**
 * Returns (or creates) a page-local `/Resources` dictionary, copying inherited
 * parent resources instead of mutating the shared dictionary.
 *
 * @param page - Target PDF page.
 * @returns The page-local `/Resources` dictionary.
 * @throws This function does not throw.
 */
const clonePdfDictShallow = (doc: PDFDocument, source: PDFDict): PDFDict => {
  const cloned = PDFDict.withContext(doc.context);
  for (const [key, value] of source.entries()) {
    cloned.set(key, value);
  }
  return cloned;
};

const getOrCreateLocalResources = (page: PDFPage): PDFDict => {
  const own = page.node.get(PDFName.Resources);
  if (own !== undefined) {
    const resolved = page.doc.context.lookup(own, PDFDict);
    if (!(own instanceof PDFRef)) {
      return resolved;
    }
    // 간접 PDFRef는 다른 페이지와 공유될 수 있으므로 페이지 로컬 직접 PDFDict로 복제한다.
    const fresh = clonePdfDictShallow(page.doc, resolved);
    const sharedCs = resolved.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
    if (sharedCs !== undefined) {
      fresh.set(PDFName.of('ColorSpace'), clonePdfDictShallow(page.doc, sharedCs));
    }
    page.node.set(PDFName.Resources, fresh);
    return fresh;
  }
  const inherited = page.node.Resources();
  const fresh = PDFDict.withContext(page.doc.context);
  if (inherited !== undefined) {
    for (const [key, value] of inherited.entries()) fresh.set(key, value);
    const inheritedCs = inherited.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
    if (inheritedCs !== undefined) {
      fresh.set(PDFName.of('ColorSpace'), clonePdfDictShallow(page.doc, inheritedCs));
    }
  }
  page.node.set(PDFName.Resources, fresh);
  return fresh;
};

/**
 * Creates a page-local colour-space registry that attaches `/Separation` and
 * `/DeviceN` spaces to the page `/Resources /ColorSpace` dictionary.
 *
 * @param page - Target PDF page.
 * @param options - Shared `/MixingHints` options (printing order / solidities).
 * @returns A {@link PdfColorSpaceRegistry}.
 * @throws {Error} When a conflicting spot definition is registered (see factory).
 *
 * @example
 * ```ts
 * const registry = createPdfColorSpaceRegistry(page);
 * const csKey = registry.registerSeparation({ spotName: 'SpotGold', alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } } });
 * ```
 */
export const createPdfColorSpaceRegistry = (
  page: PDFPage,
  options: PdfColorSpaceRegistryOptions = {},
): PdfColorSpaceRegistry => {
  if (!isPlainRecord(options)) {
    throw new RangeError('PdfColorSpaceRegistry options must be a non-null plain object');
  }
  if (options.profile !== undefined && options.profile !== 'pdfx4' && options.profile !== 'pdfx1a') {
    throw new Error(
      `Unsupported PdfSpotProfile "${String(options.profile)}" (expected "pdfx4" or "pdfx1a")`,
    );
  }
  if (options.factory !== undefined && options.profile !== undefined) {
    const factoryProfile: PdfSpotProfile = options.factory.defaultOptions.profile ?? 'pdfx4';
    if (options.profile !== factoryProfile) {
      throw new Error(
        `PdfColorSpaceRegistry profile "${options.profile}" does not match shared factory profile "${factoryProfile}"`,
      );
    }
  }
  const effectiveRegistryProfile: PdfSpotProfile =
    options.profile ?? options.factory?.defaultOptions.profile ?? 'pdfx4';
  validateMixingHintDefaults(options, effectiveRegistryProfile);
  const frozenRegistryPrintingOrder: readonly string[] | undefined =
    options.printingOrder !== undefined ? Object.freeze([...options.printingOrder]) : undefined;
  const frozenRegistrySolidities: Readonly<Record<string, number>> | undefined =
    options.solidities !== undefined ? Object.freeze(cloneSoliditiesRecord(options.solidities)) : undefined;

  const factory = options.factory ?? createPdfColorSpaceFactory(page.doc, {
    ...(frozenRegistryPrintingOrder !== undefined && { printingOrder: frozenRegistryPrintingOrder }),
    ...(frozenRegistrySolidities !== undefined && { solidities: frozenRegistrySolidities }),
    ...(options.profile !== undefined && { profile: options.profile }),
  });
  const separationKeys = new Map<string, PDFName>();
  const deviceNKeys = new Map<string, PDFName>();
  const registryProfile: PdfSpotProfile = factory.defaultOptions.profile ?? "pdfx4";

  const getColorSpaceDict = (): PDFDict => {
    const resources = getOrCreateLocalResources(page);
    const rawCs = resources.get(PDFName.of('ColorSpace'));
    if (rawCs instanceof PDFDict) {
      return rawCs;
    }
    if (rawCs !== undefined) {
      const resolved = page.doc.context.lookupMaybe(rawCs, PDFDict);
      if (resolved !== undefined) {
        const cloned = clonePdfDictShallow(page.doc, resolved);
        resources.set(PDFName.of('ColorSpace'), cloned);
        return cloned;
      }
    }
    const fresh = PDFDict.withContext(page.doc.context);
    resources.set(PDFName.of('ColorSpace'), fresh);
    return fresh;
  };

  const registerSeparation = (def: PdfSeparationDefinition): PDFName => {
    if (!isPlainRecord(def)) {
      throw new RangeError('Separation definition must be a non-null plain object');
    }
    const cached = separationKeys.get(def.spotName);
    if (cached !== undefined) {
      factory.getSeparationRef(def);
      return cached;
    }
    const ref = factory.getSeparationRef(def);
    const csDict = getColorSpaceDict();
    const key = csDict.uniqueKey('CS');
    csDict.set(key, ref);
    separationKeys.set(def.spotName, key);
    return key;
  };

  const registerDeviceN = (def: PdfDeviceNDefinition): PDFName => {
    if (!isPlainRecord(def)) {
      throw new RangeError('DeviceN definition must be a non-null plain object');
    }
    const printingOrder =
      def.printingOrder !== undefined
        ? def.printingOrder
        : frozenRegistryPrintingOrder !== undefined
          ? frozenRegistryPrintingOrder
          : factory.defaultOptions.printingOrder;
    const solidities =
      def.solidities !== undefined
        ? def.solidities
        : frozenRegistrySolidities !== undefined
          ? frozenRegistrySolidities
          : factory.defaultOptions.solidities;
    const normalizedDef: PdfDeviceNDefinition = {
      colorants: def.colorants,
      ...(printingOrder !== undefined && { printingOrder }),
      ...(solidities !== undefined && { solidities }),
    };
    const signature = deviceNSignature(normalizedDef, {}, registryProfile);
    const cached = deviceNKeys.get(signature);
    if (cached !== undefined) return cached;
    const array = factory.getDeviceNArray(normalizedDef);
    const ref = page.doc.context.register(array);
    const csDict = getColorSpaceDict();
    const key = csDict.uniqueKey('CS');
    csDict.set(key, ref);
    deviceNKeys.set(signature, key);
    return key;
  };

  const registerRegistration = (): PDFName =>
    registerSeparation({
      spotName: 'All',
      alternate: { model: 'cmyk', cmyk: REGISTRATION_CMYK },
    });

  return { page, profile: registryProfile, registerSeparation, registerDeviceN, registerRegistration };
};
