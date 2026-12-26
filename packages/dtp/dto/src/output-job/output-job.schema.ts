import { z } from "zod";
import { pdfOutputIntentPresetIdSchema, spotColorPolicySchema } from "@publix/dto";
import { outputJobStatusSchema } from "../edition/edition.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";

/** Print mark flags accepted by async PDF export endpoints. */
export const exportPrintMarksSchema = z
  .object({
    cropMarks: z.boolean().optional(),
    bleedMarks: z.boolean().optional(),
  })
  .strict();

/** Shared book document UID subset schema (non-empty, unique UUIDs). */
export const BookDocumentUidsSchema = z
  .array(z.string().uuid())
  .min(1)
  .refine((uids) => new Set(uids).size === uids.length, {
    message: "documentUids에 중복된 문서 UID가 있습니다",
  });

/** PDF/X-4 options accepted by async document/book PDF export endpoints. */
export const exportPdfx4Schema = z
  .object({
    outputIntent: pdfOutputIntentPresetIdSchema,
    spotColorPolicy: spotColorPolicySchema.optional(),
  })
  .strict();

/** Client request output options accepted by async document/book PDF export endpoints. */
export const exportPdfRequestOptionsSchema = z
  .object({
    printMarks: exportPrintMarksSchema.optional(),
    outputMode: z.enum(["pages", "spreads"]).optional(),
    pdfx4: exportPdfx4Schema.optional(),
  })
  .strict();

/** Persisted/worker output options stored in `OutputJob.options`. */
export const exportPdfOptionsSchema = exportPdfRequestOptionsSchema
  .extend({
    /** Preset UID the stored options were resolved from (server metadata). */
    resolvedFromPresetUid: z.string().uuid().optional(),
    /** Optional book document UID subset for subset rendering. */
    documentUids: BookDocumentUidsSchema.optional(),
  })
  .strict();

/** Schema for requesting an asynchronous document PDF export. */
export const createDocumentExportSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: exportPdfRequestOptionsSchema.optional(),
});

/** Schema for listing output jobs. */
export const outputJobListQuerySchema = paginationSchema.extend({
  editionUid: z.string().uuid().optional(),
  status: outputJobStatusSchema.optional(),
});

export type ExportPrintMarksDto = z.infer<typeof exportPrintMarksSchema>;
export type ExportPdfx4Dto = z.infer<typeof exportPdfx4Schema>;
export type ExportPdfRequestOptionsDto = z.infer<
  typeof exportPdfRequestOptionsSchema
>;
export type ExportPdfOptionsDto = z.infer<typeof exportPdfOptionsSchema>;
export type CreateDocumentExportRequest = z.infer<
  typeof createDocumentExportSchema
>;
export type OutputJobListQuery = z.infer<typeof outputJobListQuerySchema>;
