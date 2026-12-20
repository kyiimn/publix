import { describe, expect, it } from 'vitest';
import { colorPreviewHex, toColorPayload } from './index';

describe('color helpers', () => {
  it('converts color form text percentages into numeric payload', (): void => {
    expect(
      toColorPayload({
        name: 'Body Black',
        description: '본문',
        c: '0',
        m: '0',
        y: '0',
        k: '100',
        sort: '2',
        isUse: true,
      }),
    ).toEqual({
      name: 'Body Black',
      description: '본문',
      c: 0,
      m: 0,
      y: 0,
      k: 100,
      sort: 2,
      isUse: true,
    });
  });

  it('renders pure cyan/magenta/yellow/black preview hex from 0-100 percentages', (): void => {
    expect(colorPreviewHex(100, 0, 0, 0)).toBe('#00ffff');
    expect(colorPreviewHex(0, 100, 0, 0)).toBe('#ff00ff');
    expect(colorPreviewHex(0, 0, 100, 0)).toBe('#ffff00');
    expect(colorPreviewHex(0, 0, 0, 100)).toBe('#000000');
  });
});
