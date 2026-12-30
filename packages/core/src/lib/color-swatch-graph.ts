/**
 * Swatch DAG integrity validation and dependency tracking (SC-D7).
 *
 * Validates a document `CMYKColorSet` (legacy CMYK, Base, Tint, Mixed Ink and
 * the four reserved system swatches) and exposes the helper queries used by
 * deletion/replacement flows.
 *
 * @module lib/color-swatch-graph
 */

import {
  FORBIDDEN_ALIAS_TARGETS,
  FORBIDDEN_SWATCH_KEYS,
  INVALID_SPOT_NAME_CHAR_RE,
  MAX_DEVICEN_CHANNELS,
  MAX_PDF_NAME_BYTES,
  MAX_PDF_NAME_ENCODED_BYTES,
  PDF_PROCESS_COLORANT_NAMES,
  createDefaultSystemSwatches,
  getEncodedPdfNameByteLength,
  getPdfNameInternalByteLength,
  hasControlChar,
  hasLoneUtf16Surrogate,
  hasOnlyAllowedLegacyKeys,
  isLegacyCmykColor,
  isPlainObjectRecord,
  isReservedSpotNameInsensitive,
  isValidBookRefText,
  isValidIdentifierString,
  isValidSpotPlateName,
  type BaseColorSwatch,
  type CMYKColorSet,
  type ColorSwatchEntry,
  type MixedInkColorSwatch,
  type MixedInkGroupDef,
  type SystemSwatchRole,
  type TintColorSwatch,
} from './color-swatch.js';

export {
  FORBIDDEN_SWATCH_KEYS,
  INVALID_SPOT_NAME_CHAR_RE,
  MAX_PDF_NAME_BYTES,
  MAX_PDF_NAME_ENCODED_BYTES,
  getEncodedPdfNameByteLength,
  getPdfNameInternalByteLength,
  hasControlChar,
  hasLoneUtf16Surrogate,
  isValidSpotPlateName,
};

/**
 * Maximum Cartesian product of generated swatches (`∏(repeat + 1)`) allowed
 * for a single `MixedInkGroupDef` to prevent unbounded OOM/CPU expansion.
 */
export const MAX_MIXED_INK_GROUP_COMBINATIONS = 4096;

/** Canonical comparison key for case- and Unicode-normalization-insensitive spot plate collision detection. */
const normalizeSpotPlateKey = (name: string): string =>
  name.normalize('NFC').trim().toLowerCase();

/**
 * Reads an own, enumerable property without walking the prototype chain or
 * exposing non-enumerable hidden fields. Invokes getters at most once.
 */
const readOwnEnumerableProp = (
  record: Record<string, unknown>,
  key: string,
): unknown =>
  Object.prototype.propertyIsEnumerable.call(record, key) ? record[key] : undefined;

const defineSnapshotProp = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
  enumerable: boolean,
): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable,
    writable: true,
    configurable: true,
  });
};

const snapshotPlainObject = (value: unknown): unknown => {
  if (!isPlainObjectRecord(value)) return value;
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(value)) {
    const enumerable = Object.prototype.propertyIsEnumerable.call(value, key);
    defineSnapshotProp(copy, key, value[key], enumerable);
  }
  return copy;
};

const snapshotEntryRecord = (
  record: Record<string, unknown>,
  preReadKind: unknown,
  hasKindProp: boolean,
  kindEnumerable: boolean,
): Record<string, unknown> => {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (hasKindProp) {
    defineSnapshotProp(out, 'kind', preReadKind, kindEnumerable);
  }
  for (const key of Object.getOwnPropertyNames(record)) {
    if (key === 'kind') continue;
    const enumerable = Object.prototype.propertyIsEnumerable.call(record, key);
    const value = record[key];
    if (key === 'cmyk' || key === 'lab' || key === 'bookRef') {
      defineSnapshotProp(out, key, snapshotPlainObject(value), enumerable);
    } else if (key === 'components' && Array.isArray(value)) {
      const len = value.length;
      const cloned = new Array<unknown>(len);
      for (let i = 0; i < len; i += 1) {
        if (Object.prototype.hasOwnProperty.call(value, i)) {
          cloned[i] = snapshotPlainObject(value[i]);
        }
      }
      defineSnapshotProp(out, key, cloned, enumerable);
    } else {
      defineSnapshotProp(out, key, value, enumerable);
    }
  }
  return out;
};

const isCustomSpotBase = (entry: BaseColorSwatch): boolean =>
  entry.colorType === 'spot' && entry.systemRole === undefined;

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
const ALLOWED_MIXED_INK_COMPONENT_KEYS: ReadonlySet<string> = new Set([
  'name',
  'type',
  'tint',
]);

const ALLOWED_SYSTEM_SWATCH_KEYS: ReadonlySet<string> = new Set([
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

/** Issue codes reported by {@link validateSwatchGraph}. */
export type SwatchGraphIssueCode =
  | 'reserved-name-default'
  | 'forbidden-swatch-key'
  | 'system-swatch-mutation'
  | 'missing-parent'
  | 'tint-parent-not-base'
  | 'cycle'
  | 'invalid-tint'
  | 'invalid-cmyk-range'
  | 'invalid-lab-range'
  | 'missing-lab'
  | 'invalid-channel-count'
  | 'duplicate-component'
  | 'duplicate-mixed-ink-spot-name'
  | 'missing-spot-in-mixed-ink'
  | 'invalid-mixed-component-ref'
  | 'invalid-spot-name'
  | 'reserved-spot-name'
  | 'duplicate-spot-plate-name'
  | 'invalid-solidity'
  | 'invalid-mixed-ink-group'
  | 'invalid-swatch-entry';

/** One validation finding emitted by {@link validateSwatchGraph}. */
export type SwatchGraphIssue = {
  /** Machine-readable issue code. */
  code: SwatchGraphIssueCode;
  /** Key of the swatch that produced the finding. */
  swatchName: string;
  /** Human-readable explanation. */
  message: string;
  /** Mixed-ink component name when the finding concerns one component. */
  componentName?: string;
};

/** Expected canonical system swatch metadata derived from the defaults. */
type SystemSwatchSpec = {
  name: string;
  role: SystemSwatchRole;
  swatch: BaseColorSwatch;
};

const SYSTEM_SWATCH_SPEC_BY_NAME: ReadonlyMap<string, SystemSwatchSpec> = (() => {
  const specs = new Map<string, SystemSwatchSpec>();
  for (const [name, swatch] of Object.entries(createDefaultSystemSwatches())) {
    if (swatch.systemRole !== undefined) {
      specs.set(name, { name, role: swatch.systemRole, swatch });
    }
  }
  return specs;
})();

const SYSTEM_SWATCH_SPEC_BY_ROLE: ReadonlyMap<SystemSwatchRole, SystemSwatchSpec> = new Map(
  [...SYSTEM_SWATCH_SPEC_BY_NAME.values()].map((spec) => [spec.role, spec]),
);

/**
 * Own-property check for a swatch set key.
 *
 * @param set - Document swatch set.
 * @param key - Swatch key.
 * @returns `true` when `key` is an own enumerable property of `set`.
 * @throws This function does not throw.
 */
const hasOwnSwatch = (set: CMYKColorSet, key: string): boolean =>
  isPlainObjectRecord(set) && Object.prototype.propertyIsEnumerable.call(set, key);

/**
 * Reads an own-property swatch entry without walking the prototype chain.
 *
 * @param set - Document swatch set.
 * @param key - Swatch key.
 * @returns The swatch entry, or `undefined` when absent.
 * @throws This function does not throw.
 */
const getOwnSwatch = (set: CMYKColorSet, key: string): ColorSwatchEntry | undefined =>
  hasOwnSwatch(set, key) ? set[key] : undefined;

/**
 * Checks that a runtime value is a finite number within an inclusive range.
 *
 * @param value - Candidate value.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @returns `true` when the value is a finite number inside `[min, max]`.
 * @throws This function does not throw.
 */
const isFiniteInRange = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/**
 * Checks all four CMYK channels lie within the 0–255 byte domain.
 *
 * @param cmyk - Candidate CMYK object.
 * @returns `true` when `c`, `m`, `y`, `k` are finite numbers in `[0, 255]`.
 * @throws This function does not throw.
 */
const isValidCmyk = (cmyk: unknown): boolean => {
  if (!isPlainObjectRecord(cmyk)) return false;
  return (
    isFiniteInRange(cmyk['c'], 0, 255) &&
    isFiniteInRange(cmyk['m'], 0, 255) &&
    isFiniteInRange(cmyk['y'], 0, 255) &&
    isFiniteInRange(cmyk['k'], 0, 255)
  );
};

/**
 * Checks CIE Lab D50 channels against the swatch contract domains.
 *
 * @param lab - Candidate Lab object.
 * @returns `true` when `l ∈ [0, 100]`, `a ∈ [-128, 127]`, `b ∈ [-128, 127]`.
 * @throws This function does not throw.
 */
const isValidLab = (lab: unknown): boolean => {
  if (!isPlainObjectRecord(lab)) return false;
  return (
    isFiniteInRange(lab['l'], 0, 100) &&
    isFiniteInRange(lab['a'], -128, 127) &&
    isFiniteInRange(lab['b'], -128, 127)
  );
};

const ALLOWED_CMYK_KEYS: ReadonlySet<string> = new Set(['c', 'm', 'y', 'k']);
const ALLOWED_LAB_KEYS: ReadonlySet<string> = new Set(['l', 'a', 'b']);
const ALLOWED_BOOK_REF_KEYS: ReadonlySet<string> = new Set([
  'bookId',
  'bookName',
  'code',
  'acbVersion',
]);

const hasOnlyAllowedKeys = (obj: object, allowed: ReadonlySet<string>): boolean =>
  Object.getOwnPropertyNames(obj).every(
    (k) => allowed.has(k) && Object.prototype.propertyIsEnumerable.call(obj, k),
  );

/**
 * Compares a base swatch against the canonical definition of a reserved
 * system swatch role.
 *
 * @param entry - Base swatch found in the set.
 * @param expected - Canonical system swatch definition.
 * @returns `true` when kind, colorType, colorModel, cmyk, spotName, systemRole and metadata all match.
 * @throws This function does not throw.
 */
const matchesSystemSwatch = (entry: BaseColorSwatch, expected: BaseColorSwatch): boolean => {
  if (!hasOnlyAllowedKeys(entry, ALLOWED_SYSTEM_SWATCH_KEYS)) return false;
  if (entry.systemRole !== expected.systemRole) return false;
  if (entry.colorType !== expected.colorType) return false;
  if (entry.colorModel !== expected.colorModel) return false;
  if (entry.spotName !== expected.spotName) return false;
  if (entry.description !== expected.description) return false;
  const actualInkType = entry.inkType === undefined ? 'normal' : entry.inkType;
  const expectedInkType = expected.inkType === undefined ? 'normal' : expected.inkType;
  if (actualInkType !== expectedInkType) return false;
  if (entry.solidity !== expected.solidity || entry.linkedExternal !== expected.linkedExternal) {
    return false;
  }
  if (entry.bookRef !== undefined) {
    if (
      !isPlainObjectRecord(entry.bookRef) ||
      !hasOnlyAllowedKeys(entry.bookRef, ALLOWED_BOOK_REF_KEYS)
    ) {
      return false;
    }
  }
  if (entry.bookRef !== expected.bookRef && (
    !entry.bookRef || !expected.bookRef ||
    entry.bookRef.bookId !== expected.bookRef.bookId ||
    entry.bookRef.bookName !== expected.bookRef.bookName ||
    entry.bookRef.code !== expected.bookRef.code ||
    entry.bookRef.acbVersion !== expected.bookRef.acbVersion
  )) return false;
  if (entry.lab !== undefined) {
    if (
      !isPlainObjectRecord(entry.lab) ||
      !hasOnlyAllowedKeys(entry.lab, ALLOWED_LAB_KEYS)
    ) {
      return false;
    }
  }
  if (entry.lab !== expected.lab && (
    !entry.lab || !expected.lab ||
    entry.lab.l !== expected.lab.l || entry.lab.a !== expected.lab.a || entry.lab.b !== expected.lab.b
  )) return false;
  const cmyk = entry.cmyk;
  if (!isPlainObjectRecord(cmyk) || !hasOnlyAllowedKeys(cmyk, ALLOWED_CMYK_KEYS)) {
    return false;
  }
  if (expected.cmyk === undefined) return false;
  return (
    cmyk.c === expected.cmyk.c &&
    cmyk.m === expected.cmyk.m &&
    cmyk.y === expected.cmyk.y &&
    cmyk.k === expected.cmyk.k
  );
};

/** Returns true when `key` is a valid non-system, non-forbidden, unpadded swatch lookup key. */
const isAllowedSpotLookupKey = (key: unknown): key is string =>
  typeof key === 'string' &&
  key.trim().length > 0 &&
  key === key.trim() &&
  !FORBIDDEN_SWATCH_KEYS.has(key) &&
  key !== 'default' &&
  !SYSTEM_SWATCH_SPEC_BY_NAME.has(key);

/**
 * Detects whether a tint swatch's parent chain enters a cycle.
 *
 * Tints normally point directly at a base swatch; this traversal exists so
 * corrupted nested-tint data is reported with a distinct `cycle` code instead
 * of being silently skipped.
 *
 * @param startName - Key of the tint swatch being validated.
 * @param set - Document swatch set.
 * @returns `true` when following `parentName` links revisits any tint key.
 * @throws This function does not throw.
 */
const hasTintCycle = (startName: string, set: CMYKColorSet): boolean => {
  const visited = new Set<string>([startName]);
  let currentName = startName;
  for (; ;) {
    const current = getOwnSwatch(set, currentName);
    if (!isPlainObjectRecord(current) || isLegacyCmykColor(current) || current.kind !== 'tint') {
      return false;
    }
    const nextName = current.parentName;
    if (typeof nextName !== 'string' || nextName.length === 0) return false;
    if (visited.has(nextName)) return true;
    visited.add(nextName);
    currentName = nextName;
  }
};

/**
 * Appends a base-swatch validation finding.
 *
 * @param issues - Accumulator for validation findings.
 * @param code - Issue code.
 * @param swatchName - Swatch key.
 * @param message - Explanation.
 * @param componentName - Optional mixed-ink component name.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const pushIssue = (
  issues: SwatchGraphIssue[],
  code: SwatchGraphIssueCode,
  swatchName: string,
  message: string,
  componentName?: string,
): void => {
  issues.push({
    code,
    swatchName,
    message,
    ...(componentName !== undefined ? { componentName } : {}),
  });
};

const VALID_COLOR_TYPES: ReadonlySet<string> = new Set(['process', 'spot']);
const VALID_COLOR_MODELS: ReadonlySet<string> = new Set(['cmyk', 'lab']);
export const VALID_INK_TYPES: ReadonlySet<string> = new Set([
  'normal',
  'opaque',
  'opaque-ignore',
  'transparent',
]);

/**
 * Validates a legacy or base swatch (range checks, system swatch mutation).
 *
 * @param swatchName - Swatch key in the set.
 * @param entry - Base swatch entry.
 * @param issues - Accumulator for validation findings.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const validateBaseSwatch = (
  swatchName: string,
  entry: BaseColorSwatch,
  issues: SwatchGraphIssue[],
): void => {
  if (!hasOnlyAllowedKeys(entry, ALLOWED_SYSTEM_SWATCH_KEYS)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Base swatch "${swatchName}" contains unexpected extra properties`,
    );
  }
  if (
    isPlainObjectRecord(entry.cmyk) &&
    !hasOnlyAllowedKeys(entry.cmyk, ALLOWED_CMYK_KEYS)
  ) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Base swatch "${swatchName}" cmyk contains unexpected extra properties`,
    );
  }
  if (
    isPlainObjectRecord(entry.lab) &&
    !hasOnlyAllowedKeys(entry.lab, ALLOWED_LAB_KEYS)
  ) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Base swatch "${swatchName}" lab contains unexpected extra properties`,
    );
  }
  if (!VALID_COLOR_TYPES.has(entry.colorType)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Invalid colorType "${String(entry.colorType)}" on "${swatchName}"`,
    );
  }
  if (!VALID_COLOR_MODELS.has(entry.colorModel)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Invalid colorModel "${String(entry.colorModel)}" on "${swatchName}"`,
    );
  }
  if (entry.inkType !== undefined && !VALID_INK_TYPES.has(entry.inkType)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Invalid inkType "${String(entry.inkType)}" on "${swatchName}"`,
    );
  }
  if (entry.bookRef !== undefined) {
    const ref = entry.bookRef as unknown;
    const validRef =
      isPlainObjectRecord(ref) &&
      hasOnlyAllowedKeys(ref, ALLOWED_BOOK_REF_KEYS) &&
      isValidBookRefText((ref as Record<string, unknown>).bookId) &&
      isValidBookRefText((ref as Record<string, unknown>).bookName) &&
      isValidBookRefText((ref as Record<string, unknown>).code) &&
      ((ref as Record<string, unknown>).acbVersion === undefined ||
        (typeof (ref as Record<string, unknown>).acbVersion === 'number' &&
          Number.isInteger((ref as Record<string, unknown>).acbVersion) &&
          ((ref as Record<string, unknown>).acbVersion as number) >= 1));
    if (!validRef) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        `Invalid bookRef metadata on "${swatchName}"`,
      );
    }
  }
  const nameSpec = SYSTEM_SWATCH_SPEC_BY_NAME.get(swatchName);
  let mutationReported = false;
  const reportMutation = (message: string): void => {
    if (mutationReported) return;
    mutationReported = true;
    pushIssue(issues, 'system-swatch-mutation', swatchName, message);
  };

  if (nameSpec !== undefined) {
    if (entry.systemRole !== nameSpec.role) {
      reportMutation(
        `Reserved swatch "${swatchName}" must keep systemRole "${nameSpec.role}"`,
      );
    } else if (!matchesSystemSwatch(entry, nameSpec.swatch)) {
      reportMutation(`Reserved swatch "${swatchName}" was modified from its canonical definition`);
    }
  }

  if (entry.systemRole !== undefined) {
    const roleSpec = SYSTEM_SWATCH_SPEC_BY_ROLE.get(entry.systemRole);
    if (roleSpec === undefined) {
      reportMutation(`Unknown systemRole "${String(entry.systemRole)}" on "${swatchName}"`);
    } else if (roleSpec.name !== swatchName) {
      reportMutation(
        `systemRole "${roleSpec.role}" is only valid on reserved swatch "${roleSpec.name}"`,
      );
    } else if (!matchesSystemSwatch(entry, roleSpec.swatch)) {
      reportMutation(`Reserved swatch "${swatchName}" was modified from its canonical definition`);
    }
  }

  const isLabWithoutCmyk = entry.colorModel === 'lab' && entry.cmyk === undefined;
  if (!isLabWithoutCmyk && !isValidCmyk(entry.cmyk)) {
    pushIssue(issues, 'invalid-cmyk-range', swatchName, 'CMYK channels must be finite numbers in 0–255');
  }

  if (entry.colorModel === 'lab' && entry.lab === undefined) {
    pushIssue(issues, 'missing-lab', swatchName, 'Lab swatch requires a lab value');
  } else if (entry.lab !== undefined && !isValidLab(entry.lab)) {
    pushIssue(
      issues,
      'invalid-lab-range',
      swatchName,
      'Lab values must be L 0–100, a/b -128–127',
    );
  }

  if (isCustomSpotBase(entry)) {
    const rawSpotName = entry.spotName !== undefined ? entry.spotName : swatchName;
    if (typeof rawSpotName !== 'string' || rawSpotName.trim().length === 0) {
      pushIssue(
        issues,
        'invalid-spot-name',
        swatchName,
        'Spot name must not be empty or whitespace-only',
      );
    } else if (
      rawSpotName !== rawSpotName.trim() ||
      INVALID_SPOT_NAME_CHAR_RE.test(rawSpotName) ||
      hasLoneUtf16Surrogate(rawSpotName) ||
      FORBIDDEN_SWATCH_KEYS.has(rawSpotName)
    ) {
      pushIssue(
        issues,
        'invalid-spot-name',
        swatchName,
        `Spot name "${rawSpotName}" must not have leading/trailing whitespace, control characters, lone UTF-16 surrogates, forbidden keys, or PDF delimiters (/ or #)`,
      );
    } else if (getPdfNameInternalByteLength(rawSpotName) > MAX_PDF_NAME_BYTES) {
      pushIssue(
        issues,
        'invalid-spot-name',
        swatchName,
        `Spot name "${rawSpotName}" exceeds ISO 32000-1 §7.3.5 / Annex C.2 127-byte PDF Name internal length limit`,
      );
    } else if (
      rawSpotName === 'default' ||
      FORBIDDEN_ALIAS_TARGETS.has(rawSpotName) ||
      SYSTEM_SWATCH_SPEC_BY_NAME.has(rawSpotName) ||
      isReservedSpotNameInsensitive(rawSpotName)
    ) {
      pushIssue(
        issues,
        'reserved-spot-name',
        swatchName,
        `Spot name "${rawSpotName}" is reserved by system swatches, PDF, or process colorants`,
      );
    } else if (!isValidSpotPlateName(rawSpotName)) {
      pushIssue(
        issues,
        'invalid-spot-name',
        swatchName,
        `Spot name "${rawSpotName}" is not a valid PDF spot plate name`,
      );
    }
  }

  if (entry.colorType === 'process' && entry.spotName !== undefined) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Process swatch "${swatchName}" must not define spotName`,
    );
  }
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Base swatch "${swatchName}" description must be a string`,
    );
  }
  if (entry.linkedExternal !== undefined && typeof entry.linkedExternal !== 'boolean') {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Base swatch "${swatchName}" linkedExternal must be a boolean`,
    );
  }

  if (entry.solidity !== undefined && !isFiniteInRange(entry.solidity, 0, 1)) {
    pushIssue(issues, 'invalid-solidity', swatchName, 'Solidity must be within 0–1');
  }
};

/**
 * Validates a tint swatch's tint range, parent existence, parent kind and cycle safety.
 *
 * @param swatchName - Swatch key in the set.
 * @param entry - Tint swatch entry.
 * @param set - Document swatch set.
 * @param issues - Accumulator for validation findings.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const validateTintSwatch = (
  swatchName: string,
  entry: Extract<ColorSwatchEntry, { kind: 'tint' }>,
  set: CMYKColorSet,
  issues: SwatchGraphIssue[],
): void => {
  if (!hasOnlyAllowedKeys(entry, ALLOWED_TINT_SWATCH_KEYS)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Tint swatch "${swatchName}" contains unexpected extra properties`,
    );
  }
  if (!isFiniteInRange(entry.tint, 0, 100)) {
    pushIssue(issues, 'invalid-tint', swatchName, 'Tint must be a finite number in 0–100');
  }
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Tint swatch "${swatchName}" description must be a string`,
    );
  }

  if (
    typeof entry.parentName !== 'string' ||
    FORBIDDEN_SWATCH_KEYS.has(entry.parentName) ||
    !hasOwnSwatch(set, entry.parentName)
  ) {
    pushIssue(issues, 'missing-parent', swatchName, `Tint parent "${String(entry.parentName)}" does not exist`);
    return;
  }

  const parent = getOwnSwatch(set, entry.parentName);
  if (parent === undefined) {
    pushIssue(issues, 'missing-parent', swatchName, `Tint parent "${entry.parentName}" does not exist`);
    return;
  }
  if (!isPlainObjectRecord(parent)) {
    pushIssue(issues, 'tint-parent-not-base', swatchName, 'Tint parent must be a base swatch');
    return;
  }
  if (isLegacyCmykColor(parent)) {
    return;
  }
  if (parent.kind === 'base') {
    if (parent.systemRole === 'none' || parent.systemRole === 'paper') {
      pushIssue(
        issues,
        'tint-parent-not-base',
        swatchName,
        `Tint parent "${entry.parentName}" (${parent.systemRole}) cannot be tinted`,
      );
    }
    return;
  }
  if (parent.kind === 'tint' && hasTintCycle(swatchName, set)) {
    pushIssue(issues, 'cycle', swatchName, 'Tint parent chain contains a cycle');
    return;
  }
  pushIssue(issues, 'tint-parent-not-base', swatchName, 'Tint parent must be a base swatch');
};

/**
 * Validates a mixed-ink (DeviceN) swatch's channels and component references.
 *
 * @param swatchName - Swatch key in the set.
 * @param entry - Mixed-ink swatch entry.
 * @param set - Document swatch set.
 * @param issues - Accumulator for validation findings.
 * @returns This function does not return a value.
 * @throws This function does not throw.
 */
const validateMixedInkSwatch = (
  swatchName: string,
  entry: Extract<ColorSwatchEntry, { kind: 'mixed-ink' }>,
  set: CMYKColorSet,
  issues: SwatchGraphIssue[],
): void => {
  if (!hasOnlyAllowedKeys(entry, ALLOWED_MIXED_INK_SWATCH_KEYS)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Mixed ink swatch "${swatchName}" contains unexpected extra properties`,
    );
  }
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Mixed ink swatch "${swatchName}" description must be a string`,
    );
  }
  if (entry.groupId !== undefined && !isValidIdentifierString(entry.groupId)) {
    pushIssue(
      issues,
      'invalid-swatch-entry',
      swatchName,
      `Mixed ink swatch "${swatchName}" groupId must be a valid non-empty, unpadded, non-forbidden identifier without lone UTF-16 surrogates`,
    );
  }
  const components = Array.isArray(entry.components) ? entry.components : [];
  if (
    !Array.isArray(entry.components) ||
    components.length < 1 ||
    components.length > MAX_DEVICEN_CHANNELS
  ) {
    pushIssue(
      issues,
      'invalid-channel-count',
      swatchName,
      `Mixed ink requires 1–${MAX_DEVICEN_CHANNELS} components`,
    );
  }

  const seenNames = new Set<string>();
  const duplicateNames = new Set<string>();
  const seenSpotNames = new Set<string>();
  const duplicateSpotNames = new Set<string>();
  let hasSpotComponent = false;

  for (const component of components) {
    if (!isPlainObjectRecord(component)) {
      pushIssue(issues, 'invalid-mixed-component-ref', swatchName, 'Mixed ink component is malformed');
      continue;
    }
    if (!hasOnlyAllowedKeys(component, ALLOWED_MIXED_INK_COMPONENT_KEYS)) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        `Mixed ink component in "${swatchName}" contains unexpected extra properties`,
      );
    }
    const name = typeof component.name === 'string' ? component.name : '';
    const type = component.type;

    if (!isFiniteInRange(component.tint, 0, 100)) {
      pushIssue(
        issues,
        'invalid-tint',
        swatchName,
        `Mixed ink component "${name}" tint must be within 0–100`,
        name,
      );
    }

    if (name.length > 0) {
      if (seenNames.has(name)) {
        if (!duplicateNames.has(name)) {
          duplicateNames.add(name);
          pushIssue(
            issues,
            'duplicate-component',
            swatchName,
            `Mixed ink component "${name}" appears more than once`,
            name,
          );
        }
      } else {
        seenNames.add(name);
      }
    }

    if (type === 'process') {
      if (!PDF_PROCESS_COLORANT_NAMES.has(name)) {
        pushIssue(
          issues,
          'invalid-mixed-component-ref',
          swatchName,
          `Process colorant "${name}" is not one of Cyan/Magenta/Yellow/Black`,
          name,
        );
      }
    } else if (type === 'spot') {
      if (!isValidMixedInkSpotComponent(set, name)) {
        pushIssue(
          issues,
          'invalid-mixed-component-ref',
          swatchName,
          `Spot component "${name}" must reference a non-system spot base swatch with a valid spotName`,
          name,
        );
      } else {
        hasSpotComponent = true;
        const target = getOwnSwatch(set, name);
        if (target && !isLegacyCmykColor(target) && target.kind === 'base') {
          const resolvedSpotName = normalizeSpotPlateKey(target.spotName ?? name);
          if (seenSpotNames.has(resolvedSpotName)) {
            if (!duplicateSpotNames.has(resolvedSpotName)) {
              duplicateSpotNames.add(resolvedSpotName);
              pushIssue(
                issues,
                'duplicate-mixed-ink-spot-name',
                swatchName,
                `Mixed ink resolves duplicate spot colorant name "${target.spotName ?? name}"`,
                name,
              );
            }
          } else {
            seenSpotNames.add(resolvedSpotName);
          }
        }
      }
    } else {
      pushIssue(
        issues,
        'invalid-mixed-component-ref',
        swatchName,
        `Mixed ink component "${name}" has invalid type "${String(type)}"`,
        name,
      );
    }
  }

  if (!hasSpotComponent) {
    pushIssue(
      issues,
      'missing-spot-in-mixed-ink',
      swatchName,
      'Mixed ink must include at least one spot component',
    );
  }
};

/**
 * Validates swatch DAG integrity and value domains for a document color set.
 *
 * Checks performed:
 * - rejects the `'default'` swatch key
 * - validates legacy/base CMYK/Lab/solidity ranges
 * - detects mutation of the four reserved system swatches
 * - enforces tint parent existence, base-only parenting, cycle detection and 0–100 tint
 * - enforces mixed-ink channel count (1–16), unique names, valid process/spot refs and ≥1 spot
 * - rejects reserved PDF spot names (`All`, `None`) for non-registration spots
 *
 * @param set - Document swatch set to validate.
 * @returns All detected issues in swatch iteration order (empty when valid).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * validateSwatchGraph({
 *   Base: { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
 *   Tint: { kind: 'tint', parentName: 'Base', tint: 50 },
 * }); // []
 *
 * validateSwatchGraph({ Tint: { kind: 'tint', parentName: 'Missing', tint: 50 } });
 * // [{ code: 'missing-parent', swatchName: 'Tint', … }]
 * ```
 */
export const validateSwatchGraph = (set: CMYKColorSet): SwatchGraphIssue[] => {
  if (!isPlainObjectRecord(set)) {
    return [
      {
        code: 'invalid-swatch-entry',
        swatchName: '',
        message: 'Swatch set must be a non-null plain object',
      },
    ];
  }
  const issues: SwatchGraphIssue[] = [];
  const allOwnKeys = Object.getOwnPropertyNames(set);

  for (const key of allOwnKeys) {
    if (FORBIDDEN_SWATCH_KEYS.has(key)) {
      pushIssue(
        issues,
        'forbidden-swatch-key',
        key,
        `Swatch key "${key}" is forbidden (prototype pollution guard)`,
      );
    }
  }

  // 저작 단계(@publix/core)는 대소문자만 다른 중복 별색판(BrandRed vs brandred)으로 인한
  // RIP/프리프레스 오인쇄를 방지하기 위해 case-insensitive로 통일한다.
  // (ISO 32000-1 §7.3.5 PDF Name은 대소문자 구분이지만 authoring SSOT가 더 보수적 정책 적용)
  const seenSpotPlates = new Map<string, string>(); // normalizedSpotPlate -> first swatchName
  const snapshottedSet = Object.create(null) as CMYKColorSet;
  const rawEntries: Array<{ swatchName: string; entry: unknown }> = [];
  for (const swatchName of Object.keys(set)) {
    if (FORBIDDEN_SWATCH_KEYS.has(swatchName)) {
      continue;
    }
    const entry: unknown = set[swatchName];
    rawEntries.push({ swatchName, entry });
    if (isPlainObjectRecord(entry)) {
      const rec = entry as Record<string, unknown>;
      const hasKindProp = 'kind' in rec;
      const kindEnumerable = Object.prototype.propertyIsEnumerable.call(rec, 'kind');
      const entryKind: unknown = hasKindProp ? rec.kind : undefined;
      snapshottedSet[swatchName] = snapshotEntryRecord(
        rec,
        entryKind,
        hasKindProp,
        kindEnumerable,
      ) as unknown as ColorSwatchEntry;
    } else if (entry !== undefined) {
      snapshottedSet[swatchName] = entry as ColorSwatchEntry;
    }
  }

  for (const { swatchName, entry } of rawEntries) {
    if (entry === undefined) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        'Swatch entry must not be undefined',
      );
      continue;
    }

    if (swatchName.trim().length === 0 || swatchName !== swatchName.trim()) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        `Swatch key "${swatchName}" must not be empty or have leading/trailing whitespace`,
      );
    } else if (hasControlChar(swatchName) || hasLoneUtf16Surrogate(swatchName)) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        `Swatch key "${swatchName}" must not contain control characters or lone UTF-16 surrogates`,
      );
    }

    if (swatchName === 'default') {
      pushIssue(
        issues,
        'reserved-name-default',
        swatchName,
        'Swatch key "default" is reserved and cannot be used',
      );
    }

    if (!isPlainObjectRecord(entry)) {
      pushIssue(
        issues,
        'invalid-swatch-entry',
        swatchName,
        'Swatch entry must be a non-null plain object',
      );
      continue;
    }

    const entryRecord = snapshottedSet[swatchName] as unknown as Record<string, unknown>;
    const entryKind: unknown = entryRecord.kind;
    if (
      entryKind === undefined &&
      hasOnlyAllowedLegacyKeys(entryRecord, entryKind, true) &&
      typeof entryRecord.c === 'number' && Number.isFinite(entryRecord.c) &&
      typeof entryRecord.m === 'number' && Number.isFinite(entryRecord.m) &&
      typeof entryRecord.y === 'number' && Number.isFinite(entryRecord.y) &&
      typeof entryRecord.k === 'number' && Number.isFinite(entryRecord.k)
    ) {
      if (SYSTEM_SWATCH_SPEC_BY_NAME.has(swatchName)) {
        pushIssue(
          issues,
          'system-swatch-mutation',
          swatchName,
          `Reserved swatch "${swatchName}" must remain a canonical system swatch`,
        );
      }
      if (!isValidCmyk(entryRecord)) {
        pushIssue(
          issues,
          'invalid-cmyk-range',
          swatchName,
          'CMYK channels must be finite numbers in 0–255',
        );
      }
      continue;
    }

    if (
      entryKind === undefined &&
      ('c' in entryRecord || 'm' in entryRecord || 'y' in entryRecord || 'k' in entryRecord)
    ) {
      if (SYSTEM_SWATCH_SPEC_BY_NAME.has(swatchName)) {
        pushIssue(
          issues,
          'system-swatch-mutation',
          swatchName,
          `Reserved swatch "${swatchName}" must remain a canonical system swatch`,
        );
      }
      if (!isValidCmyk(entryRecord)) {
        pushIssue(
          issues,
          'invalid-cmyk-range',
          swatchName,
          'CMYK channels must be finite numbers in 0–255',
        );
      }
      if (!hasOnlyAllowedLegacyKeys(entryRecord, entryKind, true)) {
        pushIssue(
          issues,
          'invalid-swatch-entry',
          swatchName,
          `Legacy CMYK swatch "${swatchName}" contains unexpected extra properties`,
        );
      }
      continue;
    }

    if (SYSTEM_SWATCH_SPEC_BY_NAME.has(swatchName) && entryKind !== 'base') {
      pushIssue(
        issues,
        'system-swatch-mutation',
        swatchName,
        `Reserved swatch "${swatchName}" must remain a canonical system swatch`,
      );
    }

    switch (entryKind) {
      case 'base': {
        const baseEntry = entryRecord as unknown as BaseColorSwatch;
        validateBaseSwatch(swatchName, baseEntry, issues);
        if (isCustomSpotBase(baseEntry)) {
          const effectiveSpotName = baseEntry.spotName !== undefined ? baseEntry.spotName : swatchName;
          if (typeof effectiveSpotName === 'string' && isValidSpotPlateName(effectiveSpotName)) {
            const normalizedSpotPlate = normalizeSpotPlateKey(effectiveSpotName);
            const existingOwner = seenSpotPlates.get(normalizedSpotPlate);
            if (existingOwner !== undefined) {
              pushIssue(
                issues,
                'duplicate-spot-plate-name',
                swatchName,
                `Duplicate spot plate name "${effectiveSpotName}" already defined by swatch "${existingOwner}" (ISO 15930-7 §6.4.3.4)`,
              );
            } else {
              seenSpotPlates.set(normalizedSpotPlate, swatchName);
            }
          }
        }
        break;
      }
      case 'tint':
        validateTintSwatch(swatchName, entryRecord as unknown as TintColorSwatch, snapshottedSet, issues);
        break;
      case 'mixed-ink':
        validateMixedInkSwatch(swatchName, entryRecord as unknown as MixedInkColorSwatch, snapshottedSet, issues);
        break;
      default:
        pushIssue(
          issues,
          'invalid-swatch-entry',
          swatchName,
          `Unknown or missing swatch kind "${String(entryKind)}"`,
        );
        break;
    }
  }

  return issues;
};

/**
 * Collects every swatch key that references `targetName` as a tint parent or
 * mixed-ink spot component name. Process colorant references (`type: 'process'`,
 * e.g. `Cyan`) are PDF process plates, not document swatch references, and are
 * intentionally excluded.
 *
 * @param targetName - Swatch key being removed or renamed.
 * @param set - Document swatch set.
 * @returns Dependent swatch keys in document iteration order.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * collectSwatchDependents('Spot Red', {
 *   'Spot Red': { kind: 'base', colorType: 'spot', colorModel: 'cmyk', cmyk: { c: 0, m: 255, y: 255, k: 0 } },
 *   'Red 50%': { kind: 'tint', parentName: 'Spot Red', tint: 50 },
 *   Mix: { kind: 'mixed-ink', components: [{ name: 'Spot Red', type: 'spot', tint: 100 }, { name: 'Yellow', type: 'process', tint: 100 }] },
 * }); // ['Red 50%', 'Mix']
 * ```
 */
export const collectSwatchDependents = (targetName: string, set: CMYKColorSet): string[] => {
  if (typeof targetName !== 'string' || !isPlainObjectRecord(set)) {
    return [];
  }
  const visited = new Set<string>();
  const queue: string[] = [targetName];
  const entries = Object.entries(set);
  const snapshotted: Array<{
    key: string;
    parentName?: unknown;
    spotComponents?: ReadonlySet<string>;
  }> = [];

  for (const [key, entry] of entries) {
    if (FORBIDDEN_SWATCH_KEYS.has(key) || key === targetName) continue;
    if (!isPlainObjectRecord(entry)) continue;
    const entryRecord = entry as Record<string, unknown>;
    const kind = readOwnEnumerableProp(entryRecord, 'kind');
    if (kind === undefined) continue;
    if (kind === 'tint') {
      snapshotted.push({
        key,
        parentName: readOwnEnumerableProp(entryRecord, 'parentName'),
      });
    } else if (kind === 'mixed-ink') {
      const comps = readOwnEnumerableProp(entryRecord, 'components');
      if (!Array.isArray(comps)) continue;
      const compCount = comps.length;
      const spotNames = new Set<string>();
      for (let i = 0; i < compCount; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(comps, i)) continue;
        const c: unknown = comps[i];
        if (!isPlainObjectRecord(c)) continue;
        const cRec = c as Record<string, unknown>;
        const cType = readOwnEnumerableProp(cRec, 'type');
        const cName = readOwnEnumerableProp(cRec, 'name');
        if (cType === 'spot' && typeof cName === 'string') {
          spotNames.add(cName);
        }
      }
      snapshotted.push({ key, spotComponents: spotNames });
    }
  }

  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const item of snapshotted) {
      if (visited.has(item.key)) continue;
      const depends =
        item.parentName === current ||
        (item.spotComponents !== undefined && item.spotComponents.has(current));
      if (depends) {
        visited.add(item.key);
        queue.push(item.key);
      }
    }
  }
  return snapshotted.filter(({ key }) => visited.has(key)).map(({ key }) => key);
};

/**
 * Mixed Ink의 spot 성분이 유효한 직접 `BaseColorSwatch(colorType === 'spot')`인지 판정한다.
 *
 * 인디자인/PDF DeviceN 표준(P1-L5 확정 정책)에 따라 Tint 체인·다른 Mixed Ink·
 * Process·시스템 스와치·빈/공백/앞뒤 공백/예약어 spotName은 모두 거부하며
 * `layout-element`의 동일 계약과 1:1 정합한다.
 */
export const isValidMixedInkSpotComponent = (
  set: CMYKColorSet,
  componentName: string,
): boolean => {
  if (!isAllowedSpotLookupKey(componentName)) {
    return false;
  }
  const entry = getOwnSwatch(set, componentName);
  if (entry === undefined || !isPlainObjectRecord(entry)) {
    return false;
  }
  const entryRecord = entry as Record<string, unknown>;
  const entryKind = readOwnEnumerableProp(entryRecord, 'kind');
  if (entryKind !== 'base') {
    return false;
  }
  const colorType = readOwnEnumerableProp(entryRecord, 'colorType');
  const systemRole = readOwnEnumerableProp(entryRecord, 'systemRole');
  if (colorType !== 'spot' || systemRole !== undefined) {
    return false;
  }
  const rawSpotName = readOwnEnumerableProp(entryRecord, 'spotName');
  const effectiveSpotName = rawSpotName !== undefined ? rawSpotName : componentName;
  return typeof effectiveSpotName === 'string' && isValidSpotPlateName(effectiveSpotName);
};

const ALLOWED_MIXED_INK_GROUP_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'inks']);
const ALLOWED_MIXED_INK_GROUP_INK_KEYS: ReadonlySet<string> = new Set([
  'name',
  'type',
  'initialPct',
  'repeat',
  'incrementPct',
]);
const MIXED_INK_RAMP_EPSILON = 1e-9;

/**
 * Validates `MixedInkGroupDef[]` definitions against document swatches.
 *
 * @param groups - Mixed ink group definitions to check.
 * @param swatches - Document swatch set used to verify spot references.
 * @returns Validation issues (empty when all groups are valid).
 * @throws This function does not throw.
 */
export const validateMixedInkGroups = (
  groups: readonly MixedInkGroupDef[] | undefined,
  swatches: CMYKColorSet,
): SwatchGraphIssue[] => {
  if (groups === undefined || groups === null) return [];
  if (!Array.isArray(groups)) {
    return [
      {
        code: 'invalid-mixed-ink-group',
        swatchName: '',
        message: 'Mixed ink groups must be an array',
      },
    ];
  }
  if (groups.length === 0) return [];
  const snapshotSwatches: CMYKColorSet = Object.create(null) as CMYKColorSet;
  if (isPlainObjectRecord(swatches)) {
    for (const key of Object.keys(swatches)) {
      if (FORBIDDEN_SWATCH_KEYS.has(key)) continue;
      const entry: unknown = (swatches as Record<string, unknown>)[key];
      if (isPlainObjectRecord(entry)) {
        const hasKindProp = 'kind' in entry;
        const kindEnumerable = Object.prototype.propertyIsEnumerable.call(entry, 'kind');
        const entryKind: unknown = hasKindProp ? entry.kind : undefined;
        snapshotSwatches[key] = snapshotEntryRecord(
          entry,
          entryKind,
          hasKindProp,
          kindEnumerable,
        ) as unknown as ColorSwatchEntry;
      } else if (entry !== undefined) {
        snapshotSwatches[key] = entry as ColorSwatchEntry;
      }
    }
  }
  const issues: SwatchGraphIssue[] = [];
  const seenIds = new Set<string>();
  const groupList = Array.from(groups);

  for (const rawGroup of groupList) {
    if (!isPlainObjectRecord(rawGroup)) {
      pushIssue(issues, 'invalid-mixed-ink-group', '', 'Mixed ink group entry must be a plain object');
      continue;
    }
    const group = snapshotPlainObject(rawGroup) as Record<string, unknown>;
    if (!hasOnlyAllowedKeys(group, ALLOWED_MIXED_INK_GROUP_KEYS)) {
      pushIssue(
        issues,
        'invalid-mixed-ink-group',
        typeof group.name === 'string' ? group.name : typeof group.id === 'string' ? group.id : '',
        'Mixed ink group contains unexpected extra properties',
      );
    }
    const groupId = typeof group.id === 'string' ? group.id : '';
    const groupName = typeof group.name === 'string' ? group.name : '';
    if (groupId.trim().length === 0 || groupId !== groupId.trim()) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, 'Mixed ink group id must not be empty or padded');
    } else if (FORBIDDEN_SWATCH_KEYS.has(groupId)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Forbidden mixed ink group id "${groupId}"`);
    } else if (!isValidIdentifierString(groupId)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Invalid mixed ink group id "${groupId}"`);
    } else if (seenIds.has(groupId)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Duplicate mixed ink group id "${groupId}"`);
    } else {
      seenIds.add(groupId);
    }

    if (groupName.trim().length === 0 || groupName !== groupName.trim()) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupId, 'Mixed ink group name must not be empty or padded');
    } else if (FORBIDDEN_SWATCH_KEYS.has(groupName)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupId, `Forbidden mixed ink group name "${groupName}"`);
    } else if (!isValidIdentifierString(groupName)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupId, `Invalid mixed ink group name "${groupName}"`);
    }

    const rawInks = group.inks;
    if (!Array.isArray(rawInks)) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, 'Mixed ink group must have at least one ink');
      continue;
    }
    const rawInkCount = rawInks.length;
    if (rawInkCount === 0) {
      pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, 'Mixed ink group must have at least one ink');
      continue;
    }
    const inks: unknown[] = Array.from({ length: rawInkCount }, (_, i) =>
      Object.prototype.hasOwnProperty.call(rawInks, i)
        ? snapshotPlainObject(rawInks[i])
        : undefined,
    );
    if (inks.length > MAX_DEVICEN_CHANNELS) {
      pushIssue(
        issues,
        'invalid-channel-count',
        groupName || groupId,
        `Mixed ink group cannot exceed ${MAX_DEVICEN_CHANNELS} channels`,
      );
    }

    const seenInkKeys = new Set<string>();
    const seenSpotNames = new Set<string>();
    let hasSpotInk = false;
    let totalCombinations = 1;
    let combinationsExceeded = false;
    for (const ink of inks) {
      if (!isPlainObjectRecord(ink)) {
        pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, 'Mixed ink group ink entry must be a plain object');
        continue;
      }
      const inkName = typeof ink.name === 'string' ? ink.name : '';
      const inkType = ink.type;
      const initialPct = ink.initialPct;
      const repeat = ink.repeat;
      const incrementPct = ink.incrementPct;
      if (!hasOnlyAllowedKeys(ink, ALLOWED_MIXED_INK_GROUP_INK_KEYS)) {
        pushIssue(
          issues,
          'invalid-mixed-ink-group',
          groupName || groupId,
          `Mixed ink group ink "${inkName}" contains unexpected extra properties`,
          inkName || undefined,
        );
      }
      if (inkName.length > 0) {
        if (seenInkKeys.has(inkName)) {
          pushIssue(
            issues,
            'duplicate-component',
            groupName || groupId,
            `Duplicate ink "${inkName}" in mixed ink group`,
            inkName,
          );
        } else {
          seenInkKeys.add(inkName);
        }
      }
      if (inkType === 'process') {
        if (!PDF_PROCESS_COLORANT_NAMES.has(inkName)) {
          pushIssue(
            issues,
            'invalid-mixed-ink-group',
            groupName || groupId,
            `Invalid process ink name "${inkName}" in mixed ink group`,
            inkName,
          );
        }
      } else if (inkType === 'spot') {
        const target = isAllowedSpotLookupKey(inkName)
          ? getOwnSwatch(snapshotSwatches, inkName)
          : undefined;
        if (
          !isValidMixedInkSpotComponent(snapshotSwatches, inkName) ||
          !isPlainObjectRecord(target) ||
          isLegacyCmykColor(target) ||
          target.kind !== 'base'
        ) {
          pushIssue(
            issues,
            'invalid-mixed-ink-group',
            groupName || groupId,
            `Invalid spot ink reference "${inkName}" in mixed ink group`,
            inkName,
          );
        } else {
          hasSpotInk = true;
          const rawSpotName = typeof target.spotName === 'string' ? target.spotName : inkName;
          const resolvedSpotName = normalizeSpotPlateKey(rawSpotName);
          if (seenSpotNames.has(resolvedSpotName)) {
            pushIssue(
              issues,
              'duplicate-mixed-ink-spot-name',
              groupName || groupId,
              `Duplicate resolved spot colorant "${rawSpotName}" in mixed ink group`,
              inkName,
            );
          } else {
            seenSpotNames.add(resolvedSpotName);
          }
        }
      } else {
        pushIssue(
          issues,
          'invalid-mixed-ink-group',
          groupName || groupId,
          `Invalid ink type "${String(inkType)}" in mixed ink group`,
        );
      }

      const validInitial = isFiniteInRange(initialPct, 0, 100);
      const validRepeat =
        typeof repeat === 'number' && Number.isInteger(repeat) && repeat >= 0 && repeat <= 100;
      const validIncrement = isFiniteInRange(incrementPct, 0, 100);

      if (!validInitial) {
        pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Invalid initialPct for ink "${inkName}"`, inkName);
      }
      if (!validRepeat) {
        pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Invalid repeat count for ink "${inkName}"`, inkName);
      } else if (!combinationsExceeded) {
        const factor = repeat + 1;
        if (totalCombinations > Math.floor(MAX_MIXED_INK_GROUP_COMBINATIONS / factor)) {
          combinationsExceeded = true;
        } else {
          totalCombinations *= factor;
        }
      }
      if (!validIncrement) {
        pushIssue(issues, 'invalid-mixed-ink-group', groupName || groupId, `Invalid incrementPct for ink "${inkName}"`, inkName);
      }
      if (
        validInitial &&
        validRepeat &&
        validIncrement &&
        (initialPct as number) + repeat * (incrementPct as number) > 100 + MIXED_INK_RAMP_EPSILON
      ) {
        pushIssue(
          issues,
          'invalid-mixed-ink-group',
          groupName || groupId,
          `Mixed ink group ramp exceeds 100% for ink "${inkName}"`,
          inkName,
        );
      }
    }
    if (combinationsExceeded) {
      pushIssue(
        issues,
        'invalid-mixed-ink-group',
        groupName || groupId,
        `Mixed ink group generates more than ${MAX_MIXED_INK_GROUP_COMBINATIONS} swatch combinations`,
      );
    }
    if (!hasSpotInk) {
      pushIssue(
        issues,
        'missing-spot-in-mixed-ink',
        groupName || groupId,
        'Mixed ink group must include at least one spot ink',
      );
    }
  }
  return issues;
};

/**
 * Resolves whether a swatch entry ultimately represents a spot ink.
 *
 * `[Registration]` (`systemRole: 'registration'`, PDF `/Separation /All`)
 * returns `false` because it is a system registration swatch (`/All`), not a
 * custom spot ink plate.
 *
 * @param entry - Swatch entry to inspect.
 * @param set - Full swatch set (used to resolve tint parents).
 * @param swatchName - Key of `entry` in `set` (fallback spot plate name).
 * @returns `true` for custom spot bases, tints of spot bases and mixed inks with a spot component.
 * @throws This function does not throw.
 */
const isSpotEntry = (
  entry: ColorSwatchEntry,
  set: CMYKColorSet,
  swatchName: string,
): boolean => {
  if (!isPlainObjectRecord(entry)) return false;
  const entryRecord = entry as Record<string, unknown>;
  const kind = readOwnEnumerableProp(entryRecord, 'kind');
  if (kind === undefined) return false;
  switch (kind) {
    case 'base': {
      const colorType = readOwnEnumerableProp(entryRecord, 'colorType');
      const systemRole = readOwnEnumerableProp(entryRecord, 'systemRole');
      const rawSpotName = readOwnEnumerableProp(entryRecord, 'spotName');
      const effectiveSpotName = rawSpotName !== undefined ? rawSpotName : swatchName;
      return (
        colorType === 'spot' &&
        systemRole === undefined &&
        typeof effectiveSpotName === 'string' &&
        isValidSpotPlateName(effectiveSpotName)
      );
    }
    case 'mixed-ink': {
      const rawComponents = readOwnEnumerableProp(entryRecord, 'components');
      if (!Array.isArray(rawComponents)) {
        return false;
      }
      const componentCount = rawComponents.length;
      if (componentCount < 1 || componentCount > MAX_DEVICEN_CHANNELS) {
        return false;
      }
      const seenNames = new Set<string>();
      const seenSpotNames = new Set<string>();
      let hasSpot = false;
      for (let i = 0; i < componentCount; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(rawComponents, i)) {
          return false;
        }
        const component: unknown = rawComponents[i];
        if (!isPlainObjectRecord(component)) {
          return false;
        }
        const compRec = component as Record<string, unknown>;
        const name = readOwnEnumerableProp(compRec, 'name');
        if (typeof name !== 'string' || name.length === 0) {
          return false;
        }
        const tint = readOwnEnumerableProp(compRec, 'tint');
        if (!isFiniteInRange(tint, 0, 100)) {
          return false;
        }
        if (seenNames.has(name)) {
          return false;
        }
        seenNames.add(name);
        const type = readOwnEnumerableProp(compRec, 'type');
        if (type === 'spot') {
          if (!isValidMixedInkSpotComponent(set, name)) {
            return false;
          }
          const target = getOwnSwatch(set, name) as unknown as Record<string, unknown>;
          const targetSpotName = readOwnEnumerableProp(target, 'spotName');
          const effectiveSpotName = targetSpotName !== undefined ? targetSpotName : name;
          const normalizedSpotKey = normalizeSpotPlateKey(effectiveSpotName as string);
          if (seenSpotNames.has(normalizedSpotKey)) {
            return false;
          }
          seenSpotNames.add(normalizedSpotKey);
          hasSpot = true;
        } else if (type === 'process') {
          if (!PDF_PROCESS_COLORANT_NAMES.has(name)) {
            return false;
          }
        } else {
          return false;
        }
      }
      return hasSpot;
    }
    case 'tint': {
      const parentName = readOwnEnumerableProp(entryRecord, 'parentName');
      if (!isAllowedSpotLookupKey(parentName)) {
        return false;
      }
      const parent = getOwnSwatch(set, parentName);
      if (parent === undefined || !isPlainObjectRecord(parent)) {
        return false;
      }
      const parentRec = parent as Record<string, unknown>;
      const parentKind = readOwnEnumerableProp(parentRec, 'kind');
      if (parentKind !== 'base') {
        return false;
      }
      const parentColorType = readOwnEnumerableProp(parentRec, 'colorType');
      const parentSystemRole = readOwnEnumerableProp(parentRec, 'systemRole');
      const parentSpotName = readOwnEnumerableProp(parentRec, 'spotName');
      const effectiveSpotName = parentSpotName !== undefined ? parentSpotName : parentName;
      return (
        parentColorType === 'spot' &&
        parentSystemRole === undefined &&
        typeof effectiveSpotName === 'string' &&
        isValidSpotPlateName(effectiveSpotName)
      );
    }
    default:
      return false;
  }
};

/**
 * Reports whether a named swatch resolves to a custom spot ink (base spot,
 * tint of a spot base, or mixed ink containing a spot component).
 *
 * `[Registration]` returns `false` because it is a system registration swatch (`/All`),
 * not a custom spot ink plate.
 *
 * @param name - Swatch key to resolve.
 * @param set - Document swatch set.
 * @returns `true` when the swatch is a custom spot or spot-derived swatch; `false` otherwise.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isSpotSwatch('Tint of Spot', set); // true when parent is a spot base
 * isSpotSwatch('Cyan', set); // false for a legacy CMYK/process entry
 * ```
 */
export const isSpotSwatch = (name: string, set: CMYKColorSet): boolean => {
  if (!isAllowedSpotLookupKey(name) || !isPlainObjectRecord(set)) return false;
  const entry = getOwnSwatch(set, name);
  if (entry === undefined) return false;
  return isSpotEntry(entry, set, name);
};
