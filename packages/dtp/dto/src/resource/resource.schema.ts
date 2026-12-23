import { z } from "zod";
import {
  booleanFilterSchema,
  paginationSchema,
  searchSchema,
  sortOrderSchema,
} from "../shared/pagination.schema.js";

const CMYK_CHANNEL = z.number().int().min(0).max(100);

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
  .merge(searchSchema)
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
  .merge(searchSchema)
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

const outputTargetSchema = z.object({
  type: z.enum(["LOCAL", "FTP"]),
  filename: z.string().min(1).max(512),
  ftp_host: z.string().max(255).optional(),
  ftp_port: z.number().int().min(1).max(65535).default(21),
  ftp_user: z.string().max(128).optional(),
  ftp_passwd: z.string().max(255).optional(),
});

export const createOutputPresetSchema = z.object({
  name: z.string().min(1).max(128),
  enablePdf: z.boolean().default(false),
  enablePressPdf: z.boolean().default(false),
  enableTiff: z.boolean().default(false),
  enableCropMarks: z.boolean().default(false),
  enableBleedMarks: z.boolean().default(false),
  pdfTarget: outputTargetSchema.nullable().optional(),
  pressPdfTarget: outputTargetSchema.nullable().optional(),
  tiffTarget: outputTargetSchema.nullable().optional(),
});

export const updateOutputPresetSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  enablePdf: z.boolean().optional(),
  enablePressPdf: z.boolean().optional(),
  enableTiff: z.boolean().optional(),
  enableCropMarks: z.boolean().optional(),
  enableBleedMarks: z.boolean().optional(),
  pdfTarget: outputTargetSchema.nullable().optional(),
  pressPdfTarget: outputTargetSchema.nullable().optional(),
  tiffTarget: outputTargetSchema.nullable().optional(),
});

export const outputPresetListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["name", "createdAt"]).default("createdAt"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .merge(searchSchema);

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
export type OutputTarget = z.infer<typeof outputTargetSchema>;
export type CreateOutputPresetRequest = z.infer<typeof createOutputPresetSchema>;
export type UpdateOutputPresetRequest = z.infer<typeof updateOutputPresetSchema>;
export type OutputPresetListQuery = z.infer<typeof outputPresetListQuerySchema>;
export type ResourceQuery = z.infer<typeof resourceQuerySchema>;
