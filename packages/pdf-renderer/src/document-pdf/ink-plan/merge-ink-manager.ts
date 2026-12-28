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

/**
 * Merges two optional {@link InkManagerConfig} values (`override` wins).
 *
 * Top-level fields come from `override` when present. Per-ink entries are merged
 * field-by-field (`{ ...baseInks[k], ...overrideInks[k] }`).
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
  if (base === undefined) return override;
  if (override === undefined) return base;

  const baseInks = base.inks ?? {};
  const overrideInks = override.inks ?? {};
  const inks: Record<string, NonNullable<InkManagerConfig['inks']>[string]> = { ...baseInks };
  for (const [key, value] of Object.entries(overrideInks)) {
    const previous = inks[key];
    inks[key] = previous !== undefined ? { ...previous, ...value } : { ...value };
  }

  return {
    ...base,
    ...override,
    ...(Object.keys(inks).length > 0 && { inks }),
  };
};
