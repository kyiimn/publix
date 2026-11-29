import { describe, it, expect } from 'vitest';
import { createOutputInfoSchema, updateOutputInfoSchema } from './output-info.schema.js';

describe('output-info.schema', () => {
  it('defaults enableCropMarks and enableBleedMarks to false on create', () => {
    const parsed = createOutputInfoSchema.parse({ name: '기본 출력' });
    expect(parsed.enableCropMarks).toBe(false);
    expect(parsed.enableBleedMarks).toBe(false);
  });

  it('supports independent enableCropMarks and enableBleedMarks on create', () => {
    const cropOnly = createOutputInfoSchema.parse({
      name: '재단선 전용',
      enableCropMarks: true,
      enableBleedMarks: false,
    });
    expect(cropOnly.enableCropMarks).toBe(true);
    expect(cropOnly.enableBleedMarks).toBe(false);

    const bleedOnly = createOutputInfoSchema.parse({
      name: '도련선 전용',
      enableCropMarks: false,
      enableBleedMarks: true,
    });
    expect(bleedOnly.enableCropMarks).toBe(false);
    expect(bleedOnly.enableBleedMarks).toBe(true);
  });

  it('allows partial update of enableCropMarks without setting enableBleedMarks', () => {
    const parsed = updateOutputInfoSchema.parse({ enableCropMarks: true });
    expect(parsed.enableCropMarks).toBe(true);
    expect(parsed.enableBleedMarks).toBeUndefined();
  });
});
