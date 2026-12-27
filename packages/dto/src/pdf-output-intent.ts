/**
 * Shared PDF/X-4 output-intent preset identifiers and labels.
 *
 * Single source of truth consumed by `@publix/dto`, product DTO packages,
 * the PDF renderer, and browser UI. ICC filenames and bytes are owned by the
 * renderer / host applications.
 *
 * @module pdf-output-intent
 */

import { z } from 'zod';

/** Allowed OutputIntent preset identifiers (UI / API / job options). */
export const PDF_OUTPUT_INTENT_PRESET_IDS = [
  'wan-ifra-newspaper26v5',
  'fogra39',
  'japan-color-2001-coated',
] as const;

/** OutputIntent preset identifier union. */
export type PdfOutputIntentPresetId = (typeof PDF_OUTPUT_INTENT_PRESET_IDS)[number];

/** Human-readable labels for each OutputIntent preset. */
export const PDF_OUTPUT_INTENT_PRESET_LABELS: Readonly<Record<PdfOutputIntentPresetId, string>> = {
  'wan-ifra-newspaper26v5': 'WAN-IFRA Newspaper 26v5 (신문 냉형)',
  fogra39: 'FOGRA39 (ISO Coated v2 ECI)',
  'japan-color-2001-coated': 'Japan Color 2001 Coated',
};

/** UI option list (value + label) built from the preset ID single source. */
export const PDF_OUTPUT_INTENT_PRESET_OPTIONS: ReadonlyArray<{
  value: PdfOutputIntentPresetId;
  label: string;
}> = PDF_OUTPUT_INTENT_PRESET_IDS.map((id) => ({
  value: id,
  label: PDF_OUTPUT_INTENT_PRESET_LABELS[id],
}));

/** Zod schema validating a known OutputIntent preset ID. */
export const pdfOutputIntentPresetIdSchema = z.enum(PDF_OUTPUT_INTENT_PRESET_IDS);

/**
 * Checks whether a value is a known OutputIntent preset ID.
 *
 * @param value - Candidate value.
 * @returns True when the value is one of {@link PDF_OUTPUT_INTENT_PRESET_IDS}.
 * @throws This function does not throw.
 */
export const isPdfOutputIntentPresetId = (value: unknown): value is PdfOutputIntentPresetId =>
  typeof value === 'string' && (PDF_OUTPUT_INTENT_PRESET_IDS as readonly string[]).includes(value);

/** Shared mutual-exclusion message for press PDF + TIFF flags. */
export const PRESS_TIFF_CONFLICT_MESSAGE = '인쇄용 PDF와 TIFF는 동시에 사용할 수 없습니다.';

/** PDF output standard selection (`NONE` or `PDFX4`). */
export const PDF_STANDARDS = ['NONE', 'PDFX4'] as const;

/** PDF output standard union. */
export type PdfStandard = (typeof PDF_STANDARDS)[number];

/** UI labels for PDF output standards. */
export const PDF_STANDARD_LABELS: Readonly<Record<PdfStandard, string>> = {
  NONE: '없음',
  PDFX4: 'PDF/X-4',
};

/** UI option list for PDF output standard selects. */
export const PDF_STANDARD_OPTIONS: ReadonlyArray<{
  value: PdfStandard;
  label: string;
}> = PDF_STANDARDS.map((value) => ({
  value,
  label: PDF_STANDARD_LABELS[value],
}));

/** Zod schema validating a PDF output standard. */
export const pdfStandardSchema = z.enum(PDF_STANDARDS);

/**
 * Checks whether a value is a valid {@link PdfStandard}.
 *
 * @param value - Candidate value.
 * @returns True when the value is `'NONE'` or `'PDFX4'`.
 * @throws This function does not throw.
 */
export const isPdfStandard = (value: unknown): value is PdfStandard =>
  typeof value === 'string' && (PDF_STANDARDS as readonly string[]).includes(value);

/** Spot-colour handling policy. */
export const SPOT_COLOR_POLICIES = ['convert-to-process', 'preserve'] as const;

/** Spot-colour policy union. */
export type SpotColorPolicySetting = (typeof SPOT_COLOR_POLICIES)[number];

/** UI labels for spot-colour policies. */
export const SPOT_COLOR_POLICY_LABELS: Readonly<Record<SpotColorPolicySetting, string>> = {
  'convert-to-process': '프로세스 CMYK 변환',
  preserve: '특별색 보존',
};

/** UI option list for spot-colour policy selects. */
export const SPOT_COLOR_POLICY_OPTIONS: ReadonlyArray<{
  value: SpotColorPolicySetting;
  label: string;
}> = SPOT_COLOR_POLICIES.map((value) => ({
  value,
  label: SPOT_COLOR_POLICY_LABELS[value],
}));

/** Zod schema validating a spot-colour policy. */
export const spotColorPolicySchema = z.enum(SPOT_COLOR_POLICIES);

/**
 * Checks whether a value is a valid {@link SpotColorPolicySetting}.
 *
 * @param value - Candidate value.
 * @returns True when the value is one of {@link SPOT_COLOR_POLICIES}.
 * @throws This function does not throw.
 */
export const isSpotColorPolicy = (value: unknown): value is SpotColorPolicySetting =>
  typeof value === 'string' && (SPOT_COLOR_POLICIES as readonly string[]).includes(value);

/** Delivery target types shared across CTS and DTP output configs. */
export const OUTPUT_TARGET_TYPES = ['LOCAL', 'FTP'] as const;

/** Delivery target type union. */
export type SharedOutputTargetType = (typeof OUTPUT_TARGET_TYPES)[number];

/** Zod schema validating a delivery target type (`LOCAL` | `FTP`). */
export const outputTargetTypeSchema = z.enum(OUTPUT_TARGET_TYPES);

/**
 * Checks whether a value is a valid {@link SharedOutputTargetType}.
 *
 * @param value - Candidate value.
 * @returns True when the value is `'LOCAL'` or `'FTP'`.
 * @throws This function does not throw.
 */
export const isOutputTargetType = (value: unknown): value is SharedOutputTargetType =>
  typeof value === 'string' && (OUTPUT_TARGET_TYPES as readonly string[]).includes(value);

/** Default FTP control port shared across CTS and DTP output configs. */
export const DEFAULT_FTP_PORT = 21;

const UNSAFE_FILENAME_TEMPLATE_CHARS = /[\\:*?"<>|\u0000-\u001f]/;

/**
 * Checks whether a filename template contains unsafe path characters or traversal segments.
 *
 * @param template - Raw filename template from output target configuration.
 * @returns Descriptive error message when invalid, or `undefined` when valid.
 * @throws This function does not throw.
 */
export const getFilenameTemplateError = (template: string): string | undefined => {
  if (template.trim() === '') {
    return 'Filename template must not be empty';
  }
  if (UNSAFE_FILENAME_TEMPLATE_CHARS.test(template)) {
    return `Filename template contains unsafe characters: ${template}`;
  }
  if (template.startsWith('/')) {
    return `Filename template must not be absolute: ${template}`;
  }
  const segments = template.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      return `Filename template contains invalid path segment: ${template}`;
    }
  }
  return undefined;
};

/**
 * Validates that a filename template contains no unsafe path characters or traversal segments.
 *
 * @param template - Raw filename template from output target configuration.
 * @throws {Error} When the template is empty, absolute, contains unsafe characters,
 *   or contains `.` / `..` / empty path segments.
 */
export const assertSafeFilenameTemplate = (template: string): void => {
  const error = getFilenameTemplateError(template);
  if (error !== undefined) {
    throw new Error(error);
  }
};

/** Shared output target configuration schema consumed by CTS and DTP DTOs. */
export const sharedOutputTargetSchema = z
  .object({
    type: outputTargetTypeSchema,
    filename: z
      .string()
      .trim()
      .min(1, '파일명을 입력하세요.')
      .max(512, '파일명은 512자 이하로 입력하세요.')
      .superRefine((value, ctx) => {
        if (getFilenameTemplateError(value) !== undefined) {
          ctx.addIssue({
            code: 'custom',
            message: '파일명에 허용되지 않는 문자 또는 경로 탐색(., .., 선행 /)이 포함되어 있습니다.',
          });
        }
      }),
    ftp_host: z.string().trim().max(255, 'FTP 호스트는 255자 이하로 입력하세요.').optional(),
    ftp_port: z
      .number({ error: 'FTP 포트는 1~65535 정수여야 합니다.' })
      .int('FTP 포트는 1~65535 정수여야 합니다.')
      .min(1, 'FTP 포트는 1~65535 정수여야 합니다.')
      .max(65535, 'FTP 포트는 1~65535 정수여야 합니다.')
      .default(DEFAULT_FTP_PORT),
    ftp_user: z.string().trim().max(128, 'FTP 사용자는 128자 이하로 입력하세요.').optional(),
    ftp_passwd: z.string().max(255, 'FTP 비밀번호는 255자 이하로 입력하세요.').optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'FTP' && (value.ftp_host === undefined || value.ftp_host.trim() === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['ftp_host'],
        message: 'FTP 호스트를 입력하세요.',
      });
    }
  });

/** Inferred output target type shared across CTS and DTP. */
export type SharedOutputTarget = z.infer<typeof sharedOutputTargetSchema>;

/** Result of parsing a stored output target JSON value from persistence. */
export type ParsedStoredOutputTarget = {
  target: SharedOutputTarget | null;
  invalid: boolean;
  issues?: z.ZodError['issues'];
};

/**
 * Parses a stored output target JSON value without unsafe type casts.
 *
 * Returns `{ target: null, invalid: false }` for `null` / `undefined`,
 * `{ target, invalid: false }` when valid, and `{ target: null, invalid: true, issues }`
 * for malformed values (including malformed plain objects).
 *
 * @param value - Raw JSON value from persistence (map `Prisma.DbNull` to `null` before calling).
 * @returns Normalized parse result.
 * @throws This function does not throw.
 */
export const parseStoredOutputTarget = (value: unknown): ParsedStoredOutputTarget => {
  if (value === null || value === undefined) {
    return { target: null, invalid: false };
  }
  const parsed = sharedOutputTargetSchema.safeParse(value);
  if (!parsed.success) {
    return { target: null, invalid: true, issues: parsed.error.issues };
  }
  return { target: parsed.data, invalid: false };
};

/** Shared maximum attempt count (initial attempt + retries) for optimistic concurrency conflicts on output configs. */
export const OUTPUT_CONFLICT_MAX_ATTEMPTS = 2;

/** Shared user-facing error message for optimistic concurrency conflicts on output configs. */
export const OUTPUT_CONFLICT_ERROR_MESSAGE = '다른 요청에 의해 먼저 수정되었습니다. 다시 시도해주세요.';

/** Characters disallowed inside sanitized filename / zip path segments. */
export const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/**
 * Sanitizes a single filename or path segment by replacing unsafe characters
 * and `..` sequences with underscores.
 *
 * @param raw - Untrusted segment string.
 * @returns Sanitized segment string.
 * @throws This function does not throw.
 */
export const sanitizeFilenameSegment = (raw: string): string =>
  raw.replace(UNSAFE_FILENAME_CHARS, '_').replace(/\.\./g, '_');

/**
 * Formats an unknown caught error into a non-empty message string.
 * Pure JS helper safe for both Node.js and browser environments.
 *
 * @param error - Caught error value.
 * @param fallback - Message returned when no usable message string can be extracted.
 * @returns Error message string.
 * @throws This function does not throw.
 */
export const formatErrorMessage = (error: unknown, fallback = '요청을 처리할 수 없습니다.'): string => {
  let raw: string | null = null;
  if (error instanceof Error) {
    raw = error.message;
  } else if (typeof error === 'string') {
    raw = error;
  } else if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    raw = error.message;
  }
  if (raw === null) return fallback;
  return raw.trim().length > 0 ? raw : fallback;
};

/**
 * Normalizes a raw `pdf_standard` value from persistence.
 * `null` / `undefined` normalize to `'NONE'`; unknown non-null values throw a
 * plain {@link Error} so callers can wrap with their own HTTP or worker error type.
 *
 * @param raw - Raw `pdf_standard` DB column value.
 * @param context - Optional identifier context appended to the error message.
 * @returns Normalized {@link PdfStandard}.
 * @throws {Error} When `raw` is an unknown non-null string.
 */
export const normalizePdfStandardValue = (
  raw: string | null | undefined,
  context?: string,
): PdfStandard => {
  if (raw === null || raw === undefined) return 'NONE';
  if (isPdfStandard(raw)) return raw;
  const suffix = context !== undefined && context !== '' ? ` (${context})` : '';
  throw new Error(`지원하지 않는 pdfStandard 값입니다: ${raw}${suffix}`);
};

/**
 * Normalizes a raw `spot_color_policy` value from persistence.
 * `null` / `undefined` normalize to `'convert-to-process'`; unknown non-null
 * values throw a plain {@link Error} so callers can wrap with their own error type.
 *
 * @param raw - Raw `spot_color_policy` DB column value.
 * @param context - Optional identifier context appended to the error message.
 * @returns Normalized {@link SpotColorPolicySetting}.
 * @throws {Error} When `raw` is an unknown non-null string.
 */
export const normalizeSpotColorPolicyValue = (
  raw: string | null | undefined,
  context?: string,
): SpotColorPolicySetting => {
  if (raw === null || raw === undefined) return 'convert-to-process';
  if (isSpotColorPolicy(raw)) return raw;
  const suffix = context !== undefined && context !== '' ? ` (${context})` : '';
  throw new Error(`지원하지 않는 spotColorPolicy 값입니다: ${raw}${suffix}`);
};

/**
 * Formats a PDF standard value with its optional PDF/X-4 output intent and
 * spot-colour policy for table/summary display.
 *
 * @param input - PDF standard metadata fields.
 * @returns Localized display string.
 * @throws This function does not throw.
 */
export const formatPdfStandardDisplay = (input: {
  pdfStandard: PdfStandard;
  pdfx4OutputIntent: string | null;
  spotColorPolicy?: SpotColorPolicySetting | undefined;
}): string => {
  if (input.pdfStandard !== 'PDFX4') return PDF_STANDARD_LABELS[input.pdfStandard];
  const intentLabel =
    input.pdfx4OutputIntent === null
      ? '미지정'
      : isPdfOutputIntentPresetId(input.pdfx4OutputIntent)
        ? PDF_OUTPUT_INTENT_PRESET_LABELS[input.pdfx4OutputIntent]
        : `알 수 없음: ${input.pdfx4OutputIntent}`;
  const details =
    input.spotColorPolicy !== undefined
      ? `${intentLabel}, ${SPOT_COLOR_POLICY_LABELS[input.spotColorPolicy]}`
      : intentLabel;
  return `${PDF_STANDARD_LABELS.PDFX4} (${details})`;
};

/** UI labels for delivery target types. */
export const OUTPUT_TARGET_TYPE_LABELS: Readonly<Record<SharedOutputTargetType, string>> = {
  LOCAL: '로컬',
  FTP: 'FTP',
};

/** UI option list for delivery target type selects. */
export const OUTPUT_TARGET_TYPE_OPTIONS: ReadonlyArray<{
  value: SharedOutputTargetType;
  label: string;
}> = OUTPUT_TARGET_TYPES.map((value) => ({
  value,
  label: OUTPUT_TARGET_TYPE_LABELS[value],
}));

/** Effective PDF output configuration used to validate PDF/X-4 invariants. */
export type Pdfx4OutputConfigState = {
  enablePressPdf: boolean;
  enableTiff: boolean;
  pdfStandard: PdfStandard;
  pdfx4OutputIntent: string | null;
};

/**
 * Validates product-agnostic PDF/X-4 output configuration invariants.
 *
 * Returns a Korean user-facing error message when the effective state violates
 * PDF/X-4 requirements, or `null` when valid.
 *
 * @param state - Merged effective output settings.
 * @returns Validation error message or `null` when valid.
 * @throws This function does not throw.
 */
export const validatePdfx4OutputState = (state: Pdfx4OutputConfigState): string | null => {
  if (state.pdfStandard !== 'PDFX4') return null;
  if (!state.enablePressPdf) return 'PDF/X-4는 인쇄용 PDF가 활성화된 경우에만 사용할 수 있습니다.';
  if (state.enableTiff) return 'PDF/X-4는 TIFF 출력과 함께 사용할 수 없습니다.';
  if (!isPdfOutputIntentPresetId(state.pdfx4OutputIntent)) {
    return 'PDF/X-4를 사용하려면 유효한 ICC 프로파일을 선택해야 합니다.';
  }
  return null;
};

/**
 * Zod `superRefine` callback validating mutual exclusion of press PDF / TIFF
 * and PDF/X-4 output configuration invariants.
 *
 * @param value - Parsed create payload containing output flags and PDF/X-4 fields.
 * @param ctx - Zod refinement context.
 * @returns Nothing; adds a custom issue to `ctx` when invalid.
 * @throws This function does not throw.
 */
export const refineOutputPdfx4Config = (
  value: {
    enablePressPdf: boolean;
    enableTiff: boolean;
    pdfStandard: PdfStandard;
    pdfx4OutputIntent?: PdfOutputIntentPresetId | null | undefined;
  },
  ctx: z.RefinementCtx,
): void => {
  if (value.enablePressPdf && value.enableTiff) {
    ctx.addIssue({
      code: 'custom',
      path: ['enableTiff'],
      message: PRESS_TIFF_CONFLICT_MESSAGE,
    });
    return;
  }
  const error = validatePdfx4OutputState({
    enablePressPdf: value.enablePressPdf,
    enableTiff: value.enableTiff,
    pdfStandard: value.pdfStandard,
    pdfx4OutputIntent: value.pdfx4OutputIntent ?? null,
  });
  if (error !== null) {
    const path = value.enablePressPdf ? ['pdfx4OutputIntent'] : ['pdfStandard'];
    ctx.addIssue({
      code: 'custom',
      path,
      message: error,
    });
  }
};
