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

const isValidIdentifierString = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value === value.trim() &&
  !FORBIDDEN_SWATCH_KEYS.has(value);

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

export const isLegacyCmykColor = (entry: ColorSwatchEntry): entry is CMYKColor => {
  if (!isPlainObjectRecord(entry)) {
    return false;
  }
  if ('kind' in entry && entry.kind !== undefined) {
    return false;
  }
  const candidate = entry as Partial<CMYKColor>;
  return (
    typeof candidate.c === 'number' && Number.isFinite(candidate.c) &&
    typeof candidate.m === 'number' && Number.isFinite(candidate.m) &&
    typeof candidate.y === 'number' && Number.isFinite(candidate.y) &&
    typeof candidate.k === 'number' && Number.isFinite(candidate.k)
  );
};

/** Normalizes IEEE 754 negative zero (`-0`) to `+0`. */
const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

/**
 * Normalizes any color swatch entry into a discriminated swatch object.
 *
 * Legacy `{ c, m, y, k }` entries become a process/cmyk `BaseColorSwatch`
 * (with `-0` normalized to `0`); already-normalized discriminated entries are
 * returned unchanged by reference.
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
  if (isLegacyCmykColor(entry)) {
    const { c, m, y, k } = entry;
    if (!hasValidCmyk(entry)) {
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
  if (
    isPlainObjectRecord(entry) &&
    'kind' in entry &&
    (entry.kind === 'base' || entry.kind === 'tint' || entry.kind === 'mixed-ink')
  ) {
    return entry;
  }
  throw new RangeError('Swatch entry must be a valid legacy CMYK color or discriminated swatch with kind');
};

const ALLOWED_TINT_SWATCH_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'parentName',
  'tint',
  'description',
]);
const ALLOWED_MIXED_INK_SWATCH_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'components',
  'groupId',
  'description',
]);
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
  if (isLegacyCmykColor(entry)) {
    const { c, m, y, k } = entry;
    if (!hasValidCmyk(entry)) {
      throw new RangeError(
        `sanitizeSwatchForSerialization requires finite CMYK channels in 0–255, got (${String(c)}, ${String(m)}, ${String(y)}, ${String(k)})`,
      );
    }
    return { c: normalizeZero(c), m: normalizeZero(m), y: normalizeZero(y), k: normalizeZero(k) };
  }
  if (!('kind' in entry) || entry.kind === undefined) {
    const candidate = entry as Partial<CMYKColor>;
    if (!hasValidCmyk(candidate)) {
      throw new RangeError(
        `sanitizeSwatchForSerialization requires finite CMYK channels in 0–255, got (${String(candidate.c)}, ${String(candidate.m)}, ${String(candidate.y)}, ${String(candidate.k)})`,
      );
    }
    return {
      c: normalizeZero(candidate.c),
      m: normalizeZero(candidate.m),
      y: normalizeZero(candidate.y),
      k: normalizeZero(candidate.k),
    };
  }
  if (entry.kind === 'tint') {
    if (!isValidIdentifierString(entry.parentName)) {
      throw new RangeError(
        'Tint swatch parentName must be a non-empty, unpadded, non-forbidden string',
      );
    }
    if (entry.description !== undefined && typeof entry.description !== 'string') {
      throw new RangeError('Tint swatch description must be a string');
    }
    if (typeof entry.tint !== 'number' || !Number.isFinite(entry.tint) || entry.tint < 0 || entry.tint > 100) {
      throw new RangeError('Tint swatch tint must be a finite number in 0–100');
    }
    const cleaned = pickAllowedPlainObject(entry, ALLOWED_TINT_SWATCH_KEYS);
    if (cleaned === undefined) {
      throw new RangeError('Tint swatch must be a non-null plain object');
    }
    cleaned.tint = normalizeZero(entry.tint);
    return cleaned as unknown as ColorSwatchEntry;
  }
  if (entry.kind === 'mixed-ink') {
    if (!Array.isArray(entry.components)) {
      throw new RangeError('Mixed-ink swatch components must be an array');
    }
    if (entry.components.length === 0 || entry.components.length > MAX_DEVICEN_CHANNELS) {
      throw new RangeError(
        `Mixed-ink swatch components must contain 1–${MAX_DEVICEN_CHANNELS} entries (got ${entry.components.length})`,
      );
    }
    if (entry.groupId !== undefined && !isValidIdentifierString(entry.groupId)) {
      throw new RangeError(
        'Mixed-ink swatch groupId must be a non-empty, unpadded, non-forbidden string',
      );
    }
    if (entry.description !== undefined && typeof entry.description !== 'string') {
      throw new RangeError('Mixed-ink swatch description must be a string');
    }
    const cleaned = pickAllowedPlainObject(entry, ALLOWED_MIXED_INK_SWATCH_KEYS);
    if (cleaned === undefined) {
      throw new RangeError('Mixed-ink swatch must be a non-null plain object');
    }
    cleaned.components = Array.from({ length: entry.components.length }, (_, i) => {
      if (!(i in entry.components)) {
        throw new RangeError(`Mixed-ink component at index ${i} is missing (sparse array)`);
      }
      const comp = entry.components[i];
      if (!isPlainObjectRecord(comp)) {
        throw new RangeError('Mixed-ink component must be a plain object');
      }
      if (!isValidIdentifierString(comp.name)) {
        throw new RangeError(
          'Mixed-ink component name must be a non-empty, unpadded, non-forbidden string',
        );
      }
      if (!VALID_MIXED_COMPONENT_TYPES.has(comp.type)) {
        throw new RangeError('Mixed-ink component type must be "process" or "spot"');
      }
      if (typeof comp.tint !== 'number' || !Number.isFinite(comp.tint) || comp.tint < 0 || comp.tint > 100) {
        throw new RangeError('Mixed-ink component tint must be a finite number in 0–100');
      }
      return {
        name: comp.name,
        type: comp.type,
        tint: normalizeZero(comp.tint),
      };
    });
    return cleaned as unknown as ColorSwatchEntry;
  }
  if (entry.kind !== 'base') {
    throw new RangeError(`Unknown swatch kind "${String((entry as Record<string, unknown>).kind)}"`);
  }

  const rawRecord = entry as unknown as Record<string, unknown>;
  if (!VALID_COLOR_TYPES.has(entry.colorType)) {
    throw new RangeError(`Base swatch colorType must be "process" or "spot", got "${String(entry.colorType)}"`);
  }
  if (!VALID_COLOR_MODELS.has(entry.colorModel)) {
    throw new RangeError(`Base swatch colorModel must be "cmyk" or "lab", got "${String(entry.colorModel)}"`);
  }
  if (entry.inkType !== undefined && !VALID_INK_TYPES.has(entry.inkType)) {
    throw new RangeError(`Base swatch inkType is invalid: "${String(entry.inkType)}"`);
  }
  if (entry.systemRole !== undefined && !VALID_SYSTEM_ROLES.has(entry.systemRole)) {
    throw new RangeError(`Base swatch systemRole is invalid: "${String(entry.systemRole)}"`);
  }
  if (entry.spotName !== undefined && !isValidIdentifierString(entry.spotName)) {
    throw new RangeError(
      'Base swatch spotName must be a non-empty, unpadded, non-forbidden string',
    );
  }
  if (entry.colorType === 'process' && entry.spotName !== undefined) {
    throw new RangeError('Process swatch must not define spotName');
  }
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    throw new RangeError('Base swatch description must be a string');
  }
  if (entry.linkedExternal !== undefined && typeof entry.linkedExternal !== 'boolean') {
    throw new RangeError('Base swatch linkedExternal must be a boolean');
  }
  if (entry.cmyk !== undefined && !hasValidCmyk(entry.cmyk)) {
    throw new RangeError('Base swatch cmyk must contain finite c, m, y, k values in 0–255');
  }
  if (entry.colorModel !== 'lab' && entry.cmyk === undefined) {
    throw new RangeError('Base swatch cmyk must contain finite c, m, y, k values in 0–255');
  }
  if (entry.colorModel === 'lab' && entry.lab === undefined) {
    throw new RangeError('Lab base swatch requires a finite lab value');
  }
  const validCmyk = hasValidCmyk(entry.cmyk);

  const normalizedBase: Record<string, unknown> = {};
  for (const key of Object.keys(rawRecord)) {
    if (!ALLOWED_BASE_SWATCH_KEYS.has(key)) continue;
    if (key === 'inkType') {
      const inkType = rawRecord.inkType;
      if (inkType !== undefined && inkType !== 'normal') {
        normalizedBase.inkType = inkType;
      }
      continue;
    }
    if (key === 'cmyk') {
      if (validCmyk && entry.cmyk !== undefined) {
        normalizedBase.cmyk = {
          c: normalizeZero(entry.cmyk.c),
          m: normalizeZero(entry.cmyk.m),
          y: normalizeZero(entry.cmyk.y),
          k: normalizeZero(entry.cmyk.k),
        };
      }
      continue;
    }
    if (key === 'lab') {
      const rawLab = rawRecord.lab;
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
        normalizedBase.lab = {
          l: normalizeZero(cleanedLab.l),
          a: normalizeZero(cleanedLab.a),
          b: normalizeZero(cleanedLab.b),
        };
      }
      continue;
    }
    if (key === 'solidity') {
      const rawSolidity = rawRecord.solidity;
      if (rawSolidity !== undefined) {
        if (typeof rawSolidity !== 'number' || !Number.isFinite(rawSolidity) || rawSolidity < 0 || rawSolidity > 1) {
          throw new RangeError('Base swatch solidity must be a finite number in 0–1');
        }
        normalizedBase.solidity = normalizeZero(rawSolidity);
      }
      continue;
    }
    if (key === 'bookRef') {
      const rawBookRef = rawRecord.bookRef;
      if (rawBookRef !== undefined) {
        const cleanedBookRef = pickAllowedPlainObject(rawBookRef, ALLOWED_BOOK_REF_KEYS);
        if (
          cleanedBookRef === undefined ||
          typeof cleanedBookRef.bookId !== 'string' ||
          cleanedBookRef.bookId.trim().length === 0 ||
          typeof cleanedBookRef.bookName !== 'string' ||
          cleanedBookRef.bookName.trim().length === 0 ||
          typeof cleanedBookRef.code !== 'string' ||
          cleanedBookRef.code.trim().length === 0 ||
          (cleanedBookRef.acbVersion !== undefined &&
            (typeof cleanedBookRef.acbVersion !== 'number' ||
              !Number.isInteger(cleanedBookRef.acbVersion) ||
              cleanedBookRef.acbVersion < 1))
        ) {
          throw new RangeError('Base swatch bookRef is malformed');
        }
        normalizedBase.bookRef = cleanedBookRef;
      }
      continue;
    }
    const value = rawRecord[key];
    if (value !== undefined) {
      normalizedBase[key] =
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? { ...(value as Record<string, unknown>) }
          : value;
    }
  }

  const base = normalizedBase as unknown as BaseColorSwatch;
  if (
    validCmyk &&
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
      c: base.cmyk.c,
      m: base.cmyk.m,
      y: base.cmyk.y,
      k: base.cmyk.k,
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
