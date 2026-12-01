import { describe, expect, it } from 'vitest';
import {
  LayoutOpSchema,
  layoutOpTargetIds,
  FrameBorderRadiusSchema,
  FrameSetPropsOpSchema,
  FrameCreateOpSchema,
  FrameAlignOpSchema,
  FrameDistributeOpSchema,
} from './layout-op.schema.js';

describe('@publix/dto agent contract', () => {
  it('parses a frame.delete op and resolves its target id', () => {
    const op = LayoutOpSchema.parse({ op: 'frame.delete', id: 'f1' });
    expect(layoutOpTargetIds(op)).toEqual(['f1']);
  });
});

describe('FrameBorderRadiusSchema', () => {
  it('accepts a scalar nonnegative number', () => {
    expect(FrameBorderRadiusSchema.parse(5)).toBe(5);
    expect(FrameBorderRadiusSchema.parse(0)).toBe(0);
  });

  it('accepts a partial and a full corner object', () => {
    expect(FrameBorderRadiusSchema.parse({ tl: 5 })).toEqual({ tl: 5 });
    expect(FrameBorderRadiusSchema.parse({ tl: 5, tr: 5, br: 5, bl: 5 })).toEqual({
      tl: 5, tr: 5, br: 5, bl: 5,
    });
  });

  it('rejects negative numbers, non-numbers, and unknown keys', () => {
    expect(() => FrameBorderRadiusSchema.parse(-1)).toThrow();
    expect(() => FrameBorderRadiusSchema.parse('5')).toThrow();
    expect(() => FrameBorderRadiusSchema.parse({ tl: 5, unknown: 1 })).toThrow();
  });
});

describe('borderRadius on frame ops', () => {
  it('parses frame.setProps with a scalar borderRadius', () => {
    const op = FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', borderRadius: 5 });
    expect(op.borderRadius).toBe(5);
  });

  it('parses frame.create with an object borderRadius', () => {
    const op = FrameCreateOpSchema.parse({
      op: 'frame.create',
      parentId: 'p1',
      rect: { left: 0, top: 0, width: 10, height: 10 },
      borderRadius: { tl: 3, br: 3 },
    });
    expect(op.borderRadius).toEqual({ tl: 3, br: 3 });
  });
});

describe('shape on frame ops', () => {
  it('parses frame.setProps with shape ellipse', () => {
    const op = FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', shape: 'ellipse' });
    expect(op.shape).toBe('ellipse');
  });

  it('parses frame.create with shape', () => {
    const op = FrameCreateOpSchema.parse({
      op: 'frame.create',
      parentId: 'p1',
      rect: { left: 0, top: 0, width: 10, height: 10 },
      shape: 'ellipse',
    });
    expect(op.shape).toBe('ellipse');
  });

  it('rejects unknown shape values', () => {
    expect(() => FrameSetPropsOpSchema.parse({ op: 'frame.setProps', id: 'f1', shape: 'hexagon' })).toThrow();
  });
});

describe('frame.align / frame.distribute ops', () => {
  it('parses frame.align and resolves target ids (frameIds + keyObjectId)', () => {
    const op = LayoutOpSchema.parse({
      op: 'frame.align',
      frameIds: ['f1', 'f2'],
      kind: 'left',
      reference: 'key-object',
      keyObjectId: 'f1',
    });
    expect(layoutOpTargetIds(op)).toEqual(['f1', 'f2', 'f1']);
  });

  it('parses frame.distribute with fixed spacing', () => {
    const op = FrameDistributeOpSchema.parse({
      op: 'frame.distribute',
      frameIds: ['f1', 'f2', 'f3'],
      kind: 'space-x',
      spacingMm: 5,
    });
    expect(op.spacingMm).toBe(5);
    expect(layoutOpTargetIds(op)).toEqual(['f1', 'f2', 'f3']);
  });

  it('parses frame.align with staticPolicy convert-absolute', () => {
    const op = FrameAlignOpSchema.parse({
      op: 'frame.align',
      frameIds: ['f1', 'f2'],
      kind: 'center-x',
      staticPolicy: 'convert-absolute',
    });
    expect(op.staticPolicy).toBe('convert-absolute');
  });

  it('rejects frame.distribute with fewer than 2 frameIds', () => {
    expect(() => LayoutOpSchema.parse({ op: 'frame.distribute', frameIds: ['f1'], kind: 'space-x' })).toThrow();
  });

  it('rejects invalid align kind', () => {
    expect(() => LayoutOpSchema.parse({ op: 'frame.align', frameIds: ['f1'], kind: 'bogus' })).toThrow();
  });
});
