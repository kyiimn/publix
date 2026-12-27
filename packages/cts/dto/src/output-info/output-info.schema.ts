import { z } from 'zod';
import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  pdfOutputIntentPresetIdSchema,
  pdfStandardSchema,
  refineOutputPdfxConfig,
  sharedOutputTargetSchema,
  spotColorPolicySchema,
} from '@publix/dto';
import { paginationSchema, sortOrderSchema, searchSchema } from '../shared/pagination.schema.js';

/**
 * PDF/X-1a flatten resolution (DPI): optional integer within 72~2400, or null.
 * `null` / omission means "use the server default (300)".
 */
const pdfx1aFlattenDpiSchema = z
  .number({ error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
  .int(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE)
  .min(PDFX1A_MIN_FLATTEN_DPI, PDFX1A_FLATTEN_DPI_RANGE_MESSAGE)
  .max(PDFX1A_MAX_FLATTEN_DPI, PDFX1A_FLATTEN_DPI_RANGE_MESSAGE)
  .nullable();

/**
 * PDF/X-1a flatten quality (%): optional integer within 0~100, or null.
 * `null` / omission means "use the server default (100)".
 */
const pdfx1aFlattenQualitySchema = z
  .number({ error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
  .int(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE)
  .min(PDFX1A_MIN_FLATTEN_QUALITY, PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE)
  .max(PDFX1A_MAX_FLATTEN_QUALITY, PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE)
  .nullable();

/**
 * Schema for creating an output info (transmission target).
 *
 * `enablePressPdf` and `enableTiff` are mutually exclusive —
 * only one of the two can be enabled at a time. Enabling one
 * automatically disables the other. `enablePdf` is independent.
 *
 * Target data (`pdfTarget`, `pressPdfTarget`, `tiffTarget`) is preserved
 * even when the corresponding enable flag is false, so users can toggle
 * formats without losing their configuration.
 *
 * Normalization contract: when `pdfStandard === 'NONE'`, the server clears
 * `pdfx4OutputIntent`, `pdfx1aFlattenDpi`, and `pdfx1aFlattenQuality` to
 * `null`. When `pdfStandard === 'PDFX4'`, the server clears
 * `pdfx1aFlattenDpi` and `pdfx1aFlattenQuality` to `null` (they apply to
 * `PDFX1A` only).
 */
export const createOutputInfoSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '이름을 입력하세요.')
    .max(128, '이름은 128자 이하로 입력하세요.'),
  enablePdf: z.boolean().default(false),
  enablePressPdf: z.boolean().default(false),
  enableTiff: z.boolean().default(false),
  enableCropMarks: z.boolean().default(false),
  enableBleedMarks: z.boolean().default(false),
  pdfTarget: sharedOutputTargetSchema.nullable().optional(),
  pressPdfTarget: sharedOutputTargetSchema.nullable().optional(),
  tiffTarget: sharedOutputTargetSchema.nullable().optional(),
  pdfStandard: pdfStandardSchema.default('NONE'),
  pdfx4OutputIntent: pdfOutputIntentPresetIdSchema.nullable().optional(),
  spotColorPolicy: spotColorPolicySchema.optional(),
  pdfx1aFlattenDpi: pdfx1aFlattenDpiSchema.optional(),
  pdfx1aFlattenQuality: pdfx1aFlattenQualitySchema.optional(),
}).superRefine(refineOutputPdfxConfig);

/**
 * Schema for updating an output info. All fields optional.
 *
 * Normalization contract: when the effective `pdfStandard` is `'NONE'`, the
 * server clears `pdfx4OutputIntent`, `pdfx1aFlattenDpi`, and
 * `pdfx1aFlattenQuality` to `null` (even if the client sent values alongside
 * `pdfStandard: 'NONE'`). When the effective `pdfStandard` is `'PDFX4'`,
 * the server clears `pdfx1aFlattenDpi` and `pdfx1aFlattenQuality` to `null`.
 */
export const updateOutputInfoSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '이름을 입력하세요.')
    .max(128, '이름은 128자 이하로 입력하세요.')
    .optional(),
  enablePdf: z.boolean().optional(),
  enablePressPdf: z.boolean().optional(),
  enableTiff: z.boolean().optional(),
  enableCropMarks: z.boolean().optional(),
  enableBleedMarks: z.boolean().optional(),
  pdfTarget: sharedOutputTargetSchema.nullable().optional(),
  pressPdfTarget: sharedOutputTargetSchema.nullable().optional(),
  tiffTarget: sharedOutputTargetSchema.nullable().optional(),
  pdfStandard: pdfStandardSchema.optional(),
  pdfx4OutputIntent: pdfOutputIntentPresetIdSchema.nullable().optional(),
  spotColorPolicy: spotColorPolicySchema.optional(),
  pdfx1aFlattenDpi: pdfx1aFlattenDpiSchema.optional(),
  pdfx1aFlattenQuality: pdfx1aFlattenQualitySchema.optional(),
});

export const outputInfoListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(['name', 'createdAt']).default('createdAt'),
    sortOrder: sortOrderSchema.default('desc'),
  })
  .extend(searchSchema.shape);

export type OutputTarget = z.infer<typeof sharedOutputTargetSchema>;
export type OutputInfoListQuery = z.infer<typeof outputInfoListQuerySchema>;
export type CreateOutputInfoRequest = z.infer<typeof createOutputInfoSchema>;
export type UpdateOutputInfoRequest = z.infer<typeof updateOutputInfoSchema>;
