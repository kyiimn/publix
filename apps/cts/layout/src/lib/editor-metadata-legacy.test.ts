import { describe, expect, it } from 'vitest';
import { migrateLegacyEditorMetadata } from './editor-metadata-legacy';

describe('migrateLegacyEditorMetadata', () => {
  it('maps legacy desk filters to panelStates', () => {
    const result = migrateLegacyEditorMetadata({
      sidebarTab: 'article',
      articleFilters: { pubDate: '20261119' },
      imageFilters: { imageType: 'CUT' },
      adFilters: { adRegionUid: 'r1' },
    });
    expect(result?.panelStates).toEqual({
      article: { pubDate: '20261119' },
      image: { imageType: 'CUT' },
      ad: { adRegionUid: 'r1' },
    });
  });

  it('keeps existing panelStates over legacy fields', () => {
    const result = migrateLegacyEditorMetadata({
      panelStates: { article: { pubDate: '20261120' } },
      articleFilters: { pubDate: '20261119' },
    });
    expect(result?.panelStates).toEqual({ article: { pubDate: '20261120' } });
  });

  it('is a no-op for new data without legacy fields', () => {
    const result = migrateLegacyEditorMetadata({ panelStates: { ad: { isFixed: 'fixed' } } });
    expect(result?.panelStates).toEqual({ ad: { isFixed: 'fixed' } });
  });

  it('returns undefined for non-object input', () => {
    expect(migrateLegacyEditorMetadata(undefined)).toBeUndefined();
    expect(migrateLegacyEditorMetadata(null)).toBeUndefined();
    expect(migrateLegacyEditorMetadata('str')).toBeUndefined();
    expect(migrateLegacyEditorMetadata([1, 2])).toBeUndefined();
  });
});
