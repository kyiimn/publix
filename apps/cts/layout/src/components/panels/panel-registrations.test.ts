import { describe, expect, it } from 'vitest';
import { buildDefaultSidebarTab, buildEditorPanels } from './panel-registrations';

describe('buildEditorPanels', () => {
  it('returns info/page/frame/frame-props/style/preflight/index/cross-references + host panels in order for the layout role', () => {
    expect(buildEditorPanels('layout').map((panel) => panel.key)).toEqual([
      'info',
      'page',
      'frame',
      'frame-props',
      'style',
      'preflight',
      'index',
      'cross-references',
      'article',
      'image',
      'pattern',
      'ad',
    ]);
  });

  it('returns only info/page/ad for the ad role', () => {
    expect(buildEditorPanels('ad').map((panel) => panel.key)).toEqual(['info', 'page', 'ad']);
  });
});

describe('buildDefaultSidebarTab', () => {
  it("returns 'ad' for the ad role", () => {
    expect(buildDefaultSidebarTab('ad')).toBe('ad');
  });

  it("returns 'article' for non-ad roles", () => {
    expect(buildDefaultSidebarTab('layout')).toBe('article');
    expect(buildDefaultSidebarTab('template')).toBe('article');
    expect(buildDefaultSidebarTab('header')).toBe('article');
  });
});
