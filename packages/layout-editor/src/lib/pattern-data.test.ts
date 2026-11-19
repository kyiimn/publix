import { describe, it, expect } from 'vitest';
import type { FrameData, TextFrameData, ImageData } from 'layout-element/react';
import { stripIdsDeep, normalizePatternFrameData } from './pattern-data';

const makeTextFrame = (id?: string): TextFrameData => ({
  type: 'text-frame',
  ...(id !== undefined && { id }),
  content: 'hello',
});

const makeImage = (id?: string): ImageData => ({
  type: 'image',
  ...(id !== undefined && { id }),
  dpi: 300,
  url: 'IMAGE/test',
});

const makeFrame = (
  overrides: Partial<Omit<FrameData, 'children'>> & {
    children?: FrameData['children'] | TextFrameData[];
  } = {},
): FrameData => {
  const { children, ...rest } = overrides;
  return {
    type: 'frame',
    left: 10,
    top: 20,
    width: 100,
    height: 50,
    ...rest,
    ...(children !== undefined && { children: children as FrameData['children'] }),
  };
};

const asFrameArray = (children: FrameData['children'] | undefined): FrameData[] =>
  children as unknown as FrameData[];

const asTextFrame = (children: FrameData['children'] | undefined): TextFrameData =>
  children as unknown as TextFrameData;

const asImage = (children: FrameData['children'] | undefined): ImageData =>
  children as unknown as ImageData;

describe('stripIdsDeep', () => {
  it('removes id from the top-level frame', () => {
    const frame = makeFrame({ id: 'root-1' });
    const stripped = stripIdsDeep(frame);
    expect(stripped.id).toBeUndefined();
    expect(stripped.type).toBe('frame');
  });

  it('removes id from child frames in children array recursively', () => {
    const innerFrame: FrameData = {
      type: 'frame',
      id: 'inner',
      left: 0,
      top: 0,
      width: 30,
      height: 20,
      children: makeTextFrame('inner-p'),
    };
    const frame = makeFrame({ id: 'root', children: [innerFrame] });
    const stripped = stripIdsDeep(frame);
    expect(stripped.id).toBeUndefined();
    const children = asFrameArray(stripped.children);
    expect(children[0]?.id).toBeUndefined();
    expect(asTextFrame(children[0]?.children).id).toBeUndefined();
  });

  it('removes id from a single textFrame child', () => {
    const frame = makeFrame({ id: 'root', children: makeTextFrame('only-p') });
    const stripped = stripIdsDeep(frame);
    expect(stripped.id).toBeUndefined();
    const child = asTextFrame(stripped.children);
    expect(child.id).toBeUndefined();
  });

  it('removes id from a single image child', () => {
    const frame = makeFrame({ id: 'root', children: makeImage('img-1') });
    const stripped = stripIdsDeep(frame);
    const child = asImage(stripped.children);
    expect(child.id).toBeUndefined();
    expect(child.url).toBe('IMAGE/test');
  });

  it('preserves non-id fields', () => {
    const frame: FrameData = {
      type: 'frame',
      id: 'r',
      left: 5,
      top: 6,
      width: 100,
      height: 50,
      backgroundColor: '#fff',
      role: 'body',
      children: makeTextFrame('p'),
    };
    const stripped = stripIdsDeep(frame);
    expect(stripped.left).toBe(5);
    expect(stripped.top).toBe(6);
    expect(stripped.width).toBe(100);
    expect(stripped.height).toBe(50);
    expect(stripped.backgroundColor).toBe('#fff');
    expect(stripped.role).toBe('body');
  });

  it('handles children: undefined', () => {
    const frame = makeFrame({ id: 'root' });
    const stripped = stripIdsDeep(frame);
    expect(stripped.children).toBeUndefined();
  });

  it('does not mutate the original', () => {
    const frame = makeFrame({ id: 'root', children: makeTextFrame('p') });
    const stripped = stripIdsDeep(frame);
    expect(frame.id).toBe('root');
    expect(asTextFrame(frame.children).id).toBe('p');
    expect(stripped.id).toBeUndefined();
    expect(asTextFrame(stripped.children).id).toBeUndefined();
  });
});

describe('normalizePatternFrameData', () => {
  it('sets top-level left and top to 0', () => {
    const frame = makeFrame({ id: 'r', left: 120, top: 80, width: 50, height: 30 });
    const result = normalizePatternFrameData(frame);
    expect(result.left).toBe(0);
    expect(result.top).toBe(0);
    expect(result.width).toBe(50);
    expect(result.height).toBe(30);
  });

  it('removes id recursively and normalizes top-level position', () => {
    const innerFrame: FrameData = {
      type: 'frame',
      id: 'inner',
      left: 5,
      top: 7,
      width: 30,
      height: 20,
      children: makeTextFrame('inner-p'),
    };
    const frame = makeFrame({
      id: 'root',
      left: 120,
      top: 80,
      children: [innerFrame],
    });
    const result = normalizePatternFrameData(frame);
    expect(result.id).toBeUndefined();
    expect(result.left).toBe(0);
    expect(result.top).toBe(0);
    const children = asFrameArray(result.children);
    const childFrame = children[0]!;
    expect(childFrame.id).toBeUndefined();
    // 하위 프레임의 left/top은 건드리지 않는다
    expect(childFrame.left).toBe(5);
    expect(childFrame.top).toBe(7);
    expect(asTextFrame(childFrame.children).id).toBeUndefined();
  });
});