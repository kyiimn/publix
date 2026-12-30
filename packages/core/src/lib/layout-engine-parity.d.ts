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
    getCSSColor(name: string, tint?: number): string;
    getPrintColorSpec(name: string, options?: Record<string, unknown>): { kind: string };
  }
  export const combineSubtractiveTintPercent: (
    existingTint: number,
    addedTint: number,
  ) => number;
  export const isLegacyCmykColor: (entry: unknown) => boolean;
  export const isValidMixedInkSpotComponent: (
    colors: Record<string, unknown> | undefined,
    componentName: string,
  ) => boolean;
  export const normalizeSpotColorantName: (raw: string | undefined) => string | null;
  export const normalizeSwatchEntry: (entry: unknown) => unknown;
  export const sanitizeSwatchForSerialization: (entry: unknown) => unknown;
}

declare module '@layout-engine/tint.js' {
  export const clampTintPercent: (tint: number | undefined | null) => number;
  export const clampUnitTint: (tint: number | undefined | null) => number;
}

declare module '@layout-engine/color-conversion.js' {
  export function opacityToHex(opacity: number): string;
  export function labD50ToSrgb(lab: unknown): {
    r: number;
    g: number;
    b: number;
    outOfGamut: boolean;
  };
  export function applyTintToRgb(rgb: unknown, tintPct: number): {
    r: number;
    g: number;
    b: number;
  };
  export function blendSubtractiveInksToRgb(inks: unknown): {
    r: number;
    g: number;
    b: number;
  };
  export function rgbToHex(rgb: unknown): string;
  export function hexToRgb(hex: unknown): { r: number; g: number; b: number } | null;
}

declare module '@layout-engine/document-normalize.js' {
  export function normalizeDocumentData(doc: unknown): {
    mixedInkGroups?: Array<{ id: string; name: string; inks: Array<{ name: string; type: string }> }>;
    inkManager?: { inks?: Record<string, { aliasTo?: string }> };
  };
}

declare module '@layout-engine/color-references.js' {
  export function findUnusedSwatches(doc: unknown): string[];
  export function collectSwatchInternalReferences(set: unknown): Set<string>;
  export function normalizeColorSetEntries(set: unknown): Record<string, unknown>;
  export function renameColorInDocumentData(doc: unknown, oldName: string, newName: string): unknown;
  export function replaceColorInDocumentData(doc: unknown, oldName: string, newName: string): unknown;
  export function mergeColorsInDocumentData(doc: unknown, sourceNames: string[], targetName: string): unknown;
}
