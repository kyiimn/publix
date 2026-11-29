import { z } from 'zod';

/**
 * Output target type — determines how the generated file is delivered.
 *
 * - `LOCAL`: Save to a local directory on the server.
 * - `FTP`: Transfer to a remote FTP server.
 */
export const outputTargetTypeSchema = z.enum(['LOCAL', 'FTP']);

/**
 * Output target configuration — describes where and how a generated file is delivered.
 *
 * Each enabled output format (PDF / 인쇄용 PDF / TIFF) has its own target.
 * Disabling a format does NOT clear its target data — the values are preserved so
 * the user can toggle the format back on without re-entering the configuration.
 *
 * @property type       - Delivery method: `LOCAL` (save to server) or `FTP` (transfer to remote server)
 * @property filename   - File naming rule using substitution keys (see below).
 *                        Example: `%M_%YYYY%MM%DD_%P` → `01_20260729_03.pdf`
 * @property ftp_host   - FTP server hostname (required when type is FTP)
 * @property ftp_port   - FTP server port (default 21, only used when type is FTP)
 * @property ftp_user   - FTP login username (only used when type is FTP)
 * @property ftp_passwd - FTP login password (only used when type is FTP)
 *
 * ---
 *
 * ### 파일명 치환 규칙 (Filename Substitution Keys)
 *
 * The `filename` field supports the following substitution keys:
 *
 * | Key      | Description              | Example          |
 * |----------|--------------------------|------------------|
 * | `%M`     | 매체ID (2자리)           | `01`             |
 * | `%P`     | 면 (2자리)               | `03`             |
 * | `%A`     | 광고지역CODE             | `SEOUL`          |
 * | `%R`     | 지역CODE                 | `GN`             |
 * | `%E`     | 판ID (2자리)             | `01`             |
 * | `%S`     | 섹션CODE                 | `A`              |
 * | `%YYYY`  | 게재년 (4자리)           | `2026`           |
 * | `%MM`    | 게재월 (2자리)           | `07`             |
 * | `%DD`    | 게재일 (2자리)           | `29`             |
 */
export const outputTargetSchema = z.object({
  type: outputTargetTypeSchema,
  filename: z.string().min(1).max(512),
  ftp_host: z.string().max(255).optional(),
  ftp_port: z.number().int().min(1).max(65535).default(21),
  ftp_user: z.string().max(128).optional(),
  ftp_passwd: z.string().max(255).optional(),
});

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
 */
export const createOutputInfoSchema = z.object({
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

/**
 * Schema for updating an output info. All fields optional.
 */
export const updateOutputInfoSchema = z.object({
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

import { paginationSchema, sortOrderSchema, searchSchema } from '../shared/pagination.schema.js';

export const outputInfoListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(['name', 'createdAt']).default('createdAt'),
  sortOrder: sortOrderSchema.default('desc'),
}).merge(searchSchema);

export type OutputTargetType = z.infer<typeof outputTargetTypeSchema>;
export type OutputTarget = z.infer<typeof outputTargetSchema>;
export type OutputInfoListQuery = z.infer<typeof outputInfoListQuerySchema>;
export type CreateOutputInfoRequest = z.infer<typeof createOutputInfoSchema>;
export type UpdateOutputInfoRequest = z.infer<typeof updateOutputInfoSchema>;