/**
 * Ink Manager configuration merge helper (WU-SC03-04).
 *
 * Multiple sources can carry an {@link InkManagerConfig} (the document, the
 * book's per-document overrides, and the caller's top-level input). This module
 * provides the single pairwise merge used to collapse them: top-level scalar
 * fields are overridden, while per-ink entries are merged field-by-field so a
 * later source can tune one property of an ink without dropping the rest.
 *
 * @module document-pdf/ink-plan/merge-ink-manager
 */

import type { InkManagerConfig } from '@publix/core';

type InkOverrideMap = NonNullable<InkManagerConfig['inks']>;
type InkOverride = InkOverrideMap[string];

/**
 * Copies own enumerable properties excluding explicit `undefined` values.
 *
 * @param obj - Source object.
 * @returns Partial copy without undefined-valued keys.
 * @throws This function does not throw.
 */
const omitUndefined = <T extends object>(obj: T): Partial<T> => {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
};

/**
 * Normalizes an ink override map by omitting undefined entries and fields.
 *
 * @param inks - Raw per-ink override map.
 * @returns Cleaned override map.
 * @throws This function does not throw.
 */
const normalizeInkOverrides = (inks: InkManagerConfig['inks'] | undefined): InkOverrideMap => {
  const normalized: InkOverrideMap = {};
  for (const [key, value] of Object.entries(inks ?? {})) {
    if (value === undefined) continue;
    const cleaned = omitUndefined(value);
    if (Object.keys(cleaned).length > 0) {
      normalized[key] = cleaned as InkOverride;
    }
  }
  return normalized;
};

/**
 * Normalizes an Ink Manager config by omitting undefined top-level fields and
 * undefined ink entries/fields.
 *
 * @param config - Raw optional Ink Manager config.
 * @returns Cleaned config, or undefined when the input is undefined.
 * @throws This function does not throw.
 */
const normalizeInkManager = (
  config: InkManagerConfig | undefined,
): InkManagerConfig | undefined => {
  if (config === undefined) return undefined;
  const normalized: InkManagerConfig = { ...omitUndefined(config) };
  delete normalized.inks;
  const inks = normalizeInkOverrides(config.inks);
  if (Object.keys(inks).length > 0) normalized.inks = inks;
  return normalized;
};

/**
 * Merges two optional {@link InkManagerConfig} values (`override` wins).
 *
 * Top-level fields come from `override` when present. Per-ink entries are merged
 * field-by-field (`{ ...baseInks[k], ...overrideInks[k] }`). Explicit `undefined`
 * values are ignored so callers cannot erase base values accidentally.
 *
 * @param base - Base configuration (document-level, applied first).
 * @param override - Overriding configuration (caller input, applied second).
 * @returns The merged configuration, or `undefined` when both are `undefined`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * mergeInkManagers(
 *   { inks: { SpotA: { aliasTo: 'SpotB', solidity: 0.9 } } },
 *   { inks: { SpotA: { solidity: 0.7 } }, allSpotsToProcess: true },
 * );
 * // { allSpotsToProcess: true, inks: { SpotA: { aliasTo: 'SpotB', solidity: 0.7 } } }
 * ```
 */
export const mergeInkManagers = (
  base: InkManagerConfig | undefined,
  override: InkManagerConfig | undefined,
): InkManagerConfig | undefined => {
  const normalizedBase = normalizeInkManager(base);
  const normalizedOverride = normalizeInkManager(override);
  if (normalizedBase === undefined) return normalizedOverride;
  if (normalizedOverride === undefined) return normalizedBase;

  const inks: InkOverrideMap = {};
  for (const [key, value] of Object.entries(normalizedBase.inks ?? {})) {
    inks[key] = { ...value };
  }
  for (const [key, value] of Object.entries(normalizedOverride.inks ?? {})) {
    const previous = inks[key];
    inks[key] = previous !== undefined ? { ...previous, ...value } : { ...value };
  }

  const merged: InkManagerConfig = { ...normalizedBase, ...normalizedOverride };
  if (Object.keys(inks).length > 0) {
    merged.inks = inks;
  } else {
    delete merged.inks;
  }
  return merged;
};
