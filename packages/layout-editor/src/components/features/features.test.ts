import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEATURES,
  DTP_PROFILE,
  NEWSPAPER_PROFILE,
  resolveFeatures,
} from '../features/features';

describe('resolveFeatures', () => {
  it('returns all-ON defaults when called with no args', () => {
    expect(resolveFeatures()).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true });
  });

  it('overrides only the specified fields (partial override)', () => {
    expect(resolveFeatures({ pages: false })).toEqual({ pages: false, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true });
  });

  it('resolves NEWSPAPER_PROFILE (all false) and DTP_PROFILE (all true)', () => {
    expect(resolveFeatures(NEWSPAPER_PROFILE)).toEqual({ pages: false, crossPageSpan: false, bleed: false, masterPages: false, absoluteInsertDefault: false, rulersAndGuides: false, alignAndDistribute: false, styleAndColorEditing: false, lineTool: false, lists: false, findReplace: false, tableAutoGrowAndSplit: false });
    expect(resolveFeatures(DTP_PROFILE)).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: true, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true });
    expect(resolveFeatures({ ...NEWSPAPER_PROFILE, styleAndColorEditing: true }).styleAndColorEditing).toBe(true);
  });

  it('exports DEFAULT_FEATURES as all-ON', () => {
    expect(DEFAULT_FEATURES).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true });
  });
});
