import { z } from "zod";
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
} from "@publix/dto";
import {
  booleanFilterSchema,
  paginationSchema,
  searchSchema,
  sortOrderSchema,
} from "../shared/pagination.schema.js";

const CMYK_CHANNEL = z.number().int().min(0).max(100);

const pdfx1aFlattenDpiSchema = z
  .number({ error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
  .int({ error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
  .min(PDFX1A_MIN_FLATTEN_DPI, { error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
  .max(PDFX1A_MAX_FLATTEN_DPI, { error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
  .nullable();

const pdfx1aFlattenQualitySchema = z
  .number({ error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
  .int({ error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
  .min(PDFX1A_MIN_FLATTEN_QUALITY, { error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
  .max(PDFX1A_MAX_FLATTEN_QUALITY, { error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
  .nullable();

export const createFontSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  titleUid: z.string().uuid().optional(),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

export const updateFontSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).nullable().optional(),
  fileName: z.string().min(1).max(256).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export const fontListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
    sortOrder: sortOrderSchema.default("asc"),
  })
  .extend(searchSchema.shape)
  .extend({
    isUse: booleanFilterSchema,
  });

export const createColorSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  c: CMYK_CHANNEL,
  m: CMYK_CHANNEL,
  y: CMYK_CHANNEL,
  k: CMYK_CHANNEL,
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

export const updateColorSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).nullable().optional(),
  c: CMYK_CHANNEL.optional(),
  m: CMYK_CHANNEL.optional(),
  y: CMYK_CHANNEL.optional(),
  k: CMYK_CHANNEL.optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export const colorListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
    sortOrder: sortOrderSchema.default("asc"),
  })
  .extend(searchSchema.shape)
  .extend({
    isUse: booleanFilterSchema,
  });

export const createUnitSchema = z.object({
  fontSize: z.string().min(1).max(10).default("mm"),
  lineGap: z.string().min(1).max(10).default("percent"),
  letterSpacing: z.string().min(1).max(10).default("percent"),
});

export const updateUnitSchema = z.object({
  fontSize: z.string().min(1).max(10).optional(),
  lineGap: z.string().min(1).max(10).optional(),
  letterSpacing: z.string().min(1).max(10).optional(),
});

/**
 * Schema for creating an output preset.
 *
 * Normalization contract: when `pdfStandard === 'NONE'`, the server clears
 * `pdfx4OutputIntent` to `null`, resets `spotColorPolicy` to
 * `'convert-to-process'`, and clears `pdfx1aFlattenDpi` /
 * `pdfx1aFlattenQuality` to `null`. When `pdfStandard === 'PDFX4'`, the
 * flatten fields are cleared to `null` (they apply to `PDFX1A` only).
 */
export const createOutputPresetSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "프리셋명을 입력하세요.")
    .max(128, "프리셋명은 128자 이하로 입력하세요."),
  enablePdf: z.boolean().default(false),
  enablePressPdf: z.boolean().default(false),
  enableTiff: z.boolean().default(false),
  enableCropMarks: z.boolean().default(false),
  enableBleedMarks: z.boolean().default(false),
  pdfTarget: sharedOutputTargetSchema.nullable().optional(),
  pressPdfTarget: sharedOutputTargetSchema.nullable().optional(),
  tiffTarget: sharedOutputTargetSchema.nullable().optional(),
  pdfStandard: pdfStandardSchema.default("NONE"),
  pdfx4OutputIntent: pdfOutputIntentPresetIdSchema.nullable().optional(),
  spotColorPolicy: spotColorPolicySchema.default("convert-to-process"),
  pdfx1aFlattenDpi: pdfx1aFlattenDpiSchema.optional(),
  pdfx1aFlattenQuality: pdfx1aFlattenQualitySchema.optional(),
}).superRefine(refineOutputPdfxConfig);

/**
 * Schema for updating an output preset. All fields optional.
 *
 * Normalization contract: when the effective `pdfStandard` is `'NONE'`, the
 * server clears `pdfx4OutputIntent` to `null`, resets `spotColorPolicy` to
 * `'convert-to-process'`, and clears `pdfx1aFlattenDpi` /
 * `pdfx1aFlattenQuality` to `null` (even if the client sent non-default values
 * alongside `pdfStandard: 'NONE'`). When the effective `pdfStandard` is
 * `'PDFX4'`, the flatten fields are cleared to `null`.
 */
export const updateOutputPresetSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "프리셋명을 입력하세요.")
    .max(128, "프리셋명은 128자 이하로 입력하세요.")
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

export const outputPresetListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["name", "createdAt"]).default("createdAt"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .extend(searchSchema.shape);

export const resourceQuerySchema = z.object({
  titleUid: z.string().uuid().optional(),
});

export type CreateFontRequest = z.infer<typeof createFontSchema>;
export type UpdateFontRequest = z.infer<typeof updateFontSchema>;
export type FontListQuery = z.infer<typeof fontListQuerySchema>;
export type CreateColorRequest = z.infer<typeof createColorSchema>;
export type UpdateColorRequest = z.infer<typeof updateColorSchema>;
export type ColorListQuery = z.infer<typeof colorListQuerySchema>;
export type CreateUnitRequest = z.infer<typeof createUnitSchema>;
export type UpdateUnitRequest = z.infer<typeof updateUnitSchema>;
export type OutputTarget = z.infer<typeof sharedOutputTargetSchema>;
export type CreateOutputPresetRequest = z.infer<typeof createOutputPresetSchema>;
export type UpdateOutputPresetRequest = z.infer<typeof updateOutputPresetSchema>;
export type OutputPresetListQuery = z.infer<typeof outputPresetListQuerySchema>;
export type ResourceQuery = z.infer<typeof resourceQuerySchema>;
