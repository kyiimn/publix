import { describe, expect, it } from 'vitest';
import { BUILTIN_PANELS } from '../panel/panel-registry';

describe('BUILTIN_PANELS', () => {
  it('registers page, frame, and preflight, in order, with their labels', () => {
    expect(BUILTIN_PANELS.map((panel) => panel.key)).toEqual(['page', 'frame', 'preflight']);
    expect(BUILTIN_PANELS.map((panel) => panel.label)).toEqual(['페이지', '프레임', '검수']);
  });
});
