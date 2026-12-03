import { describe, expect, it } from 'vitest';
import { BUILTIN_PANELS } from '../panel/panel-registry';

describe('BUILTIN_PANELS', () => {
  it('registers page, frame, style, and preflight, in order, with their labels', () => {
    expect(BUILTIN_PANELS.map((panel) => panel.key)).toEqual(['page', 'frame', 'style', 'preflight']);
    expect(BUILTIN_PANELS.map((panel) => panel.label)).toEqual(['페이지', '프레임', '스타일', '검수']);
  });
});
