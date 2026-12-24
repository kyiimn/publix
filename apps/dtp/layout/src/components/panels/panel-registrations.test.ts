import { describe, expect, it } from 'vitest';
import {
  buildDefaultSidebarTab,
  buildEditorPanels,
  buildTemplateEditorDefaultTab,
  buildTemplateEditorPanels,
  HOST_PANELS,
} from './panel-registrations';

describe('panel-registrations', () => {
  it('registers the host article/image panels with their labels', () => {
    expect(HOST_PANELS.map((panel) => panel.key)).toEqual(['article', 'image']);
    expect(HOST_PANELS.map((panel) => panel.label)).toEqual(['기사', '화상']);
  });

  it('keeps the built-in book panel in the DTP profile', () => {
    expect(buildEditorPanels('layout').map((panel) => panel.key)).toEqual([
      'info',
      'page',
      'frame',
      'frame-props',
      'style',
      'preflight',
      'index',
      'cross-references',
      'book',
      'article',
      'image',
    ]);
  });

  it('defaults the sidebar tab to article for every role', () => {
    expect(buildDefaultSidebarTab('layout')).toBe('article');
    expect(buildDefaultSidebarTab('viewer')).toBe('article');
    expect(buildDefaultSidebarTab('template')).toBe('article');
  });

  it('builds template editor panels as built-ins minus book, without host panels', () => {
    expect(buildTemplateEditorPanels().map((panel) => panel.key)).toEqual([
      'info',
      'page',
      'frame',
      'frame-props',
      'style',
      'preflight',
      'index',
      'cross-references',
    ]);
    const keys = buildTemplateEditorPanels().map((panel) => panel.key);
    expect(keys).not.toContain('book');
    expect(keys).not.toContain('article');
    expect(keys).not.toContain('image');
  });

  it('defaults the template editor sidebar tab to page', () => {
    expect(buildTemplateEditorDefaultTab()).toBe('page');
  });
});
