import { describe, expect, it } from 'vitest';
import {
  LayoutOpSchema,
  layoutOpTargetIds,
  FrameBorderRadiusSchema,
  FrameSetPropsOpSchema,
  FrameCreateOpSchema,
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
