import { z } from "zod";
import { outputJobStatusSchema } from "../edition/edition.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";

/** Schema for requesting an asynchronous document PDF export. */
export const createDocumentExportSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

/** Schema for listing output jobs. */
export const outputJobListQuerySchema = paginationSchema.extend({
  editionUid: z.string().uuid().optional(),
  status: outputJobStatusSchema.optional(),
});

export type CreateDocumentExportRequest = z.infer<
  typeof createDocumentExportSchema
>;
export type OutputJobListQuery = z.infer<typeof outputJobListQuerySchema>;
