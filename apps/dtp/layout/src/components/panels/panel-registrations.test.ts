import { describe, expect, it } from 'vitest';
import {
  buildDefaultSidebarTab,
  buildEditorPanels,
  HOST_PANELS,
} from './panel-registrations';

describe('panel-registrations', () => {
  it('registers the host article/image panels with their labels', () => {
    expect(HOST_PANELS.map((panel) => panel.key)).toEqual(['article', 'image']);
    expect(HOST_PANELS.map((panel) => panel.label)).toEqual(['기사', '화상']);
  });

  it('keeps the built-in book panel in the DTP profile', () => {
    const keys = buildEditorPanels('layout').map((panel) => panel.key);
    expect(keys).toContain('book');
    expect(keys).toContain('page');
    expect(keys).toContain('article');
    expect(keys).toContain('image');
  });

  it('defaults the sidebar tab to article for every role', () => {
    expect(buildDefaultSidebarTab('layout')).toBe('article');
    expect(buildDefaultSidebarTab('viewer')).toBe('article');
    expect(buildDefaultSidebarTab('template')).toBe('article');
  });
});
