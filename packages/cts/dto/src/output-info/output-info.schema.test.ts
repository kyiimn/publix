import {
  describe,
  it,
  expect,
} from 'vitest';
import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
  PRESS_TIFF_CONFLICT_MESSAGE,
} from '@publix/dto';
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

  it('defaults pdfStandard to NONE and keeps existing create requests compatible', () => {
    const parsed = createOutputInfoSchema.parse({ name: '기본 출력' });
    expect(parsed.pdfStandard).toBe('NONE');
    expect(parsed.pdfx4OutputIntent).toBeUndefined();
  });

  it('rejects PDF/X-4 create without output intent or with unknown preset ID', () => {
    const missing = createOutputInfoSchema.safeParse({ name: 'x', pdfStandard: 'PDFX4', enablePressPdf: true });
    expect(missing.success).toBe(false);
    const unknown = createOutputInfoSchema.safeParse({
      name: 'x', pdfStandard: 'PDFX4', enablePressPdf: true, pdfx4OutputIntent: 'unknown-preset',
    });
    expect(unknown.success).toBe(false);
    const valid = createOutputInfoSchema.parse({
      name: 'x', pdfStandard: 'PDFX4', enablePressPdf: true, pdfx4OutputIntent: 'fogra39',
    });
    expect(valid.pdfx4OutputIntent).toBe('fogra39');
  });

  it('rejects PDF/X-4 create when enablePressPdf is false or enableTiff is true', () => {
    const pressDisabled = createOutputInfoSchema.safeParse({
      name: 'x',
      pdfStandard: 'PDFX4',
      enablePressPdf: false,
      pdfx4OutputIntent: 'fogra39',
    });
    expect(pressDisabled.success).toBe(false);

    const withTiff = createOutputInfoSchema.safeParse({
      name: 'x',
      pdfStandard: 'PDFX4',
      enablePressPdf: true,
      enableTiff: true,
      pdfx4OutputIntent: 'fogra39',
    });
    expect(withTiff.success).toBe(false);
  });

  it('rejects enabling both enablePressPdf and enableTiff even when pdfStandard is NONE', () => {
    const result = createOutputInfoSchema.safeParse({
      name: 'both',
      pdfStandard: 'NONE',
      enablePressPdf: true,
      enableTiff: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(PRESS_TIFF_CONFLICT_MESSAGE);
    }
  });

  it('allows NONE with null intent and rejects NONE with unknown preset ID or invalid pdfStandard on PATCH', () => {
    expect(updateOutputInfoSchema.safeParse({ pdfStandard: 'NONE', pdfx4OutputIntent: 'unknown-preset' }).success).toBe(false);
    expect(updateOutputInfoSchema.safeParse({ pdfStandard: 'PDFX3' }).success).toBe(false);
  });

  it('distinguishes omitted vs explicit null on PATCH without injecting defaults', () => {
    const omitted = updateOutputInfoSchema.parse({ name: 'rename' });
    expect(omitted.pdfStandard).toBeUndefined();
    expect(omitted.pdfx4OutputIntent).toBeUndefined();
    expect(omitted.pdfx1aFlattenDpi).toBeUndefined();
    expect(omitted.pdfx1aFlattenQuality).toBeUndefined();
    expect('pdfStandard' in omitted).toBe(false);
    expect('pdfx4OutputIntent' in omitted).toBe(false);
    expect('pdfx1aFlattenDpi' in omitted).toBe(false);
    expect('pdfx1aFlattenQuality' in omitted).toBe(false);

    const explicitNull = updateOutputInfoSchema.parse({ pdfStandard: 'NONE', pdfx4OutputIntent: null });
    expect(explicitNull.pdfStandard).toBe('NONE');
    expect(explicitNull.pdfx4OutputIntent).toBeNull();
    expect(updateOutputInfoSchema.safeParse({ pdfx4OutputIntent: 'bad-id' }).success).toBe(false);

    const flattenNull = updateOutputInfoSchema.parse({ pdfx1aFlattenDpi: null, pdfx1aFlattenQuality: null });
    expect(flattenNull.pdfx1aFlattenDpi).toBeNull();
    expect(flattenNull.pdfx1aFlattenQuality).toBeNull();
  });

  it('accepts PDFX1A create with valid flatten values and rejects out-of-range dpi/quality', () => {
    const valid = createOutputInfoSchema.parse({
      name: 'x',
      pdfStandard: 'PDFX1A',
      enablePressPdf: true,
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    });
    expect(valid.pdfx1aFlattenDpi).toBe(300);
    expect(valid.pdfx1aFlattenQuality).toBe(100);

    for (const dpi of [71, 2401, 150.5, Number.NaN, '300']) {
      const result = createOutputInfoSchema.safeParse({
        name: 'x',
        pdfStandard: 'PDFX1A',
        enablePressPdf: true,
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: dpi,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
      }
    }

    for (const quality of [-1, 101, 99.5, Number.NaN, '100']) {
      const result = createOutputInfoSchema.safeParse({
        name: 'x',
        pdfStandard: 'PDFX1A',
        enablePressPdf: true,
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenQuality: quality,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
      }
    }
  });

  it('allows NONE with in-range flatten values through the schema (server normalizes to null)', () => {
    const parsed = createOutputInfoSchema.parse({
      name: 'x',
      pdfStandard: 'NONE',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    });
    expect(parsed.pdfStandard).toBe('NONE');
    expect(parsed.pdfx1aFlattenDpi).toBe(300);
    expect(parsed.pdfx1aFlattenQuality).toBe(100);
  });

  it('trims name/filename and rejects blank values with Korean messages', () => {
    const blankName = createOutputInfoSchema.safeParse({ name: '   ' });
    expect(blankName.success).toBe(false);
    if (!blankName.success) {
      expect(blankName.error.issues[0]?.message).toBe('이름을 입력하세요.');
    }

    const blankUpdateName = updateOutputInfoSchema.safeParse({ name: '\t\n' });
    expect(blankUpdateName.success).toBe(false);
    if (!blankUpdateName.success) {
      expect(blankUpdateName.error.issues[0]?.message).toBe('이름을 입력하세요.');
    }

    const blankFilename = createOutputInfoSchema.safeParse({
      name: '정상',
      pdfTarget: { type: 'LOCAL', filename: '   ', ftp_port: 21 },
    });
    expect(blankFilename.success).toBe(false);

    const trimmed = createOutputInfoSchema.parse({
      name: '  출력 이름  ',
      pdfTarget: { type: 'LOCAL', filename: '  %M_%P  ', ftp_port: 21 },
    });
    expect(trimmed.name).toBe('출력 이름');
    expect(trimmed.pdfTarget?.filename).toBe('%M_%P');
  });

  it('validates FTP port bounds (0, 65536, 21.5) and requires ftp_host for FTP targets', () => {
    for (const port of [0, 65536, 21.5]) {
      const result = createOutputInfoSchema.safeParse({
        name: 'ftp',
        pdfTarget: { type: 'FTP', filename: '%M_%P', ftp_host: 'ftp.example.com', ftp_port: port },
      });
      expect(result.success).toBe(false);
    }

    const missingHost = createOutputInfoSchema.safeParse({
      name: 'ftp',
      pdfTarget: { type: 'FTP', filename: '%M_%P', ftp_port: 21 },
    });
    expect(missingHost.success).toBe(false);
    if (!missingHost.success) {
      expect(missingHost.error.issues.some((i) => i.path.includes('ftp_host'))).toBe(true);
    }

    const blankHost = createOutputInfoSchema.safeParse({
      name: 'ftp',
      pdfTarget: { type: 'FTP', filename: '%M_%P', ftp_host: '   ', ftp_port: 21 },
    });
    expect(blankHost.success).toBe(false);
  });
});
