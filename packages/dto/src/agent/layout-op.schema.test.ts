import { describe, expect, it } from 'vitest';
import { LayoutOpSchema, layoutOpTargetIds } from './layout-op.schema.js';

describe('@publix/dto agent contract', () => {
  it('parses a frame.delete op and resolves its target id', () => {
    const op = LayoutOpSchema.parse({ op: 'frame.delete', id: 'f1' });
    expect(layoutOpTargetIds(op)).toEqual(['f1']);
  });
});
