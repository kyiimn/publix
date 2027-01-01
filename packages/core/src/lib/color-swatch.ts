/**
 * Spot-color swatch model shared across packages.
 *
 * This module is the single source of truth for the Phase 0 swatch data
 * contract (`LabColor`, `CMYKColor`, `BaseColorSwatch`, `TintColorSwatch`,
 * `MixedInkColorSwatch`, `PrintColorSpec`, `InkManagerConfig`, …), the
 * reserved PDF/system swatch names, and the serialization normalizers used to
 * keep legacy CMYK documents byte-identical (SC-D1 / I1).
 *
 * @module lib/color-swatch
 */

/** CIE L*a*b* color (D50 white point, ICC PCS encoding). */
export type LabColor = {
  /** Lightness, 0–100. */
  l: number;
  /** a* axis, -128–127 (green–red). */
  a: number;
  /** b* axis, -128–127 (blue–yellow). */
  b: number;
};

/** CMYK color using a continuous finite 0–255 scale (typically integer bytes) used by the layout engine and PDF renderer. */
export type CMYKColor = {
  /** Cyan channel, 0–255 (finite number, typically integer byte). */
  c: number;
  /** Magenta channel, 0–255 (finite number, typically integer byte). */
  m: number;
  /** Yellow channel, 0–255 (finite number, typically integer byte). */
  y: number;
  /** Key/black channel, 0–255 (finite number, typically integer byte). */
  k: number;
};

/** Provenance reference to an Adobe Color Book entry. */
export type ColorBookRef = {
  /** Adobe Color Book identifier (`bookId` in the `.acb` header). */
  bookId: string;
  /** Display name of the color book. */
  bookName: string;
  /** Color code from the `.acb` record (trimmed 6-byte code). */
  code: string;
  /** `.acb` file format version that supplied the entry. */
  acbVersion?: number;
};

/** PDF ink type (`/MixingHints` `/InkType` semantics). */
export type InkType = 'normal' | 'opaque' | 'opaque-ignore' | 'transparent';

/** Reserved system swatch role (SC-D6). */
export type SystemSwatchRole = 'none' | 'paper' | 'black' | 'registration';

type BaseColorSwatchCommon = {
  kind: 'base';
  colorType: 'process' | 'spot';
  /** PDF `/Separation` plate name; required for spot swatches (defaults to the swatch key when omitted). */
  spotName?: string;
  systemRole?: SystemSwatchRole;
  inkType?: InkType;
  /** 0.0–1.0 (PDF `/MixingHints` `/Solidities`). */
  solidity?: number;
  bookRef?: ColorBookRef;
  /** True when the spot ink was collected from a placed external link (PDF/EPS/PSD/TIFF). */
  linkedExternal?: boolean;
  description?: string;
};

/** Base swatch: process or spot, CMYK or Lab source model. */
export type BaseColorSwatch =
  | (BaseColorSwatchCommon & {
      colorModel: 'cmyk';
      /** 0–255. Source when `colorModel === 'cmyk'`. */
      cmyk: CMYKColor;
      lab?: LabColor;
    })
  | (BaseColorSwatchCommon & {
      colorModel: 'lab';
      /** D50 Lab; source when `colorModel === 'lab'`. */
      lab: LabColor;
      /** Optional ICC/fallback CMYK cache when `colorModel === 'lab'`. */
      cmyk?: CMYKColor;
    });

/** Tint swatch: a percentage of a single base swatch (no nested tints). */
export type TintColorSwatch = {
  kind: 'tint';
  /** Base swatch key; base/tint nesting is forbidden (InDesign standard). */
  parentName: string;
  /** Tint percentage, 0–100. */
  tint: number;
  description?: string;
};

/** Single colorant component of a mixed-ink (DeviceN) swatch. */
export type MixedInkComponent = {
  /** `'Cyan'|'Magenta'|'Yellow'|'Black'` or a spot `BaseColorSwatch` key. */
  name: string;
  type: 'process' | 'spot';
  /** Component tint percentage, 0–100. */
  tint: number;
};

/** Mixed-ink (DeviceN) swatch. */
export type MixedInkColorSwatch = {
  kind: 'mixed-ink';
  /** 1–16 components, at least one spot and no duplicate names. */
  components: MixedInkComponent[];
  groupId?: string;
  description?: string;
};

/** Mixed Ink Group definition for generating families of mixed-ink swatches. */
export type MixedInkGroupDef = {
  id: string;
  name: string;
  inks: Array<{
    name: string;
    type: 'process' | 'spot';
    initialPct: number;
    repeat: number;
    incrementPct: number;
  }>;
};

/**
 * Any entry in a document color set.
 *
 * Legacy documents store plain `{ c, m, y, k }` (`CMYKColor`); new entries use
 * the discriminated swatch objects.
 */
export type ColorSwatchEntry =
  | CMYKColor
  | BaseColorSwatch
  | TintColorSwatch
  | MixedInkColorSwatch;

/** Named swatch collection stored on a document. */
export type CMYKColorSet = Record<string, ColorSwatchEntry>;

/** Alternate color space used to describe a spot ink in output. */
export type SpotAlternateSpec =
  | { model: 'cmyk'; cmyk: CMYKColor }
  | { model: 'lab'; lab: LabColor; fallbackCmyk?: CMYKColor };

/** Resolved output color spec emitted to the PDF renderer (SC-D14-safe for gradient stops). */
export type PrintColorSpec =
  | { kind: 'none' }
  | { kind: 'paper' }
  | {
      kind: 'process';
      cmyk: CMYKColor;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    }
  | {
      kind: 'registration';
      /** 0–100 */
      tint: number;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    }
  | {
      kind: 'spot';
      spotName: string;
      /** 0–100 */
      tint: number;
      alternate: SpotAlternateSpec;
      inkType?: InkType;
      solidity?: number;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    }
  | {
      kind: 'devicen';
      colorants: Array<{
        /** `'Cyan'|'Magenta'|'Yellow'|'Black'` or a spot name. */
        name: string;
        type: 'process' | 'spot';
        /** 0–100 */
        tint: number;
        alternate?: SpotAlternateSpec;
        solidity?: number;
      }>;
      overprint?: boolean;
      overprintMode?: 0 | 1;
    };

/** Per-ink Ink Manager override. */
export type SpotInkOverride = {
  convertToProcess?: boolean;
  aliasTo?: string;
  printingOrder?: number;
  inkType?: InkType;
  solidity?: number;
};

/** Document-level Ink Manager configuration (SC-D8). */
export type InkManagerConfig = {
  allSpotsToProcess?: boolean;
  useStandardLabValues?: boolean;
  inks?: Record<string, SpotInkOverride>;
  /** Automatic 100% `[Black]` overprint (default true). */
  overprintBlack100?: boolean;
  /** Default Overprint Mode (default 1 = non-zero overprint mode). */
  defaultOverprintMode?: 0 | 1;
};

/** Spot ink metadata collected from a placed external artwork link. */
export type PlacedSpotInkInfo = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  sourceFormat: 'pdf' | 'eps' | 'ai' | 'psd' | 'tiff';
};

/** `[None]` swatch name — drawing operations are omitted. */
export const SYSTEM_SWATCH_NONE = '[None]';
/** `[Paper]` swatch name — paper white (0% ink, knockout). */
export const SYSTEM_SWATCH_PAPER = '[Paper]';
/** `[Black]` swatch name — process K=100% and automatic overprint target. */
export const SYSTEM_SWATCH_BLACK = '[Black]';
/** `[Registration]` swatch name — PDF `/Separation /All`. */
export const SYSTEM_SWATCH_REGISTRATION = '[Registration]';

/** The four reserved system swatch names. */
export const SYSTEM_SWATCH_NAMES: ReadonlySet<string> = new Set([
  SYSTEM_SWATCH_NONE,
  SYSTEM_SWATCH_PAPER,
  SYSTEM_SWATCH_BLACK,
  SYSTEM_SWATCH_REGISTRATION,
]);

/** Reserved PDF spot colorant names (`/All`, `/None`). */
export const PDF_RESERVED_SPOT_NAMES: ReadonlySet<string> = new Set(['All', 'None']);

/** Canonical PDF process colorant order for `/DeviceN /Process /Components`. */
export const PDF_PROCESS_COLORANT_ORDER = ['Cyan', 'Magenta', 'Yellow', 'Black'] as const;

/** PDF process colorant names (`/DeviceN` colorant names for CMYK). */
export const PDF_PROCESS_COLORANT_NAMES: ReadonlySet<string> = new Set(PDF_PROCESS_COLORANT_ORDER);

/**
 * Maximum internal byte length of a PDF Name object per ISO 32000-1:2008
 * §7.3.5 and Annex C.2 Table C.1 ("The limit applies to the number of
 * characters in the name's internal representation. For example, `/A#20B`
 * has three characters, not six.").
 */
export const MAX_PDF_NAME_BYTES = 127;

/**
 * @deprecated Use {@link MAX_PDF_NAME_BYTES}. Retained as an alias for
 * backward compatibility; ISO 32000-1 §7.3.5 limits the decoded internal
 * representation (127 bytes), not the `#XX`-escaped token length.
 */
export const MAX_PDF_NAME_ENCODED_BYTES = MAX_PDF_NAME_BYTES;

/** Prototype-pollution keys forbidden as swatch identifiers or references. */
export const FORBIDDEN_SWATCH_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

// Note (W2-L2): Remaining ISO 32000-1 Table 2 delimiters `( ) < > [ ] { } %` and
// internal spaces are intentionally allowed here and escaped as `#XX` by
// `encodePdfSpotName` when serialized to a PDF Name token.
export const INVALID_SPOT_NAME_CHAR_RE = /[\x00-\x1F\x7F/#]/;

const UTF8_ENCODER = new TextEncoder();

const RESERVED_SPOT_NAMES_LOWER: ReadonlySet<string> = new Set(
  [...PDF_RESERVED_SPOT_NAMES].map((name) => name.toLowerCase()),
);
const PROCESS_COLORANT_NAMES_LOWER: ReadonlySet<string> = new Set(
  [...PDF_PROCESS_COLORANT_NAMES].map((name) => name.toLowerCase()),
);

/** Returns `true` when `name` matches a reserved PDF or process colorant name (case-insensitive). */
export const isReservedSpotNameInsensitive = (name: string): boolean => {
  const lower = name.trim().toLowerCase();
  return RESERVED_SPOT_NAMES_LOWER.has(lower) || PROCESS_COLORANT_NAMES_LOWER.has(lower);
};

/**
 * Returns `true` when `value` contains an unpaired (lone) UTF-16 surrogate
 * code unit (`0xD800`–`0xDFFF`). Lone surrogates cannot be encoded as valid
 * RFC 3629 UTF-8 (ISO 15930-7 §6.6).
 *
 * @param value - Candidate string.
 * @returns `true` if any lone high or low surrogate is present.
 * @throws This function does not throw.
 */
export const hasLoneUtf16Surrogate = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      } else {
        return true;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
};

/**
 * Computes the internal UTF-8 byte length of a PDF Name per ISO 32000-1:2008
 * §7.3.5 and Annex C.2 Table C.1 (the decoded internal representation before
 * `#XX` token escaping).
 *
 * @param rawName - Unescaped spot/colorant name.
 * @returns UTF-8 byte length of the internal representation.
 * @throws This function does not throw.
 */
export const getPdfNameInternalByteLength = (rawName: string): number =>
  UTF8_ENCODER.encode(rawName).byteLength;

/**
 * Computes the exact ASCII byte length of a string after ISO 32000-1 §7.3.5
 * `#XX` escaping (matching `encodePdfSpotName` in `@publix/imaging`).
 * Use {@link getPdfNameInternalByteLength} for ISO 32000-1 127-byte name limit checks.
 */
export const getEncodedPdfNameByteLength = (rawName: string): number => {
  const bytes = UTF8_ENCODER.encode(rawName);
  let total = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    const needsEscape = b < 0x21 || b > 0x7e || PDF_NAME_DELIMITER_BYTES.has(b);
    total += needsEscape ? 3 : 1;
  }
  return total;
};

/**
 * Validates whether a string is a legal, non-reserved PDF spot plate / ink name.
 *
 * Blocks empty/whitespace/padded strings, prototype-pollution keys, `'default'`,
 * system swatches, PDF reserved/process colorant names (case-insensitive),
 * control characters, lone UTF-16 surrogates, PDF Name delimiters (`/` and `#`),
 * and strings whose ISO 32000-1 §7.3.5 internal UTF-8 byte length exceeds 127 bytes.
 */
/** Canonical comparison key for case- and Unicode-normalization-insensitive spot plate collision detection. */
export const normalizeSpotPlateKey = (name: string): string =>
  name.normalize('NFC').trim().toLowerCase();

export const isValidSpotPlateName = (name: string): boolean => {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed.length === 0 || name !== trimmed) return false;
  if (FORBIDDEN_SWATCH_KEYS.has(name) || name === 'default') return false;
  if (FORBIDDEN_ALIAS_TARGETS.has(name) || SYSTEM_SWATCH_NAMES.has(name)) return false;
  if (INVALID_SPOT_NAME_CHAR_RE.test(name) || hasLoneUtf16Surrogate(name)) return false;
  if (getPdfNameInternalByteLength(name) > MAX_PDF_NAME_BYTES) return false;
  return !isReservedSpotNameInsensitive(trimmed);
};

/** Returns `true` when `value` contains ASCII control characters (`0x00`–`0x1F`, `0x7F`). */
export const hasControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

/** Returns `true` when `value` is a non-empty, unpadded, valid UTF-16 string without control characters. */
export const isValidBookRefText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value === value.trim() &&
  !hasControlChar(value) &&
  !hasLoneUtf16Surrogate(value);

const ALLOWED_LEGACY_CMYK_KEYS: ReadonlySet<string> = new Set(['c', 'm', 'y', 'k']);

/**
 * Returns `true` when `record` contains only legacy CMYK channel keys (`c`, `m`, `y`, `k`)
 * plus an optional `kind` property whose value is `undefined`.
 */
export const hasOnlyAllowedLegacyKeys = (
  record: Record<string, unknown>,
  kindValue?: unknown,
  hasKindSnapshot = false,
): boolean => {
  const resolvedKind = hasKindSnapshot
    ? kindValue
    : 'kind' in record
      ? record.kind
      : undefined;
  if (resolvedKind !== undefined) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(record)) {
    if (key === 'kind') continue;
    if (!ALLOWED_LEGACY_CMYK_KEYS.has(key)) return false;
    if (!Object.prototype.propertyIsEnumerable.call(record, key)) return false;
  }
  return true;
};

export const isValidIdentifierString = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value === value.trim() &&
  value !== 'default' &&
  !FORBIDDEN_SWATCH_KEYS.has(value) &&
  !hasControlChar(value) &&
  !hasLoneUtf16Surrogate(value);

/** ISO 32000-1 Table 2 delimiter bytes (plus `#`) that must be `#XX`-escaped in PDF Names. */
export const PDF_NAME_DELIMITER_BYTES: ReadonlySet<number> = new Set([
  0x23, // '#'
  0x25, // '%'
  0x28, // '('
  0x29, // ')'
  0x2f, // '/'
  0x3c, // '<'
  0x3e, // '>'
  0x5b, // '['
  0x5d, // ']'
  0x7b, // '{'
  0x7d, // '}'
]);

/** Maximum colorant channels allowed in a DeviceN / mixed-ink swatch. */
export const MAX_DEVICEN_CHANNELS = 16;

/** Ink Manager `aliasTo` targets that are reserved system swatches or PDF reserved spot names. */
export const FORBIDDEN_ALIAS_TARGETS: ReadonlySet<string> = new Set<string>([
  SYSTEM_SWATCH_NONE,
  SYSTEM_SWATCH_PAPER,
  SYSTEM_SWATCH_REGISTRATION,
  SYSTEM_SWATCH_BLACK,
  ...Array.from(PDF_RESERVED_SPOT_NAMES),
]);

const ALLOWED_BASE_SWATCH_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'colorType',
  'colorModel',
  'cmyk',
  'lab',
  'spotName',
  'systemRole',
  'inkType',
  'solidity',
  'bookRef',
  'description',
  'linkedExternal',
]);

/**
 * Returns `true` when `value` is a non-null plain object whose prototype is
 * `Object.prototype` or `null` (rejects arrays, `Date`, `Map`, `Set`,
 * `RegExp`, and custom-prototype instances).
 */
export const isPlainObjectRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Type guard distinguishing a legacy plain CMYK entry (`{ c, m, y, k }`)
 * from the discriminated swatch objects introduced for spot colors.
 *
 * @param entry - Color swatch entry to test.
 * @returns `true` when the entry is a legacy `CMYKColor`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isLegacyCmykColor({ c: 0, m: 255, y: 255, k: 0 }); // true
 * isLegacyCmykColor({ kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 0 } }); // false
 * ```
 */
export const isLegacyCmykColor = (entry: ColorSwatchEntry): entry is CMYKColor => {
  if (!isPlainObjectRecord(entry)) {
    return false;
  }
  const kindVal: unknown = 'kind' in entry ? entry.kind : undefined;
  if (kindVal !== undefined) {
    return false;
  }
  if (!hasOnlyAllowedLegacyKeys(entry, kindVal, true)) {
    return false;
  }
  const candidate = entry as Partial<CMYKColor>;
  return (
    isValidCmykByte(candidate.c) &&
    isValidCmykByte(candidate.m) &&
    isValidCmykByte(candidate.y) &&
    isValidCmykByte(candidate.k)
  );
};

/** Normalizes IEEE 754 negative zero (`-0`) to `+0`. */
const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

const MAX_CLONE_DEPTH = 32;

/**
 * Returns a defensive deep clone of a discriminated swatch entry so caller
 * mutations cannot leak back into the source object (Patch 58 A-10 parity with
 * `@publix/layout-element` `cloneSwatchSnapshot`).
 * Accessor descriptors are copied via `Object.getOwnPropertyDescriptor` without
 * re-invoking getters (preserving the single-read `entry.kind` contract).
 */
const cloneDiscriminatedSwatch = (
  value: unknown,
  seen: WeakMap<object, unknown> = new WeakMap(),
  depth = 0,
  materializedKind?: unknown,
): unknown => {
  if (value === null || typeof value !== 'object' || depth > MAX_CLONE_DEPTH) return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    const preserveLength = value.length <= 10_000;
    const arr: unknown[] = preserveLength ? new Array<unknown>(value.length) : [];
    seen.set(value, arr);
    for (const key of keys) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || String(idx) !== key) continue;
      let elem: unknown;
      try {
        elem = value[idx];
      } catch {
        continue;
      }
      const cloned = cloneDiscriminatedSwatch(elem, seen, depth + 1);
      if (preserveLength) {
        arr[idx] = cloned;
      } else {
        arr.push(cloned);
      }
    }
    return arr;
  }
  if (isPlainObjectRecord(value)) {
    const out: Record<string, unknown> = Object.create(Object.getPrototypeOf(value));
    seen.set(value, out);
    let propNames: string[];
    try {
      propNames = Object.getOwnPropertyNames(value);
    } catch {
      return out;
    }
    for (const pk of propNames) {
      if (FORBIDDEN_SWATCH_KEYS.has(pk)) continue;
      let desc: PropertyDescriptor | undefined;
      try {
        desc = Object.getOwnPropertyDescriptor(value, pk);
      } catch {
        continue;
      }
      if (!desc) continue;
      if (depth === 0 && pk === 'kind' && materializedKind !== undefined && !('value' in desc)) {
        Object.defineProperty(out, pk, {
          enumerable: desc.enumerable ?? true,
          writable: true,
          configurable: true,
          value: materializedKind,
        });
      } else if ('value' in desc) {
        Object.defineProperty(out, pk, {
          ...desc,
          value: cloneDiscriminatedSwatch(desc.value, seen, depth + 1),
        });
      } else {
        Object.defineProperty(out, pk, desc);
      }
    }
    return out;
  }
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
};

/**
 * Normalizes any color swatch entry into a discriminated swatch object.
 *
 * Legacy `{ c, m, y, k }` entries become a process/cmyk `BaseColorSwatch`
 * (with `-0` normalized to `0`); already-normalized discriminated entries
 * (`kind: 'base' | 'tint' | 'mixed-ink'`) are returned as a defensive deep clone
 * (matching `@publix/layout-element` Patch 58 A-10 parity) without deep
 * structural/range validation — full validation is the responsibility of
 * `validateSwatchGraph` or `sanitizeSwatchForSerialization`.
 *
 * @param entry - Legacy or discriminated swatch entry.
 * @returns Normalized `BaseColorSwatch`, `TintColorSwatch`, or `MixedInkColorSwatch`.
 * @throws {RangeError} When `entry` is neither a valid legacy CMYK color nor a discriminated swatch.
 *
 * @example
 * ```ts
 * normalizeSwatchEntry({ c: 0, m: 255, y: 255, k: 0 });
 * // → { kind: 'base', colorType: 'process', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } }
 * ```
 */
export const normalizeSwatchEntry = (
  entry: ColorSwatchEntry,
): BaseColorSwatch | TintColorSwatch | MixedInkColorSwatch => {
  if (!isPlainObjectRecord(entry)) {
    throw new RangeError(
      'Swatch entry must be a valid legacy CMYK color or discriminated swatch with kind',
    );
  }
  const record = entry as Record<string, unknown>;
  const kindVal: unknown = 'kind' in record ? record.kind : undefined;
  if (kindVal === undefined) {
    if (hasOnlyAllowedLegacyKeys(record, kindVal, true)) {
      const c = record.c;
      const m = record.m;
      const y = record.y;
      const k = record.k;
      if (
        typeof c === 'number' && Number.isFinite(c) &&
        typeof m === 'number' && Number.isFinite(m) &&
        typeof y === 'number' && Number.isFinite(y) &&
        typeof k === 'number' && Number.isFinite(k)
      ) {
        if (
          !isValidCmykByte(c) ||
          !isValidCmykByte(m) ||
          !isValidCmykByte(y) ||
          !isValidCmykByte(k)
        ) {
          throw new RangeError(
            `normalizeSwatchEntry requires finite CMYK channels in 0–255, got (${String(c)}, ${String(m)}, ${String(y)}, ${String(k)})`,
          );
        }
        return {
          kind: 'base',
          colorType: 'process',
          colorModel: 'cmyk',
          cmyk: {
            c: normalizeZero(c),
            m: normalizeZero(m),
            y: normalizeZero(y),
            k: normalizeZero(k),
          },
        };
      }
    }
    throw new RangeError(
      'Swatch entry must be a valid legacy CMYK color or discriminated swatch with kind',
    );
  }
  if (kindVal === 'base' || kindVal === 'tint' || kindVal === 'mixed-ink') {
    return cloneDiscriminatedSwatch(entry, new WeakMap(), 0, kindVal) as BaseColorSwatch | TintColorSwatch | MixedInkColorSwatch;
  }
  throw new RangeError(
    'Swatch entry must be a valid legacy CMYK color or discriminated swatch with kind',
  );
};

const ALLOWED_LAB_KEYS: ReadonlySet<string> = new Set(['l', 'a', 'b']);
const ALLOWED_BOOK_REF_KEYS: ReadonlySet<string> = new Set([
  'bookId',
  'bookName',
  'code',
  'acbVersion',
]);

const VALID_COLOR_TYPES: ReadonlySet<string> = new Set(['process', 'spot']);
const VALID_COLOR_MODELS: ReadonlySet<string> = new Set(['cmyk', 'lab']);
const VALID_INK_TYPES: ReadonlySet<string> = new Set(['normal', 'opaque', 'opaque-ignore', 'transparent']);
const VALID_SYSTEM_ROLES: ReadonlySet<string> = new Set(['none', 'paper', 'black', 'registration']);
const VALID_MIXED_COMPONENT_TYPES: ReadonlySet<string> = new Set(['process', 'spot']);

const isValidCmykByte = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 255;

const hasValidCmyk = (cmyk: unknown): cmyk is CMYKColor =>
  isPlainObjectRecord(cmyk) &&
  isValidCmykByte((cmyk as CMYKColor).c) &&
  isValidCmykByte((cmyk as CMYKColor).m) &&
  isValidCmykByte((cmyk as CMYKColor).y) &&
  isValidCmykByte((cmyk as CMYKColor).k);

const pickAllowedPlainObject = (
  raw: unknown,
  allowed: ReadonlySet<string>,
): Record<string, unknown> | undefined => {
  if (!isPlainObjectRecord(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!allowed.has(key)) continue;
    const value = src[key];
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
};

/**
 * Sanitizes a swatch entry for document serialization while preserving
 * legacy byte-identity (SC-D1 / I1).
 *
 * - A process/cmyk `BaseColorSwatch` carrying no spot/Lab/system/metadata
 *   fields collapses back to `{ c, m, y, k }`.
 * - `inkType: 'normal'` is the default and is omitted from the emitted object.
 * - Legacy entries are re-emitted in canonical `{ c, m, y, k }` key order.
 *
 * @param entry - Swatch entry to sanitize.
 * @returns Legacy `{ c, m, y, k }` for plain CMYK swatches, otherwise the sanitized swatch clone.
 * @throws {RangeError} CMYK 채널에 비유한 수(`NaN`/`Infinity`)가 포함된 경우.
 *
 * @example
 * ```ts
 * const normalized = normalizeSwatchEntry({ c: 0, m: 255, y: 255, k: 0 });
 * sanitizeSwatchForSerialization(normalized); // { c: 0, m: 255, y: 255, k: 0 }
 * ```
 */
export const sanitizeSwatchForSerialization = (entry: ColorSwatchEntry): ColorSwatchEntry => {
  if (!isPlainObjectRecord(entry)) {
    throw new RangeError('Swatch entry must be a non-null plain object');
  }
  const rawRecord = entry as Record<string, unknown>;
  const rawKind = rawRecord.kind;
  if (rawKind === undefined) {
    if (!hasOnlyAllowedLegacyKeys(rawRecord, rawKind, true)) {
      throw new RangeError('Legacy CMYK swatch contains unexpected extra properties');
    }
    const { c, m, y, k } = rawRecord;
    if (!isValidCmykByte(c) || !isValidCmykByte(m) || !isValidCmykByte(y) || !isValidCmykByte(k)) {
      throw new RangeError(
        `sanitizeSwatchForSerialization requires finite CMYK channels in 0–255, got (${String(c)}, ${String(m)}, ${String(y)}, ${String(k)})`,
      );
    }
    return {
      c: normalizeZero(c),
      m: normalizeZero(m),
      y: normalizeZero(y),
      k: normalizeZero(k),
    };
  }
  if (rawKind === 'tint') {
    const { parentName, tint, description } = rawRecord;
    if (!isValidIdentifierString(parentName)) {
      throw new RangeError(
        'Tint swatch parentName must be a non-empty, unpadded, non-forbidden string',
      );
    }
    if (description !== undefined && typeof description !== 'string') {
      throw new RangeError('Tint swatch description must be a string');
    }
    if (typeof tint !== 'number' || !Number.isFinite(tint) || tint < 0 || tint > 100) {
      throw new RangeError('Tint swatch tint must be a finite number in 0–100');
    }
    return {
      kind: 'tint',
      parentName,
      tint: normalizeZero(tint),
      ...(description !== undefined ? { description } : {}),
    };
  }
  if (rawKind === 'mixed-ink') {
    const { components, groupId, description } = rawRecord;
    if (!Array.isArray(components)) {
      throw new RangeError('Mixed-ink swatch components must be an array');
    }
    const componentCount = components.length;
    if (componentCount === 0 || componentCount > MAX_DEVICEN_CHANNELS) {
      throw new RangeError(
        `Mixed-ink swatch components must contain 1–${MAX_DEVICEN_CHANNELS} entries (got ${componentCount})`,
      );
    }
    if (groupId !== undefined && !isValidIdentifierString(groupId)) {
      throw new RangeError(
        'Mixed-ink swatch groupId must be a non-empty, unpadded, non-forbidden string',
      );
    }
    if (description !== undefined && typeof description !== 'string') {
      throw new RangeError('Mixed-ink swatch description must be a string');
    }
    const seenNames = new Set<string>();
    const seenSpotPlateKeys = new Set<string>();
    let hasSpotComponent = false;
    const sanitizedComponents: MixedInkComponent[] = Array.from({ length: componentCount }, (_, i) => {
      if (!Object.prototype.hasOwnProperty.call(components, i)) {
        throw new RangeError(`Mixed-ink component at index ${i} is missing (sparse array)`);
      }
      const comp: unknown = components[i];
      if (!isPlainObjectRecord(comp)) {
        throw new RangeError('Mixed-ink component must be a plain object');
      }
      const { name, type, tint } = comp;
      if (!isValidIdentifierString(name)) {
        throw new RangeError(
          'Mixed-ink component name must be a non-empty, unpadded, non-forbidden string',
        );
      }
      if (typeof type !== 'string' || !VALID_MIXED_COMPONENT_TYPES.has(type)) {
        throw new RangeError('Mixed-ink component type must be "process" or "spot"');
      }
      if (typeof tint !== 'number' || !Number.isFinite(tint) || tint < 0 || tint > 100) {
        throw new RangeError('Mixed-ink component tint must be a finite number in 0–100');
      }
      if (seenNames.has(name)) {
        throw new RangeError(`Mixed-ink swatch contains duplicate component "${name}"`);
      }
      seenNames.add(name);
      if (type === 'process') {
        if (!PDF_PROCESS_COLORANT_NAMES.has(name)) {
          throw new RangeError(
            `Mixed-ink process component "${name}" must be one of Cyan/Magenta/Yellow/Black`,
          );
        }
      } else {
        if (SYSTEM_SWATCH_NAMES.has(name)) {
          throw new RangeError(
            `Mixed-ink spot component "${name}" must not reference a system swatch`,
          );
        }
        const plateKey = normalizeSpotPlateKey(name);
        if (seenSpotPlateKeys.has(plateKey)) {
          throw new RangeError(`Mixed-ink swatch contains duplicate spot plate "${name}"`);
        }
        seenSpotPlateKeys.add(plateKey);
        hasSpotComponent = true;
      }
      return {
        name,
        type: type as 'process' | 'spot',
        tint: normalizeZero(tint),
      };
    });
    if (!hasSpotComponent) {
      throw new RangeError('Mixed-ink swatch must include at least one spot component');
    }
    return {
      kind: 'mixed-ink',
      components: sanitizedComponents,
      ...(groupId !== undefined ? { groupId } : {}),
      ...(description !== undefined ? { description } : {}),
    };
  }
  if (rawKind !== 'base') {
    throw new RangeError(`Unknown swatch kind "${String(rawKind)}"`);
  }

  // Single-pass snapshot of allowed base-swatch fields to prevent getter TOCTOU.
  // Seed `kind` from the already-snapshotted `rawKind` so `rawRecord.kind` is
  // never re-read (preventing getter TOCTOU) and non-enumerable `kind: 'base'`
  // cannot be dropped from the serialized output.
  const snapshot: Record<string, unknown> = { kind: rawKind };
  for (const key of Object.keys(rawRecord)) {
    if (key === 'kind' || !ALLOWED_BASE_SWATCH_KEYS.has(key)) continue;
    const value = rawRecord[key];
    if (value !== undefined) {
      snapshot[key] = value;
    }
  }

  const colorType = snapshot.colorType;
  const colorModel = snapshot.colorModel;
  const inkType = snapshot.inkType;
  const systemRole = snapshot.systemRole;
  const spotName = snapshot.spotName;
  const description = snapshot.description;
  const linkedExternal = snapshot.linkedExternal;
  const rawCmyk = snapshot.cmyk;
  const rawLab = snapshot.lab;
  const rawSolidity = snapshot.solidity;
  const rawBookRef = snapshot.bookRef;

  if (typeof colorType !== 'string' || !VALID_COLOR_TYPES.has(colorType)) {
    throw new RangeError(`Base swatch colorType must be "process" or "spot", got "${String(colorType)}"`);
  }
  if (typeof colorModel !== 'string' || !VALID_COLOR_MODELS.has(colorModel)) {
    throw new RangeError(`Base swatch colorModel must be "cmyk" or "lab", got "${String(colorModel)}"`);
  }
  if (inkType !== undefined && (typeof inkType !== 'string' || !VALID_INK_TYPES.has(inkType))) {
    throw new RangeError(`Base swatch inkType is invalid: "${String(inkType)}"`);
  }
  if (systemRole !== undefined && (typeof systemRole !== 'string' || !VALID_SYSTEM_ROLES.has(systemRole))) {
    throw new RangeError(`Base swatch systemRole is invalid: "${String(systemRole)}"`);
  }
  if (systemRole === 'registration' && (colorType !== 'spot' || spotName !== 'All')) {
    throw new RangeError(
      'Base swatch with systemRole "registration" must have colorType "spot" and spotName "All"',
    );
  }
  if (
    (systemRole === 'none' || systemRole === 'paper' || systemRole === 'black') &&
    colorType !== 'process'
  ) {
    throw new RangeError(
      `Base swatch with systemRole "${systemRole}" must have colorType "process"`,
    );
  }
  if (spotName !== undefined) {
    if (colorType === 'process') {
      throw new RangeError('Process swatch must not define spotName');
    }
    const isRegistrationAll = systemRole === 'registration' && spotName === 'All';
    if (!isRegistrationAll && (typeof spotName !== 'string' || !isValidSpotPlateName(spotName))) {
      throw new RangeError(
        `Base swatch spotName "${String(spotName)}" must be a valid PDF spot plate name (ISO 32000-1 §7.3.5 / Annex C.2)`,
      );
    }
  }
  if (description !== undefined && typeof description !== 'string') {
    throw new RangeError('Base swatch description must be a string');
  }
  if (linkedExternal !== undefined && typeof linkedExternal !== 'boolean') {
    throw new RangeError('Base swatch linkedExternal must be a boolean');
  }

  let normalizedCmyk: CMYKColor | undefined;
  if (rawCmyk !== undefined) {
    if (!isPlainObjectRecord(rawCmyk)) {
      throw new RangeError('Base swatch cmyk must contain finite c, m, y, k values in 0–255');
    }
    const { c, m, y, k } = rawCmyk;
    if (!isValidCmykByte(c) || !isValidCmykByte(m) || !isValidCmykByte(y) || !isValidCmykByte(k)) {
      throw new RangeError('Base swatch cmyk must contain finite c, m, y, k values in 0–255');
    }
    normalizedCmyk = {
      c: normalizeZero(c),
      m: normalizeZero(m),
      y: normalizeZero(y),
      k: normalizeZero(k),
    };
  }
  if (colorModel !== 'lab' && normalizedCmyk === undefined) {
    throw new RangeError('Base swatch cmyk must contain finite c, m, y, k values in 0–255');
  }
  if (colorModel === 'lab' && rawLab === undefined) {
    throw new RangeError('Lab base swatch requires a finite lab value');
  }

  let normalizedLab: LabColor | undefined;
  if (rawLab !== undefined) {
    const cleanedLab = pickAllowedPlainObject(rawLab, ALLOWED_LAB_KEYS);
    if (
      cleanedLab === undefined ||
      typeof cleanedLab.l !== 'number' || !Number.isFinite(cleanedLab.l) || cleanedLab.l < 0 || cleanedLab.l > 100 ||
      typeof cleanedLab.a !== 'number' || !Number.isFinite(cleanedLab.a) || cleanedLab.a < -128 || cleanedLab.a > 127 ||
      typeof cleanedLab.b !== 'number' || !Number.isFinite(cleanedLab.b) || cleanedLab.b < -128 || cleanedLab.b > 127
    ) {
      throw new RangeError('Base swatch lab must contain finite l (0–100) and a, b (-128–127) values');
    }
    normalizedLab = {
      l: normalizeZero(cleanedLab.l),
      a: normalizeZero(cleanedLab.a),
      b: normalizeZero(cleanedLab.b),
    };
  }

  let normalizedSolidity: number | undefined;
  if (rawSolidity !== undefined) {
    if (typeof rawSolidity !== 'number' || !Number.isFinite(rawSolidity) || rawSolidity < 0 || rawSolidity > 1) {
      throw new RangeError('Base swatch solidity must be a finite number in 0–1');
    }
    normalizedSolidity = normalizeZero(rawSolidity);
  }

  let normalizedBookRef: Record<string, unknown> | undefined;
  if (rawBookRef !== undefined) {
    const cleanedBookRef = pickAllowedPlainObject(rawBookRef, ALLOWED_BOOK_REF_KEYS);
    if (
      cleanedBookRef === undefined ||
      !isValidBookRefText(cleanedBookRef.bookId) ||
      !isValidBookRefText(cleanedBookRef.bookName) ||
      !isValidBookRefText(cleanedBookRef.code) ||
      (cleanedBookRef.acbVersion !== undefined &&
        (typeof cleanedBookRef.acbVersion !== 'number' ||
          !Number.isInteger(cleanedBookRef.acbVersion) ||
          cleanedBookRef.acbVersion < 1))
    ) {
      throw new RangeError('Base swatch bookRef is malformed');
    }
    normalizedBookRef = cleanedBookRef;
  }

  const normalizedBase: Record<string, unknown> = {};
  for (const key of Object.keys(snapshot)) {
    if (key === 'inkType') {
      if (inkType !== undefined && inkType !== 'normal') {
        normalizedBase.inkType = inkType;
      }
      continue;
    }
    if (key === 'cmyk') {
      if (normalizedCmyk !== undefined) {
        normalizedBase.cmyk = normalizedCmyk;
      }
      continue;
    }
    if (key === 'lab') {
      if (normalizedLab !== undefined) {
        normalizedBase.lab = normalizedLab;
      }
      continue;
    }
    if (key === 'solidity') {
      if (normalizedSolidity !== undefined) {
        normalizedBase.solidity = normalizedSolidity;
      }
      continue;
    }
    if (key === 'bookRef') {
      if (normalizedBookRef !== undefined) {
        normalizedBase.bookRef = normalizedBookRef;
      }
      continue;
    }
    normalizedBase[key] = snapshot[key];
  }

  const base = normalizedBase as unknown as BaseColorSwatch;
  if (
    normalizedCmyk !== undefined &&
    base.colorType === 'process' &&
    base.colorModel === 'cmyk' &&
    base.lab === undefined &&
    base.spotName === undefined &&
    base.systemRole === undefined &&
    base.inkType === undefined &&
    base.solidity === undefined &&
    base.bookRef === undefined &&
    base.description === undefined &&
    base.linkedExternal === undefined
  ) {
    return {
      c: normalizedCmyk.c,
      m: normalizedCmyk.m,
      y: normalizedCmyk.y,
      k: normalizedCmyk.k,
    };
  }

  return base;
};

/**
 * Checks whether a swatch name is one of the four reserved system swatches.
 *
 * @param name - Swatch key or name.
 * @returns `true` for `[None]`, `[Paper]`, `[Black]`, or `[Registration]`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isSystemSwatchName('[Black]'); // true
 * isSystemSwatchName('PANTONE 185 C'); // false
 * ```
 */
export const isSystemSwatchName = (name: string): boolean => SYSTEM_SWATCH_NAMES.has(name);

/**
 * Creates the four default reserved system swatches (SC-D6).
 *
 * Returns fresh objects on every call so callers may safely mutate the
 * returned record without corrupting defaults.
 *
 * @returns Record keyed by the four system swatch names.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const defaults = createDefaultSystemSwatches();
 * defaults['[Black]'].cmyk; // { c: 0, m: 0, y: 0, k: 255 }
 * ```
 */
export const createDefaultSystemSwatches = (): Record<string, BaseColorSwatch> => ({
  [SYSTEM_SWATCH_NONE]: {
    kind: 'base',
    colorType: 'process',
    colorModel: 'cmyk',
    cmyk: { c: 0, m: 0, y: 0, k: 0 },
    systemRole: 'none',
  },
  [SYSTEM_SWATCH_PAPER]: {
    kind: 'base',
    colorType: 'process',
    colorModel: 'cmyk',
    cmyk: { c: 0, m: 0, y: 0, k: 0 },
    systemRole: 'paper',
  },
  [SYSTEM_SWATCH_BLACK]: {
    kind: 'base',
    colorType: 'process',
    colorModel: 'cmyk',
    cmyk: { c: 0, m: 0, y: 0, k: 255 },
    systemRole: 'black',
  },
  [SYSTEM_SWATCH_REGISTRATION]: {
    kind: 'base',
    colorType: 'spot',
    colorModel: 'cmyk',
    // UI 스와치 미리보기/기본값은 시각적 검정(K=100%)을 사용한다.
    // PDF `/Separation /All` alternateSpace는 모든 CMYK 분판 100% 인쇄를 나타내는
    // `{ c: 255, m: 255, y: 255, k: 255 }`(`spot-color-space.ts`)와 의도적으로 구분된다.
    cmyk: { c: 0, m: 0, y: 0, k: 255 },
    spotName: 'All',
    systemRole: 'registration',
  },
});
