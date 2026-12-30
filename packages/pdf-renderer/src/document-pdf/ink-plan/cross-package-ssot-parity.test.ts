import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_ALIAS_TARGETS,
  getEncodedPdfNameByteLength,
  getPdfNameInternalByteLength,
  isSpotSwatch,
  isValidMixedInkSpotComponent,
  isValidSpotPlateName,
  validateSwatchGraph,
  type BaseColorSwatch,
  type LabColor,
} from '@publix/core';
import {
  applyTintToRgb as imagingApplyTintToRgb,
  blendSubtractiveInksToRgb as imagingBlendSubtractiveInksToRgb,
  encodePdfSpotName,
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
import { resolveInkPlan } from './resolve-ink-plan.js';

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

  it('keeps encoded PDF Name length and isValidSpotPlateName in parity across core, imaging, and pdf-renderer (P20-T16)', async () => {
    const lengthVectors = [
      'PANTONE 185 C',
      'A'.repeat(127),
      'Spot(1) [2] <3> {4} %5 /6 #7',
      '가'.repeat(14),
      '가'.repeat(15),
      '가'.repeat(42),
      '🎨Spot',
    ];
    for (const raw of lengthVectors) {
      expect(getEncodedPdfNameByteLength(raw)).toBe(
        Buffer.byteLength(encodePdfSpotName(raw), 'ascii'),
      );
      expect(getPdfNameInternalByteLength(raw)).toBe(
        Buffer.byteLength(raw, 'utf8'),
      );
    }
    // ISO 32000-1 §7.3.5 / Annex C.2: internal UTF-8 length > 127 bytes rejected by encodePdfSpotName (WU-P30-08)
    for (const overLimit of ['A'.repeat(128), '가'.repeat(43)]) {
      expect(getPdfNameInternalByteLength(overLimit)).toBeGreaterThan(127);
      expect(() => encodePdfSpotName(overLimit)).toThrow(/127/);
    }

    const plateVectors = [
      '[Registration]',
      '[Black]',
      '[None]',
      '[Paper]',
      'default',
      '__proto__',
      'constructor',
      'prototype',
      '가'.repeat(14),
      '가'.repeat(15),
      '가'.repeat(42),
      '가'.repeat(43),
      'Spot\uD800Red',
      'A'.repeat(127),
      'A'.repeat(128),
    ];
    const alt = { model: 'cmyk' as const, cmyk: { c: 0, m: 255, y: 255, k: 0 } };
    for (const name of plateVectors) {
      const expectedValid = isValidSpotPlateName(name);
      const swatch: BaseColorSwatch = {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 255, y: 255, k: 0 },
        spotName: name,
      };
      const set = { MySpot: swatch };
      expect(validateSwatchGraph(set).length === 0).toBe(expectedValid);
      expect(isSpotSwatch('MySpot', set)).toBe(expectedValid);
      expect(isValidMixedInkSpotComponent(set, 'MySpot')).toBe(expectedValid);

      const planPromise = resolveInkPlan({
        pages: [[{
          type: 'rect',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          colorSpec: { kind: 'spot', spotName: name, tint: 100, alternate: alt },
        } as unknown as Parameters<typeof resolveInkPlan>[0]['pages'][number][number]]],
        spotColorPolicy: 'preserve',
        pdfStandard: 'PDFX4',
      });
      if (expectedValid) {
        await expect(planPromise).resolves.toBeDefined();
      } else {
        await expect(planPromise).rejects.toThrow();
      }
    }
  });
});
