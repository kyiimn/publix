/**
 * Shared PDF/X-4 and PDF/X-1a:2001 output-intent preset identifiers and labels.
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
  'wan-ifra-newspaper26v5-gray',
  'fogra39',
  'japan-color-2001-coated',
  'srgb-iec61966-2-1',
] as const;

/** OutputIntent preset identifier union. */
export type PdfOutputIntentPresetId = (typeof PDF_OUTPUT_INTENT_PRESET_IDS)[number];

/** Human-readable labels for each OutputIntent preset. */
export const PDF_OUTPUT_INTENT_PRESET_LABELS: Readonly<Record<PdfOutputIntentPresetId, string>> = {
  'wan-ifra-newspaper26v5': 'WAN-IFRA Newspaper 26v5 (신문 냉형)',
  'wan-ifra-newspaper26v5-gray': 'WAN-IFRA Newspaper 26v5 Grayscale (신문 냉형 GRAY)',
  fogra39: 'FOGRA39 (ISO Coated v2 ECI)',
  'japan-color-2001-coated': 'Japan Color 2001 Coated',
  'srgb-iec61966-2-1': 'sRGB IEC61966-2.1',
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

/** Allowed CMYK-only OutputIntent preset identifiers for PDF/X-1a:2001. */
export const PDF_X1A_OUTPUT_INTENT_PRESET_IDS = [
  'wan-ifra-newspaper26v5',
  'fogra39',
  'japan-color-2001-coated',
] as const;

/** CMYK-only OutputIntent preset identifier union allowed for PDF/X-1a. */
export type Pdfx1aOutputIntentPresetId = (typeof PDF_X1A_OUTPUT_INTENT_PRESET_IDS)[number];

/** UI option list (value + label) for PDF/X-1a CMYK-only OutputIntent presets. */
export const PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS: ReadonlyArray<{
  value: Pdfx1aOutputIntentPresetId;
  label: string;
}> = PDF_X1A_OUTPUT_INTENT_PRESET_IDS.map((id) => ({
  value: id,
  label: PDF_OUTPUT_INTENT_PRESET_LABELS[id],
}));

/** Zod schema validating a CMYK-only OutputIntent preset ID for PDF/X-1a. */
export const pdfx1aOutputIntentPresetIdSchema = z.enum(PDF_X1A_OUTPUT_INTENT_PRESET_IDS);

/**
 * Checks whether a value is a CMYK-only OutputIntent preset ID allowed for
 * PDF/X-1a:2001 (Gray/RGB presets are rejected by ISO 15930-1 §6.3.1).
 *
 * @param value - Candidate value.
 * @returns True when the value is one of {@link PDF_X1A_OUTPUT_INTENT_PRESET_IDS}.
 * @throws This function does not throw.
 */
export const isPdfx1aOutputIntentPresetId = (
  value: unknown,
): value is Pdfx1aOutputIntentPresetId =>
  typeof value === 'string' && (PDF_X1A_OUTPUT_INTENT_PRESET_IDS as readonly string[]).includes(value);

/** Shared mutual-exclusion message for press PDF + TIFF flags. */
export const PRESS_TIFF_CONFLICT_MESSAGE = '인쇄용 PDF와 TIFF는 동시에 사용할 수 없습니다.';

/** PDF output standard selection (`NONE`, `PDFX4`, or `PDFX1A`). */
export const PDF_STANDARDS = ['NONE', 'PDFX4', 'PDFX1A'] as const;

/** PDF output standard union. */
export type PdfStandard = (typeof PDF_STANDARDS)[number];

/** UI labels for PDF output standards. */
export const PDF_STANDARD_LABELS: Readonly<Record<PdfStandard, string>> = {
  NONE: '없음',
  PDFX4: 'PDF/X-4',
  PDFX1A: 'PDF/X-1a:2001',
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
 * @returns True when the value is `'NONE'`, `'PDFX4'`, or `'PDFX1A'`.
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
 * Formats a PDF standard value with its optional PDF/X output intent and
 * spot-colour policy for table/summary display.
 *
 * `PDFX4` and `PDFX1A` render as `<label> (<intent label>[, <policy label>])`;
 * `NONE` renders its bare label.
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
  if (input.pdfStandard !== 'PDFX4' && input.pdfStandard !== 'PDFX1A') {
    return PDF_STANDARD_LABELS[input.pdfStandard];
  }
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
  return `${PDF_STANDARD_LABELS[input.pdfStandard]} (${details})`;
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

/** Default PDF/X-1a flatten resolution (DPI). */
export const PDFX1A_DEFAULT_FLATTEN_DPI = 300;

/** Minimum allowed PDF/X-1a flatten resolution (DPI). */
export const PDFX1A_MIN_FLATTEN_DPI = 72;

/** Maximum allowed PDF/X-1a flatten resolution (DPI). */
export const PDFX1A_MAX_FLATTEN_DPI = 2400;

/** Default PDF/X-1a flatten quality (0~100). */
export const PDFX1A_DEFAULT_FLATTEN_QUALITY = 100;

/** Minimum allowed PDF/X-1a flatten quality (%). */
export const PDFX1A_MIN_FLATTEN_QUALITY = 0;

/** Maximum allowed PDF/X-1a flatten quality (%). */
export const PDFX1A_MAX_FLATTEN_QUALITY = 100;

/** Environment variable name for the PDF/X-1a flatten resolution default. */
export const PDFX1A_FLATTEN_DPI_ENV = 'PDFX1A_FLATTEN_DPI';

/** Environment variable name for the PDF/X-1a flatten quality default. */
export const PDFX1A_FLATTEN_QUALITY_ENV = 'PDFX1A_FLATTEN_QUALITY';

/** Range error message for an out-of-range PDF/X-1a flatten resolution. */
export const PDFX1A_FLATTEN_DPI_RANGE_MESSAGE = '평탄화 해상도는 72~2400(DPI) 사이여야 합니다.';

/** Range error message for an out-of-range PDF/X-1a flatten quality. */
export const PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE = '평탄화 품질은 0~100 사이여야 합니다.';

/** Source identifier for a resolved PDF/X-1a flatten field. */
type FlattenValueSource = 'override' | 'stored' | 'env';

/**
 * Checks whether a numeric PDF/X-1a flatten resolution is an in-range integer.
 *
 * @param value - Candidate resolution value.
 * @returns True when the value is an integer within 72~2400.
 * @throws This function does not throw.
 */
const isFlattenDpiInRange = (value: number): boolean =>
  Number.isInteger(value) &&
  value >= PDFX1A_MIN_FLATTEN_DPI &&
  value <= PDFX1A_MAX_FLATTEN_DPI;

/**
 * Checks whether a numeric PDF/X-1a flatten quality is an in-range integer.
 *
 * @param value - Candidate quality value.
 * @returns True when the value is an integer within 0~100.
 * @throws This function does not throw.
 */
const isFlattenQualityInRange = (value: number): boolean =>
  Number.isInteger(value) &&
  value >= PDFX1A_MIN_FLATTEN_QUALITY &&
  value <= PDFX1A_MAX_FLATTEN_QUALITY;

/**
 * Validates a single resolved PDF/X-1a flatten field and returns its numeric value.
 *
 * String values (environment variables) have leading/trailing whitespace
 * trimmed and must be unsigned decimal integers; numeric values must be
 * integers within `[min, max]`. Any violation throws a Korean {@link Error}
 * naming the offending value and source.
 *
 * @param raw - Raw field value (number for override/stored, string for env).
 * @param source - Which precedence layer the value came from.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @param label - Human-readable field label for the error message.
 * @returns Validated integer value.
 * @throws {Error} When the value is a non-integer, NaN, or out of range.
 */
const validateFlattenField = (
  raw: number | string,
  source: FlattenValueSource,
  min: number,
  max: number,
  label: string,
): number => {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`평탄화 ${label} 값이 올바르지 않습니다: ${raw} (${source})`);
    }
    const parsed = Number(trimmed);
    if (parsed < min || parsed > max) {
      throw new Error(`평탄화 ${label} 값이 올바르지 않습니다: ${raw} (${source})`);
    }
    return parsed;
  }
  if (!Number.isInteger(raw) || raw < min || raw > max) {
    throw new Error(`평탄화 ${label} 값이 올바르지 않습니다: ${raw} (${source})`);
  }
  return raw;
};

/**
 * Resolves one PDF/X-1a flatten field with precedence override > stored > env > default.
 *
 * Whitespace-only environment values are treated as unset and fall through to
 * the default.
 *
 * @param input - Field candidates and range/default metadata.
 * @returns Resolved numeric value.
 * @throws {Error} When the winning candidate is invalid (see {@link validateFlattenField}).
 */
const resolveFlattenField = (input: {
  override: number | undefined;
  stored: number | null;
  env: string | undefined;
  defaultValue: number;
  min: number;
  max: number;
  label: string;
}): number => {
  if (input.override !== undefined) {
    return validateFlattenField(input.override, 'override', input.min, input.max, input.label);
  }
  if (input.stored !== null) {
    return validateFlattenField(input.stored, 'stored', input.min, input.max, input.label);
  }
  if (input.env !== undefined && input.env.trim() !== '') {
    return validateFlattenField(input.env, 'env', input.min, input.max, input.label);
  }
  return input.defaultValue;
};

/**
 * Resolves the effective PDF/X-1a flatten settings (`dpi`, `quality`) with
 * per-field precedence override > stored > env > default (XD-8).
 *
 * `env` is injected so the resolver never reads `process` directly; omit it to
 * skip environment lookup entirely. Whitespace-only environment values are
 * treated as unset. Invalid (non-integer / out-of-range / NaN) values throw a
 * Korean {@link Error} naming the offending value and source.
 *
 * @param input - Precedence layers for each field.
 * @returns Resolved `{ dpi, quality }` settings.
 * @throws {Error} When a winning override/stored/env value is invalid.
 *
 * @example
 * ```ts
 * resolvePdfx1aFlattenSettings({
 *   override: { flattenQuality: 90 },
 *   stored: { pdfx1aFlattenDpi: 150 },
 *   env: { PDFX1A_FLATTEN_DPI: '200' },
 * });
 * // → { dpi: 150, quality: 90 }
 * ```
 */
export const resolvePdfx1aFlattenSettings = (input: {
  override?: { flattenDpi?: number; flattenQuality?: number } | null;
  stored?: { pdfx1aFlattenDpi?: number | null; pdfx1aFlattenQuality?: number | null } | null;
  env?: Readonly<Record<string, string | undefined>>;
}): { dpi: number; quality: number } => {
  const dpi = resolveFlattenField({
    override: input.override?.flattenDpi,
    stored: input.stored?.pdfx1aFlattenDpi ?? null,
    env: input.env?.[PDFX1A_FLATTEN_DPI_ENV],
    defaultValue: PDFX1A_DEFAULT_FLATTEN_DPI,
    min: PDFX1A_MIN_FLATTEN_DPI,
    max: PDFX1A_MAX_FLATTEN_DPI,
    label: '해상도(DPI)',
  });
  const quality = resolveFlattenField({
    override: input.override?.flattenQuality,
    stored: input.stored?.pdfx1aFlattenQuality ?? null,
    env: input.env?.[PDFX1A_FLATTEN_QUALITY_ENV],
    defaultValue: PDFX1A_DEFAULT_FLATTEN_QUALITY,
    min: PDFX1A_MIN_FLATTEN_QUALITY,
    max: PDFX1A_MAX_FLATTEN_QUALITY,
    label: '품질',
  });
  return { dpi, quality };
};

/** Effective PDF output configuration used to validate PDF/X-4 / PDF/X-1a invariants. */
export type PdfxOutputConfigState = {
  enablePressPdf: boolean;
  enableTiff: boolean;
  pdfStandard: PdfStandard;
  pdfx4OutputIntent: string | null;
  pdfx1aFlattenDpi?: number | null | undefined;
  pdfx1aFlattenQuality?: number | null | undefined;
};

/**
 * Validates product-agnostic PDF/X output configuration invariants, branching
 * by standard.
 *
 * Returns a Korean user-facing error message when the effective state violates
 * the selected standard's requirements, or `null` when valid. `PDFX4` and
 * `PDFX1A` both require press PDF enabled, TIFF disabled, and a known ICC
 * preset; `PDFX1A` additionally validates the flatten fields when present.
 *
 * @param state - Merged effective output settings.
 * @returns Validation error message or `null` when valid.
 * @throws This function does not throw.
 */
export const validatePdfxOutputState = (state: PdfxOutputConfigState): string | null => {
  if (state.pdfStandard === 'PDFX4') {
    if (!state.enablePressPdf) return 'PDF/X-4는 인쇄용 PDF가 활성화된 경우에만 사용할 수 있습니다.';
    if (state.enableTiff) return 'PDF/X-4는 TIFF 출력과 함께 사용할 수 없습니다.';
    if (!isPdfOutputIntentPresetId(state.pdfx4OutputIntent)) {
      return 'PDF/X-4를 사용하려면 유효한 ICC 프로파일을 선택해야 합니다.';
    }
    return null;
  }
  if (state.pdfStandard === 'PDFX1A') {
    if (!state.enablePressPdf) return 'PDF/X-1a:2001는 인쇄용 PDF가 활성화된 경우에만 사용할 수 있습니다.';
    if (state.enableTiff) return 'PDF/X-1a:2001는 TIFF 출력과 함께 사용할 수 없습니다.';
    if (!isPdfx1aOutputIntentPresetId(state.pdfx4OutputIntent)) {
      return 'PDF/X-1a:2001는 CMYK ICC 프로파일만 사용할 수 있습니다.';
    }
    if (state.pdfx1aFlattenDpi !== undefined && state.pdfx1aFlattenDpi !== null) {
      if (!isFlattenDpiInRange(state.pdfx1aFlattenDpi)) {
        return PDFX1A_FLATTEN_DPI_RANGE_MESSAGE;
      }
    }
    if (state.pdfx1aFlattenQuality !== undefined && state.pdfx1aFlattenQuality !== null) {
      if (!isFlattenQualityInRange(state.pdfx1aFlattenQuality)) {
        return PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE;
      }
    }
    return null;
  }
  return null;
};

/**
 * Zod `superRefine` callback validating mutual exclusion of press PDF / TIFF
 * and PDF/X output configuration invariants.
 *
 * @param value - Parsed create payload containing output flags and PDF/X fields.
 * @param ctx - Zod refinement context.
 * @returns Nothing; adds a custom issue to `ctx` when invalid.
 * @throws This function does not throw.
 */
export const refineOutputPdfxConfig = (
  value: {
    enablePressPdf: boolean;
    enableTiff: boolean;
    pdfStandard: PdfStandard;
    pdfx4OutputIntent?: PdfOutputIntentPresetId | null | undefined;
    pdfx1aFlattenDpi?: number | null | undefined;
    pdfx1aFlattenQuality?: number | null | undefined;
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
  const error = validatePdfxOutputState({
    enablePressPdf: value.enablePressPdf,
    enableTiff: value.enableTiff,
    pdfStandard: value.pdfStandard,
    pdfx4OutputIntent: value.pdfx4OutputIntent ?? null,
    pdfx1aFlattenDpi: value.pdfx1aFlattenDpi ?? null,
    pdfx1aFlattenQuality: value.pdfx1aFlattenQuality ?? null,
  });
  if (error !== null) {
    let path: string[];
    if (error === PDFX1A_FLATTEN_DPI_RANGE_MESSAGE) {
      path = ['pdfx1aFlattenDpi'];
    } else if (error === PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE) {
      path = ['pdfx1aFlattenQuality'];
    } else {
      path = value.enablePressPdf ? ['pdfx4OutputIntent'] : ['pdfStandard'];
    }
    ctx.addIssue({
      code: 'custom',
      path,
      message: error,
    });
  }
};
