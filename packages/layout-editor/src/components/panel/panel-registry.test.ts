import { describe, expect, it } from 'vitest';
import { BUILTIN_PANELS } from '../panel/panel-registry';

describe('BUILTIN_PANELS', () => {
  it('registers info first, then page, frame, frame-props, style, preflight, index, cross-references, and book, in order, with their labels', () => {
    expect(BUILTIN_PANELS.map((panel) => panel.key)).toEqual(['info', 'page', 'frame', 'frame-props', 'style', 'preflight', 'index', 'cross-references', 'book']);
    expect(BUILTIN_PANELS.map((panel) => panel.label)).toEqual(['정보', '페이지', '프레임', '속성', '스타일', '검수', '색인', '상호 참조', '북']);
  });

  it('gives every built-in panel an icon for the collapsed rail', () => {
    expect(BUILTIN_PANELS.filter((panel) => panel.icon === undefined).map((panel) => panel.key)).toEqual([]);
  });
});
