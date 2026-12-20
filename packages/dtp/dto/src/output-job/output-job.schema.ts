import { z } from "zod";
import { outputJobStatusSchema } from "../edition/edition.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";

/** Print mark flags accepted by async PDF export endpoints. */
export const exportPrintMarksSchema = z
  .object({
    cropMarks: z.boolean().optional(),
    bleedMarks: z.boolean().optional(),
  })
  .strict();

/** Output options accepted by async document/book PDF export endpoints. */
export const exportPdfOptionsSchema = z
  .object({
    printMarks: exportPrintMarksSchema.optional(),
    outputMode: z.enum(["pages", "spreads"]).optional(),
  })
  .strict();

/** Schema for requesting an asynchronous document PDF export. */
export const createDocumentExportSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: exportPdfOptionsSchema.optional(),
});

/** Schema for listing output jobs. */
export const outputJobListQuerySchema = paginationSchema.extend({
  editionUid: z.string().uuid().optional(),
  status: outputJobStatusSchema.optional(),
});

export type ExportPrintMarksDto = z.infer<typeof exportPrintMarksSchema>;
export type ExportPdfOptionsDto = z.infer<typeof exportPdfOptionsSchema>;
export type CreateDocumentExportRequest = z.infer<
  typeof createDocumentExportSchema
>;
export type OutputJobListQuery = z.infer<typeof outputJobListQuerySchema>;
