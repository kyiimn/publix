import { describe, it, expect } from 'vitest';
import type { BoxData, ParagraphData, ImageData } from 'layout-element/react';
import { stripIdsDeep, normalizePatternBoxData } from './pattern-data';

const makeParagraph = (id?: string): ParagraphData => ({
  type: 'paragraph',
  ...(id !== undefined && { id }),
  content: 'hello',
});

const makeImage = (id?: string): ImageData => ({
  type: 'image',
  ...(id !== undefined && { id }),
  dpi: 300,
  url: 'IMAGE/test',
});

const makeBox = (
  overrides: Partial<Omit<BoxData, 'children'>> & {
    children?: BoxData['children'] | ParagraphData[];
  } = {},
): BoxData => {
  const { children, ...rest } = overrides;
  return {
    type: 'box',
    left: 10,
    top: 20,
    width: 100,
    height: 50,
    ...rest,
    ...(children !== undefined && { children: children as BoxData['children'] }),
  };
};

const asBoxArray = (children: BoxData['children'] | undefined): BoxData[] =>
  children as unknown as BoxData[];

const asParagraph = (children: BoxData['children'] | undefined): ParagraphData =>
  children as unknown as ParagraphData;

const asImage = (children: BoxData['children'] | undefined): ImageData =>
  children as unknown as ImageData;

describe('stripIdsDeep', () => {
  it('removes id from the top-level box', () => {
    const box = makeBox({ id: 'root-1' });
    const stripped = stripIdsDeep(box);
    expect(stripped.id).toBeUndefined();
    expect(stripped.type).toBe('box');
  });

  it('removes id from child boxes in children array recursively', () => {
    const innerBox: BoxData = {
      type: 'box',
      id: 'inner',
      left: 0,
      top: 0,
      width: 30,
      height: 20,
      children: makeParagraph('inner-p'),
    };
    const box = makeBox({ id: 'root', children: [innerBox] });
    const stripped = stripIdsDeep(box);
    expect(stripped.id).toBeUndefined();
    const children = asBoxArray(stripped.children);
    expect(children[0]?.id).toBeUndefined();
    expect(asParagraph(children[0]?.children).id).toBeUndefined();
  });

  it('removes id from a single paragraph child', () => {
    const box = makeBox({ id: 'root', children: makeParagraph('only-p') });
    const stripped = stripIdsDeep(box);
    expect(stripped.id).toBeUndefined();
    const child = asParagraph(stripped.children);
    expect(child.id).toBeUndefined();
  });

  it('removes id from a single image child', () => {
    const box = makeBox({ id: 'root', children: makeImage('img-1') });
    const stripped = stripIdsDeep(box);
    const child = asImage(stripped.children);
    expect(child.id).toBeUndefined();
    expect(child.url).toBe('IMAGE/test');
  });

  it('preserves non-id fields', () => {
    const box: BoxData = {
      type: 'box',
      id: 'r',
      left: 5,
      top: 6,
      width: 100,
      height: 50,
      backgroundColor: '#fff',
      role: 'body',
      children: makeParagraph('p'),
    };
    const stripped = stripIdsDeep(box);
    expect(stripped.left).toBe(5);
    expect(stripped.top).toBe(6);
    expect(stripped.width).toBe(100);
    expect(stripped.height).toBe(50);
    expect(stripped.backgroundColor).toBe('#fff');
    expect(stripped.role).toBe('body');
  });

  it('handles children: undefined', () => {
    const box = makeBox({ id: 'root' });
    const stripped = stripIdsDeep(box);
    expect(stripped.children).toBeUndefined();
  });

  it('does not mutate the original', () => {
    const box = makeBox({ id: 'root', children: makeParagraph('p') });
    const stripped = stripIdsDeep(box);
    expect(box.id).toBe('root');
    expect(asParagraph(box.children).id).toBe('p');
    expect(stripped.id).toBeUndefined();
    expect(asParagraph(stripped.children).id).toBeUndefined();
  });
});

describe('normalizePatternBoxData', () => {
  it('sets top-level left and top to 0', () => {
    const box = makeBox({ id: 'r', left: 120, top: 80, width: 50, height: 30 });
    const result = normalizePatternBoxData(box);
    expect(result.left).toBe(0);
    expect(result.top).toBe(0);
    expect(result.width).toBe(50);
    expect(result.height).toBe(30);
  });

  it('removes id recursively and normalizes top-level position', () => {
    const innerBox: BoxData = {
      type: 'box',
      id: 'inner',
      left: 5,
      top: 7,
      width: 30,
      height: 20,
      children: makeParagraph('inner-p'),
    };
    const box = makeBox({
      id: 'root',
      left: 120,
      top: 80,
      children: [innerBox],
    });
    const result = normalizePatternBoxData(box);
    expect(result.id).toBeUndefined();
    expect(result.left).toBe(0);
    expect(result.top).toBe(0);
    const children = asBoxArray(result.children);
    const childBox = children[0]!;
    expect(childBox.id).toBeUndefined();
    // 하위 박스의 left/top은 건드리지 않는다
    expect(childBox.left).toBe(5);
    expect(childBox.top).toBe(7);
    expect(asParagraph(childBox.children).id).toBeUndefined();
  });
});