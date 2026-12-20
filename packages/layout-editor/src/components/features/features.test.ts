import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEATURES,
  DTP_PROFILE,
  NEWSPAPER_PROFILE,
  resolveFeatures,
} from '../features/features';

describe('resolveFeatures', () => {
  it('returns defaults with data merge off when called with no args', (): void => {
    expect(resolveFeatures()).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false, book: false });
  });

  it('overrides only the specified fields (partial override)', (): void => {
    expect(resolveFeatures({ pages: false })).toEqual({ pages: false, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false, book: false });
  });

  it('resolves NEWSPAPER_PROFILE (all false) and DTP_PROFILE (all true)', (): void => {
    expect(resolveFeatures(NEWSPAPER_PROFILE)).toEqual({ pages: false, crossPageSpan: false, bleed: false, masterPages: false, absoluteInsertDefault: false, rulersAndGuides: false, alignAndDistribute: false, styleAndColorEditing: false, lineTool: false, lists: false, findReplace: false, tableAutoGrowAndSplit: false, toc: false, footnotes: false, index: false, crossReferences: false, dataMerge: false, book: false });
    expect(resolveFeatures(DTP_PROFILE)).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: true, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: true, book: true });
    expect(resolveFeatures({ ...NEWSPAPER_PROFILE, styleAndColorEditing: true }).styleAndColorEditing).toBe(true);
  });

  it('exports DEFAULT_FEATURES with data merge off', (): void => {
    expect(DEFAULT_FEATURES).toEqual({ pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false, book: false });
  });
});
