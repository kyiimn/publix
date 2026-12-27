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
  PRESS_TIFF_CONFLICT_MESSAGE,
  refineOutputPdfx4Config,
  sanitizeFilenameSegment,
  sharedOutputTargetSchema,
  validatePdfx4OutputState,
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
      validatePdfx4OutputState({
        enablePressPdf: false,
        enableTiff: true,
        pdfStandard: 'NONE',
        pdfx4OutputIntent: null,
      }),
    ).toBeNull();
    expect(
      validatePdfx4OutputState({
        enablePressPdf: false,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('인쇄용 PDF');
    expect(
      validatePdfx4OutputState({
        enablePressPdf: true,
        enableTiff: true,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toContain('TIFF');
    expect(
      validatePdfx4OutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'bad-preset',
      }),
    ).toContain('유효한 ICC 프로파일');
    expect(
      validatePdfx4OutputState({
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      }),
    ).toBeNull();
  });

  it('refines output PDF/X-4 config with expected issue paths', () => {
    const schema = z
      .object({
        enablePressPdf: z.boolean(),
        enableTiff: z.boolean(),
        pdfStandard: z.enum(['NONE', 'PDFX4']),
        pdfx4OutputIntent: z
          .enum(['wan-ifra-newspaper26v5', 'fogra39', 'japan-color-2001-coated'])
          .nullable()
          .optional(),
      })
      .superRefine(refineOutputPdfx4Config);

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
});
