import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  formatErrorMessage,
  formatPdfStandardDisplay,
  isOutputTargetType,
  isPdfStandard,
  isSpotColorPolicy,
  normalizePdfStandardValue,
  normalizeSpotColorPolicyValue,
  parseStoredOutputTarget,
  PDFX1A_DEFAULT_FLATTEN_DPI,
  PDFX1A_DEFAULT_FLATTEN_QUALITY,
  PDFX1A_FLATTEN_DPI_ENV,
  PDFX1A_FLATTEN_QUALITY_ENV,
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  PDF_X1A_OUTPUT_INTENT_PRESET_IDS,
  PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS,
  PRESS_TIFF_CONFLICT_MESSAGE,
  isPdfx1aOutputIntentPresetId,
  pdfx1aOutputIntentPresetIdSchema,
  refineOutputPdfxConfig,
  resolvePdfx1aFlattenSettings,
  sanitizeFilenameSegment,
  sharedOutputTargetSchema,
  validatePdfxOutputState,
} from './pdf-output-intent.js';

describe('pdf-output-intent helpers', () => {
  it('trims filename and rejects whitespace-only filename in sharedOutputTargetSchema', () => {
    expect(sharedOutputTargetSchema.safeParse({ type: 'LOCAL', filename: '   ' }).success).toBe(false);
    expect(sharedOutputTargetSchema.safeParse({ type: 'LOCAL', filename: '\t\n' }).success).toBe(false);
    const parsed = sharedOutputTargetSchema.parse({ type: 'LOCAL', filename: '  %M_%P  ' });
    expect(parsed.filename).toBe('%M_%P');
    expect(parsed.ftp_port).toBe(21);
  });

  it('trims ftp_host and ftp_user and enforces ftp_port bounds', () => {
    const parsed = sharedOutputTargetSchema.parse({
      type: 'FTP',
      filename: '%M_%P',
      ftp_host: '  ftp.example.com  ',
      ftp_user: '  alice  ',
      ftp_port: 1,
    });
    expect(parsed.ftp_host).toBe('ftp.example.com');
    expect(parsed.ftp_user).toBe('alice');
    expect(parsed.ftp_port).toBe(1);

    expect(
      sharedOutputTargetSchema.safeParse({
        type: 'FTP',
        filename: '%M_%P',
        ftp_host: 'ftp.example.com',
        ftp_port: 65535,
      }).success,
    ).toBe(true);

    for (const port of [0, 65536, 21.5, Number.NaN]) {
      expect(
        sharedOutputTargetSchema.safeParse({
          type: 'FTP',
          filename: '%M_%P',
          ftp_host: 'ftp.example.com',
          ftp_port: port,
        }).success,
      ).toBe(false);
    }

    expect(
      sharedOutputTargetSchema.safeParse({
        type: 'FTP',
        filename: '%M_%P',
        ftp_host: '   ',
        ftp_port: 21,
      }).success,
    ).toBe(false);
  });

  it('validates type guards for PdfStandard, SpotColorPolicy, and OutputTargetType', () => {
    expect(isPdfStandard('NONE')).toBe(true);
    expect(isPdfStandard('PDFX4')).toBe(true);
    expect(isPdfStandard('PDFX1A')).toBe(true);
    expect(isPdfStandard('PDFX3')).toBe(false);
    expect(isPdfStandard(null)).toBe(false);

    expect(isSpotColorPolicy('convert-to-process')).toBe(true);
    expect(isSpotColorPolicy('preserve')).toBe(true);
    expect(isSpotColorPolicy('drop')).toBe(false);
    expect(isSpotColorPolicy(123)).toBe(false);

    expect(isOutputTargetType('LOCAL')).toBe(true);
    expect(isOutputTargetType('FTP')).toBe(true);
    expect(isOutputTargetType('SFTP')).toBe(false);
    expect(isOutputTargetType(undefined)).toBe(false);
  });

  it('normalizes pdfStandard and throws on unknown values', () => {
    expect(normalizePdfStandardValue(null)).toBe('NONE');
    expect(normalizePdfStandardValue(undefined)).toBe('NONE');
    expect(normalizePdfStandardValue('NONE')).toBe('NONE');
    expect(normalizePdfStandardValue('PDFX4')).toBe('PDFX4');
    expect(normalizePdfStandardValue('PDFX1A')).toBe('PDFX1A');
    expect(() => normalizePdfStandardValue('PDFX3', 'uid=1')).toThrow(/pdfStandard.*uid=1/);
    expect(() => normalizePdfStandardValue('PDFX3')).toThrow(/PDFX3/);
  });

  it('formats PDF standard display labels across NONE, known, null, and unknown intents', () => {
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'NONE',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
      }),
    ).toBe('없음');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: null,
      }),
    ).toBe('PDF/X-4 (미지정)');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
      }),
    ).toBe('PDF/X-4 (FOGRA39 (ISO Coated v2 ECI), 특별색 보존)');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'legacy-unknown',
        spotColorPolicy: 'convert-to-process',
      }),
    ).toBe('PDF/X-4 (알 수 없음: legacy-unknown, 프로세스 CMYK 변환)');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: null,
      }),
    ).toBe('PDF/X-1a:2001 (미지정)');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toBe('PDF/X-1a:2001 (FOGRA39 (ISO Coated v2 ECI))');
    expect(
      formatPdfStandardDisplay({
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
      }),
    ).toBe('PDF/X-1a:2001 (FOGRA39 (ISO Coated v2 ECI), 특별색 보존)');
  });

  it('parses stored output target JSON safely without casting malformed plain objects', () => {
    expect(parseStoredOutputTarget(null)).toEqual({ target: null, invalid: false });
    expect(parseStoredOutputTarget(undefined)).toEqual({ target: null, invalid: false });
    expect(parseStoredOutputTarget({ type: 'LOCAL', filename: '  out  ' })).toEqual({
      target: { type: 'LOCAL', filename: 'out', ftp_port: 21 },
      invalid: false,
    });

    const badPlain = parseStoredOutputTarget({ type: 'LOCAL', filename: '   ' });
    expect(badPlain.target).toBeNull();
    expect(badPlain.invalid).toBe(true);
    expect(badPlain.issues?.length).toBeGreaterThan(0);

    const badType = parseStoredOutputTarget({ type: 'INVALID', filename: 'x' });
    expect(badType.target).toBeNull();
    expect(badType.invalid).toBe(true);

    for (const raw of ['str', 42, ['arr'], true]) {
      const result = parseStoredOutputTarget(raw);
      expect(result.target).toBeNull();
      expect(result.invalid).toBe(true);
      expect(result.issues?.length).toBeGreaterThan(0);
    }
  });

  it('validates PDF/X-4 output state invariants directly', () => {
    expect(
      validatePdfxOutputState({
        enablePressPdf: false,
        enableTiff: true,
        pdfStandard: 'NONE',
        pdfx4OutputIntent: null,
      }),
    ).toBeNull();
    expect(
      validatePdfxOutputState({
        enablePressPdf: false,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('인쇄용 PDF');
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: true,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('TIFF');
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'bad-preset',
      }),
    ).toContain('유효한 ICC 프로파일');
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toBeNull();
  });

  it('validates PDF/X-1a output state invariants directly', () => {
    expect(
      validatePdfxOutputState({
        enablePressPdf: false,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('PDF/X-1a:2001는 인쇄용 PDF');
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: true,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('PDF/X-1a:2001는 TIFF');
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'bad-preset',
      }),
    ).toContain('CMYK ICC 프로파일');
    for (const nonCmykIntent of ['wan-ifra-newspaper26v5-gray', 'srgb-iec61966-2-1']) {
      expect(
        validatePdfxOutputState({
          enablePressPdf: true,
          enableTiff: false,
          pdfStandard: 'PDFX1A',
          pdfx4OutputIntent: nonCmykIntent,
        }),
      ).toBe('PDF/X-1a:2001는 CMYK ICC 프로파일만 사용할 수 있습니다.');
    }
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toBeNull();
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 71,
      }),
    ).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 2401,
      }),
    ).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 21.5,
      }),
    ).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenQuality: 101,
      }),
    ).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenQuality: Number.NaN,
      }),
    ).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 300,
        pdfx1aFlattenQuality: 100,
      }),
    ).toBeNull();
    expect(
      validatePdfxOutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      }),
    ).toBeNull();
  });

  it('X1A-F03: exposes CMYK-only PDF/X-1a OutputIntent presets and validates them', () => {
    expect(PDF_X1A_OUTPUT_INTENT_PRESET_IDS).toEqual([
      'wan-ifra-newspaper26v5',
      'fogra39',
      'japan-color-2001-coated',
    ]);
    expect(PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS.map((option) => option.value)).toEqual([
      ...PDF_X1A_OUTPUT_INTENT_PRESET_IDS,
    ]);
    expect(PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS.every((option) => option.label.length > 0)).toBe(true);

    expect(isPdfx1aOutputIntentPresetId('wan-ifra-newspaper26v5')).toBe(true);
    expect(isPdfx1aOutputIntentPresetId('fogra39')).toBe(true);
    expect(isPdfx1aOutputIntentPresetId('japan-color-2001-coated')).toBe(true);
    expect(isPdfx1aOutputIntentPresetId('wan-ifra-newspaper26v5-gray')).toBe(false);
    expect(isPdfx1aOutputIntentPresetId('srgb-iec61966-2-1')).toBe(false);
    expect(isPdfx1aOutputIntentPresetId(null)).toBe(false);

    expect(pdfx1aOutputIntentPresetIdSchema.safeParse('fogra39').success).toBe(true);
    expect(pdfx1aOutputIntentPresetIdSchema.safeParse('wan-ifra-newspaper26v5-gray').success).toBe(false);
    expect(pdfx1aOutputIntentPresetIdSchema.safeParse('srgb-iec61966-2-1').success).toBe(false);
  });

  it('refines output PDF/X config with expected issue paths', () => {
    const schema = z
      .object({
        enablePressPdf: z.boolean(),
        enableTiff: z.boolean(),
        pdfStandard: z.enum(['NONE', 'PDFX4', 'PDFX1A']),
        pdfx4OutputIntent: z
          .enum(['wan-ifra-newspaper26v5', 'fogra39', 'japan-color-2001-coated'])
          .nullable()
          .optional(),
        pdfx1aFlattenDpi: z.number().int().nullable().optional(),
        pdfx1aFlattenQuality: z.number().int().nullable().optional(),
      })
      .superRefine(refineOutputPdfxConfig);

    const conflict = schema.safeParse({
      enablePressPdf: true,
      enableTiff: true,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
    });
    expect(conflict.success).toBe(false);
    if (!conflict.success) {
      expect(conflict.error.issues[0]?.path).toEqual(['enableTiff']);
      expect(conflict.error.issues[0]?.message).toBe(PRESS_TIFF_CONFLICT_MESSAGE);
    }

    const noPress = schema.safeParse({
      enablePressPdf: false,
      enableTiff: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    });
    expect(noPress.success).toBe(false);
    if (!noPress.success) {
      expect(noPress.error.issues[0]?.path).toEqual(['pdfStandard']);
    }

    const missingIntent = schema.safeParse({
      enablePressPdf: true,
      enableTiff: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: null,
    });
    expect(missingIntent.success).toBe(false);
    if (!missingIntent.success) {
      expect(missingIntent.error.issues[0]?.path).toEqual(['pdfx4OutputIntent']);
    }

    expect(
      schema.safeParse({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }).success,
    ).toBe(true);

    const badDpi = schema.safeParse({
      enablePressPdf: true,
      enableTiff: false,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 71,
    });
    expect(badDpi.success).toBe(false);
    if (!badDpi.success) {
      expect(badDpi.error.issues[0]?.path).toEqual(['pdfx1aFlattenDpi']);
      expect(badDpi.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
    }

    const badQuality = schema.safeParse({
      enablePressPdf: true,
      enableTiff: false,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenQuality: 101,
    });
    expect(badQuality.success).toBe(false);
    if (!badQuality.success) {
      expect(badQuality.error.issues[0]?.path).toEqual(['pdfx1aFlattenQuality']);
      expect(badQuality.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
    }

    expect(
      schema.safeParse({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 300,
        pdfx1aFlattenQuality: 100,
      }).success,
    ).toBe(true);
  });

  it('extracts message safely without stringifying plain objects to [object Object]', () => {
    expect(formatErrorMessage(new Error('boom'))).toBe('boom');
    expect(formatErrorMessage('plain error')).toBe('plain error');
    expect(formatErrorMessage({ message: 'object message' })).toBe('object message');
    expect(formatErrorMessage({ code: 'ERR' }, '기본 오류')).toBe('기본 오류');
    expect(formatErrorMessage({ message: '   ' }, '기본 오류')).toBe('기본 오류');
    expect(formatErrorMessage(null, '기본 오류')).toBe('기본 오류');
  });

  it('normalizes spotColorPolicy and throws on unknown values', () => {
    expect(normalizeSpotColorPolicyValue(null)).toBe('convert-to-process');
    expect(normalizeSpotColorPolicyValue(undefined)).toBe('convert-to-process');
    expect(normalizeSpotColorPolicyValue('preserve')).toBe('preserve');
    expect(() => normalizeSpotColorPolicyValue('bad', 'uid=1')).toThrow(/spotColorPolicy.*uid=1/);
  });

  it('sanitizes unsafe filename chars and dot-dot traversal sequences', () => {
    expect(sanitizeFilenameSegment('a/b\\c:d*e?f"g<h>i|j..k\u0000l')).toBe('a_b_c_d_e_f_g_h_i_j_k_l');
  });

  it('resolves flatten settings with override > stored > env > default precedence', () => {
    expect(resolvePdfx1aFlattenSettings({})).toEqual({
      dpi: PDFX1A_DEFAULT_FLATTEN_DPI,
      quality: PDFX1A_DEFAULT_FLATTEN_QUALITY,
    });
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '400', [PDFX1A_FLATTEN_QUALITY_ENV]: '90' },
      }),
    ).toEqual({ dpi: 400, quality: 90 });
    expect(
      resolvePdfx1aFlattenSettings({
        stored: { pdfx1aFlattenDpi: 150, pdfx1aFlattenQuality: 80 },
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '400', [PDFX1A_FLATTEN_QUALITY_ENV]: '90' },
      }),
    ).toEqual({ dpi: 150, quality: 80 });
    expect(
      resolvePdfx1aFlattenSettings({
        override: { flattenDpi: 600, flattenQuality: 70 },
        stored: { pdfx1aFlattenDpi: 150, pdfx1aFlattenQuality: 80 },
      }),
    ).toEqual({ dpi: 600, quality: 70 });
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_QUALITY_ENV]: '0' },
      }),
    ).toEqual({ dpi: PDFX1A_DEFAULT_FLATTEN_DPI, quality: 0 });
    expect(
      resolvePdfx1aFlattenSettings({
        override: { flattenQuality: 0 },
        stored: { pdfx1aFlattenQuality: 80 },
      }),
    ).toEqual({ dpi: PDFX1A_DEFAULT_FLATTEN_DPI, quality: 0 });
    expect(
      resolvePdfx1aFlattenSettings({
        stored: { pdfx1aFlattenQuality: 0 },
        env: { [PDFX1A_FLATTEN_QUALITY_ENV]: '90' },
      }),
    ).toEqual({ dpi: PDFX1A_DEFAULT_FLATTEN_DPI, quality: 0 });
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_DPI_ENV]: ' 300 ' },
      }),
    ).toEqual({ dpi: 300, quality: PDFX1A_DEFAULT_FLATTEN_QUALITY });
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '0300' },
      }),
    ).toEqual({ dpi: 300, quality: PDFX1A_DEFAULT_FLATTEN_QUALITY });
  });

  it('resolves flatten fields independently (per-field mixing)', () => {
    expect(
      resolvePdfx1aFlattenSettings({
        override: { flattenQuality: 60 },
        stored: { pdfx1aFlattenDpi: 240 },
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '500' },
      }),
    ).toEqual({ dpi: 240, quality: 60 });
    expect(
      resolvePdfx1aFlattenSettings({
        override: { flattenDpi: 720 },
        env: { [PDFX1A_FLATTEN_QUALITY_ENV]: '50' },
      }),
    ).toEqual({ dpi: 720, quality: 50 });
    expect(
      resolvePdfx1aFlattenSettings({
        stored: { pdfx1aFlattenDpi: 300 },
      }),
    ).toEqual({ dpi: 300, quality: PDFX1A_DEFAULT_FLATTEN_QUALITY });
  });

  it('treats whitespace-only and null env/stored values as unset', () => {
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '', [PDFX1A_FLATTEN_QUALITY_ENV]: '' },
      }),
    ).toEqual({
      dpi: PDFX1A_DEFAULT_FLATTEN_DPI,
      quality: PDFX1A_DEFAULT_FLATTEN_QUALITY,
    });
    expect(
      resolvePdfx1aFlattenSettings({
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '   ', [PDFX1A_FLATTEN_QUALITY_ENV]: '\t' },
      }),
    ).toEqual({
      dpi: PDFX1A_DEFAULT_FLATTEN_DPI,
      quality: PDFX1A_DEFAULT_FLATTEN_QUALITY,
    });
    expect(
      resolvePdfx1aFlattenSettings({
        stored: { pdfx1aFlattenDpi: 200 },
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '   ' },
      }),
    ).toEqual({ dpi: 200, quality: PDFX1A_DEFAULT_FLATTEN_QUALITY });
    expect(
      resolvePdfx1aFlattenSettings({
        stored: { pdfx1aFlattenDpi: null, pdfx1aFlattenQuality: null },
        env: { [PDFX1A_FLATTEN_DPI_ENV]: '350' },
      }),
    ).toEqual({ dpi: 350, quality: PDFX1A_DEFAULT_FLATTEN_QUALITY });
  });

  it('throws on invalid flatten values naming the value and source', () => {
    expect(() => resolvePdfx1aFlattenSettings({ override: { flattenDpi: 71 } })).toThrow(/override/);
    expect(() => resolvePdfx1aFlattenSettings({ override: { flattenDpi: 71 } })).toThrow(/71/);
    expect(() => resolvePdfx1aFlattenSettings({ override: { flattenDpi: 2401 } })).toThrow(/override/);
    expect(() => resolvePdfx1aFlattenSettings({ override: { flattenDpi: 21.5 } })).toThrow(/override/);
    expect(() => resolvePdfx1aFlattenSettings({ override: { flattenDpi: Number.NaN } })).toThrow(/override/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ stored: { pdfx1aFlattenQuality: 101 } }),
    ).toThrow(/stored/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ stored: { pdfx1aFlattenQuality: 101 } }),
    ).toThrow(/101/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_DPI_ENV]: 'abc' } }),
    ).toThrow(/env/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_DPI_ENV]: 'abc' } }),
    ).toThrow(/abc/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_DPI_ENV]: '3.5' } }),
    ).toThrow(/3\.5/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_DPI_ENV]: '-5' } }),
    ).toThrow(/env/);
    for (const raw of ['300.0', '300px', '1e2', '+300', '0x12c', '71', '2401']) {
      expect(() =>
        resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_DPI_ENV]: raw } }),
      ).toThrow(/env/);
    }
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_QUALITY_ENV]: '101' } }),
    ).toThrow(/101/);
    expect(() =>
      resolvePdfx1aFlattenSettings({ env: { [PDFX1A_FLATTEN_QUALITY_ENV]: '101' } }),
    ).toThrow(/env/);
  });

  it('exposes flatten range constants used by validation', () => {
    expect(PDFX1A_MIN_FLATTEN_DPI).toBe(72);
    expect(PDFX1A_MAX_FLATTEN_DPI).toBe(2400);
    expect(PDFX1A_MIN_FLATTEN_QUALITY).toBe(0);
    expect(PDFX1A_MAX_FLATTEN_QUALITY).toBe(100);
    expect(PDFX1A_DEFAULT_FLATTEN_DPI).toBe(300);
    expect(PDFX1A_DEFAULT_FLATTEN_QUALITY).toBe(100);
    expect(PDFX1A_FLATTEN_DPI_ENV).toBe('PDFX1A_FLATTEN_DPI');
    expect(PDFX1A_FLATTEN_QUALITY_ENV).toBe('PDFX1A_FLATTEN_QUALITY');
  });
});
