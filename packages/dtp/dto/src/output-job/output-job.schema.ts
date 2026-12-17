import { z } from "zod";
import { outputJobStatusSchema } from "../edition/edition.enum.js";

/** Schema for requesting an asynchronous document PDF export. */
export const createDocumentExportSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

/** Schema for listing output jobs. */
export const outputJobListQuerySchema = z.object({
  editionUid: z.string().uuid().optional(),
  status: outputJobStatusSchema.optional(),
});

export type CreateDocumentExportRequest = z.infer<
  typeof createDocumentExportSchema
>;
export type OutputJobListQuery = z.infer<typeof outputJobListQuerySchema>;
