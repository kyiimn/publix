import { describe, expect, it } from 'vitest';
import { FORBIDDEN_ALIAS_TARGETS, type LabColor } from '@publix/core';
import {
  applyTintToRgb as imagingApplyTintToRgb,
  blendSubtractiveInksToRgb as imagingBlendSubtractiveInksToRgb,
  labD50ToSrgb as imagingLabD50ToSrgb,
} from '@publix/imaging';
import {
  INVALID_ALIAS_TARGETS,
  applyTintToRgb as layoutApplyTintToRgb,
  blendSubtractiveInksToRgb as layoutBlendSubtractiveInksToRgb,
  labD50ToSrgb as layoutLabD50ToSrgb,
  synchronizeBookDocument,
  type DocumentData,
  type InkManagerConfig,
} from 'layout-element/engine';
import { mergeInkManagers } from './merge-ink-manager.js';

const LAB_VECTORS: LabColor[] = [
  { l: 100, a: 0, b: 0 },
  { l: 0, a: 0, b: 0 },
  { l: 53, a: 80, b: 67 },
  { l: 58, a: 60, b: 50 },
  { l: 42, a: -25, b: 35 },
  { l: 72, a: 12, b: -44 },
  { l: 28, a: 38, b: -18 },
];

const RGB_VECTORS = [
  { r: 0, g: 0, b: 0 },
  { r: 255, g: 255, b: 255 },
  { r: 10, g: 200, b: 30 },
  { r: 128, g: 64, b: 192 },
];

const INK_SETS = [
  [
    { rgb: { r: 0, g: 255, b: 255 }, tintPct: 100 },
    { rgb: { r: 255, g: 255, b: 0 }, tintPct: 100 },
  ],
  [
    { rgb: { r: 0, g: 255, b: 255 }, tintPct: 25 },
    { rgb: { r: 255, g: 255, b: 0 }, tintPct: 50 },
    { rgb: { r: 255, g: 0, b: 255 }, tintPct: 75 },
  ],
  [{ rgb: { r: 10, g: 20, b: 30 }, tintPct: 40 }],
];

describe('cross-package SSOT parity', () => {
  it('keeps forbidden ink alias target sets identical across packages', () => {
    expect([...INVALID_ALIAS_TARGETS].sort()).toEqual([...FORBIDDEN_ALIAS_TARGETS].sort());
  });

  it('keeps Lab/tint/subtractive RGB conversion numerics identical', () => {
    for (const lab of LAB_VECTORS) {
      const layout = layoutLabD50ToSrgb(lab);
      const imaging = imagingLabD50ToSrgb(lab);
      expect(Math.abs(layout.r - imaging.r)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(layout.g - imaging.g)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(layout.b - imaging.b)).toBeLessThanOrEqual(1e-9);
      expect(layout.outOfGamut).toBe(imaging.outOfGamut);
    }

    for (const rgb of RGB_VECTORS) {
      for (const tint of [0, 25, 50, 100]) {
        const layout = layoutApplyTintToRgb(rgb, tint);
        const imaging = imagingApplyTintToRgb(rgb, tint);
        expect(Math.abs(layout.r - imaging.r)).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(layout.g - imaging.g)).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(layout.b - imaging.b)).toBeLessThanOrEqual(1e-9);
      }
    }

    for (const inks of INK_SETS) {
      const layout = layoutBlendSubtractiveInksToRgb(inks);
      const imaging = imagingBlendSubtractiveInksToRgb(inks);
      expect(Math.abs(layout.r - imaging.r)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(layout.g - imaging.g)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(layout.b - imaging.b)).toBeLessThanOrEqual(1e-9);
    }
  });

  it('keeps InkManagerConfig merge rules identical between book-sync and mergeInkManagers', () => {
    const swatch = {
      kind: 'base' as const,
      colorType: 'spot' as const,
      colorModel: 'cmyk' as const,
      cmyk: { c: 0, m: 100, y: 0, k: 0 },
      spotName: 'SpotB',
    };
    const makeDoc = (id: string): DocumentData => ({
      id,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      colors: { SpotB: swatch },
    });

    const targetInkManager: InkManagerConfig = {
      allSpotsToProcess: true,
      useStandardLabValues: false,
      overprintBlack100: true,
      defaultOverprintMode: 1,
      inks: {
        SpotA: { aliasTo: 'SpotB', solidity: 0.9, printingOrder: 1 },
      },
    };
    const sourceInkManager = {
      allSpotsToProcess: false,
      useStandardLabValues: true,
      overprintBlack100: false,
      defaultOverprintMode: 0,
      inks: {
        SpotA: {
          solidity: 0.7,
          aliasTo: undefined,
          printingOrder: undefined,
        },
      },
    } as unknown as InkManagerConfig;

    const source: DocumentData = { ...makeDoc('source'), inkManager: sourceInkManager };
    const target: DocumentData = { ...makeDoc('target'), inkManager: targetInkManager };
    const { document: synced } = synchronizeBookDocument(source, target, {});
    const merged = mergeInkManagers(targetInkManager, sourceInkManager);

    const expected: InkManagerConfig = {
      allSpotsToProcess: false,
      useStandardLabValues: true,
      overprintBlack100: false,
      defaultOverprintMode: 0,
      inks: {
        SpotA: { aliasTo: 'SpotB', solidity: 0.7, printingOrder: 1 },
      },
    };
    expect(synced.inkManager).toEqual(expected);
    expect(merged).toEqual(expected);
    expect(synced.inkManager).toEqual(merged);
  });
});
