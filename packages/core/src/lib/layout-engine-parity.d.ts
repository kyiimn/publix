/**
 * Minimal type surface for the real layout-element engine modules exercised by
 * `cross-package-ssot-parity.test.ts`. Vitest resolves `@layout-engine/*` to
 * the actual layout-element source; this ambient declaration keeps core's
 * NodeNext typecheck scoped to core while still asserting the cross-package
 * return contracts at the call sites.
 */
declare module '@layout-engine/color-resolver.js' {
  export class ColorResolver {
    init(colorSet: Record<string, unknown>): void;
    isSpot(name: string): boolean;
    getPrintColorSpec(name: string, options?: Record<string, unknown>): { kind: string };
  }
  export const combineSubtractiveTintPercent: (
    existingTint: number,
    addedTint: number,
  ) => number;
  export const isLegacyCmykColor: (entry: unknown) => boolean;
  export const normalizeSpotColorantName: (raw: string | undefined) => string | null;
  export const normalizeSwatchEntry: (entry: unknown) => unknown;
  export const sanitizeSwatchForSerialization: (entry: unknown) => unknown;
}

declare module '@layout-engine/tint.js' {
  export const clampTintPercent: (tint: number | undefined | null) => number;
  export const clampUnitTint: (tint: number | undefined | null) => number;
}
