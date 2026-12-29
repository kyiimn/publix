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
  MAX_DEVICEN_CHANNELS,
  PDF_PROCESS_COLORANT_NAMES,
  PDF_RESERVED_SPOT_NAMES,
  createDefaultSystemSwatches,
  isLegacyCmykColor,
  type BaseColorSwatch,
  type CMYKColorSet,
  type ColorSwatchEntry,
  type SystemSwatchRole,
} from './color-swatch.js';

/** Issue codes reported by {@link validateSwatchGraph}. */
export type SwatchGraphIssueCode =
  | 'reserved-name-default'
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
  | 'missing-spot-in-mixed-ink'
  | 'invalid-mixed-component-ref'
  | 'reserved-spot-name'
  | 'invalid-solidity';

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
  Object.prototype.hasOwnProperty.call(set, key);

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
  if (typeof cmyk !== 'object' || cmyk === null) return false;
  const record = cmyk as Record<string, unknown>;
  return (
    isFiniteInRange(record['c'], 0, 255) &&
    isFiniteInRange(record['m'], 0, 255) &&
    isFiniteInRange(record['y'], 0, 255) &&
    isFiniteInRange(record['k'], 0, 255)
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
  if (typeof lab !== 'object' || lab === null) return false;
  const record = lab as Record<string, unknown>;
  return (
    isFiniteInRange(record['l'], 0, 100) &&
    isFiniteInRange(record['a'], -128, 127) &&
    isFiniteInRange(record['b'], -128, 127)
  );
};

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
  if (entry.systemRole !== expected.systemRole) return false;
  if (entry.colorType !== expected.colorType) return false;
  if (entry.colorModel !== expected.colorModel) return false;
  if ((entry.spotName ?? undefined) !== (expected.spotName ?? undefined)) return false;
  if ((entry.description ?? undefined) !== (expected.description ?? undefined)) return false;
  if (entry.inkType !== expected.inkType || entry.solidity !== expected.solidity ||
      entry.linkedExternal !== expected.linkedExternal) return false;
  if (entry.bookRef !== expected.bookRef && (
    !entry.bookRef || !expected.bookRef ||
    entry.bookRef.bookId !== expected.bookRef.bookId ||
    entry.bookRef.bookName !== expected.bookRef.bookName ||
    entry.bookRef.code !== expected.bookRef.code ||
    entry.bookRef.acbVersion !== expected.bookRef.acbVersion
  )) return false;
  if (entry.lab !== expected.lab && (
    !entry.lab || !expected.lab ||
    entry.lab.l !== expected.lab.l || entry.lab.a !== expected.lab.a || entry.lab.b !== expected.lab.b
  )) return false;
  const cmyk = entry.cmyk;
  if (typeof cmyk !== 'object' || cmyk === null) return false;
  return (
    cmyk.c === expected.cmyk.c &&
    cmyk.m === expected.cmyk.m &&
    cmyk.y === expected.cmyk.y &&
    cmyk.k === expected.cmyk.k
  );
};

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
  for (;;) {
    const current = getOwnSwatch(set, currentName);
    if (current === undefined || isLegacyCmykColor(current) || current.kind !== 'tint') {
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

  if (!isValidCmyk(entry.cmyk)) {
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

  if (entry.colorType === 'spot' && entry.systemRole !== 'registration') {
    const effectiveSpotName = entry.spotName ?? swatchName;
    if (
      PDF_RESERVED_SPOT_NAMES.has(effectiveSpotName) ||
      PDF_PROCESS_COLORANT_NAMES.has(effectiveSpotName)
    ) {
      pushIssue(
        issues,
        'reserved-spot-name',
        swatchName,
        `Spot name "${effectiveSpotName}" is reserved by PDF or process colorants`,
      );
    }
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
  if (!isFiniteInRange(entry.tint, 0, 100)) {
    pushIssue(issues, 'invalid-tint', swatchName, 'Tint must be a finite number in 0–100');
  }

  if (typeof entry.parentName !== 'string' || !hasOwnSwatch(set, entry.parentName)) {
    pushIssue(issues, 'missing-parent', swatchName, `Tint parent "${String(entry.parentName)}" does not exist`);
    return;
  }

  const parent = getOwnSwatch(set, entry.parentName);
  if (parent === undefined) {
    pushIssue(issues, 'missing-parent', swatchName, `Tint parent "${entry.parentName}" does not exist`);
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
  let hasSpotComponent = false;

  for (const component of components) {
    if (typeof component !== 'object' || component === null) {
      pushIssue(issues, 'invalid-mixed-component-ref', swatchName, 'Mixed ink component is malformed');
      continue;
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
      const target = getOwnSwatch(set, name);
      if (
        SYSTEM_SWATCH_SPEC_BY_NAME.has(name) ||
        target === undefined ||
        isLegacyCmykColor(target) ||
        target.kind !== 'base' ||
        target.colorType !== 'spot' ||
        target.systemRole !== undefined
      ) {
        pushIssue(
          issues,
          'invalid-mixed-component-ref',
          swatchName,
          `Spot component "${name}" must reference a non-system spot base swatch`,
          name,
        );
      } else {
        hasSpotComponent = true;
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
  const issues: SwatchGraphIssue[] = [];

  for (const swatchName of Object.keys(set)) {
    const entry = set[swatchName];
    if (entry === undefined) continue;

    if (swatchName === 'default') {
      pushIssue(
        issues,
        'reserved-name-default',
        swatchName,
        'Swatch key "default" is reserved and cannot be used',
      );
    }

    if (isLegacyCmykColor(entry)) {
      if (SYSTEM_SWATCH_SPEC_BY_NAME.has(swatchName)) {
        pushIssue(
          issues,
          'system-swatch-mutation',
          swatchName,
          `Reserved swatch "${swatchName}" must remain a canonical system swatch`,
        );
      }
      if (!isValidCmyk(entry)) {
        pushIssue(
          issues,
          'invalid-cmyk-range',
          swatchName,
          'CMYK channels must be finite numbers in 0–255',
        );
      }
      continue;
    }

    if (typeof entry !== 'object' || entry === null) {
      continue;
    }

    if (SYSTEM_SWATCH_SPEC_BY_NAME.has(swatchName) && entry.kind !== 'base') {
      pushIssue(
        issues,
        'system-swatch-mutation',
        swatchName,
        `Reserved swatch "${swatchName}" must remain a canonical system swatch`,
      );
    }

    switch (entry.kind) {
      case 'base':
        validateBaseSwatch(swatchName, entry, issues);
        break;
      case 'tint':
        validateTintSwatch(swatchName, entry, set, issues);
        break;
      case 'mixed-ink':
        validateMixedInkSwatch(swatchName, entry, set, issues);
        break;
      default:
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
  const dependents: string[] = [];
  for (const [key, entry] of Object.entries(set)) {
    if (isLegacyCmykColor(entry)) continue;
    if (entry.kind === 'tint' && entry.parentName === targetName) {
      dependents.push(key);
      continue;
    }
    if (
      entry.kind === 'mixed-ink' &&
      Array.isArray(entry.components) &&
      entry.components.some(
        (component) => component.type === 'spot' && component.name === targetName,
      )
    ) {
      dependents.push(key);
    }
  }
  return dependents;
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
 * @param visited - Tint keys already visited (cycle guard).
 * @returns `true` for custom spot bases, tints of spot bases and mixed inks with a spot component.
 * @throws This function does not throw.
 */
/**
 * Mixed Ink의 spot 성분이 Base 별색 또는 그 Tint 체인인지 판정한다.
 * 다른 Mixed Ink 중첩은 허용하지 않으며 layout-element의 동일 계약과 정합한다.
 */
export const isValidMixedInkSpotComponent = (
  set: CMYKColorSet,
  componentName: string,
): boolean => {
  let name = componentName;
  const visited = new Set<string>();
  while (true) {
    if (!name || visited.has(name) || SYSTEM_SWATCH_SPEC_BY_NAME.has(name)) return false;
    visited.add(name);
    const entry = getOwnSwatch(set, name);
    if (entry === undefined || isLegacyCmykColor(entry) || typeof entry !== 'object' || entry === null) {
      return false;
    }
    if (entry.kind === 'base') {
      const effectiveSpotName = entry.spotName ?? name;
      return (
        entry.colorType === 'spot' &&
        entry.systemRole === undefined &&
        !PDF_RESERVED_SPOT_NAMES.has(effectiveSpotName) &&
        !PDF_PROCESS_COLORANT_NAMES.has(effectiveSpotName)
      );
    }
    if (entry.kind !== 'tint') return false;
    if (typeof entry.parentName !== 'string') return false;
    name = entry.parentName;
  }
};

const isSpotEntry = (
  entry: ColorSwatchEntry,
  set: CMYKColorSet,
  visited: Set<string>,
  swatchName: string,
): boolean => {
  if (isLegacyCmykColor(entry)) return false;
  if (typeof entry !== 'object' || entry === null) return false;
  switch (entry.kind) {
    case 'base': {
      const effectiveSpotName = entry.spotName ?? swatchName;
      return (
        entry.colorType === 'spot' &&
        entry.systemRole === undefined &&
        !PDF_RESERVED_SPOT_NAMES.has(effectiveSpotName) &&
        !PDF_PROCESS_COLORANT_NAMES.has(effectiveSpotName)
      );
    }
    case 'mixed-ink':
      return (
        Array.isArray(entry.components) &&
        entry.components.some((component) =>
          component?.type === 'spot' &&
          typeof component.name === 'string' &&
          isValidMixedInkSpotComponent(set, component.name),
        )
      );
    case 'tint': {
      const parentName = entry.parentName;
      if (typeof parentName !== 'string' || visited.has(parentName) || SYSTEM_SWATCH_SPEC_BY_NAME.has(parentName)) return false;
      visited.add(parentName);
      const parent = getOwnSwatch(set, parentName);
      return parent !== undefined && isSpotEntry(parent, set, visited, parentName);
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
  if (SYSTEM_SWATCH_SPEC_BY_NAME.has(name)) return false;
  const entry = getOwnSwatch(set, name);
  if (entry === undefined) return false;
  return isSpotEntry(entry, set, new Set([name]), name);
};
