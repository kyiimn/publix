import { z } from "zod";
import { paginationSchema } from "../shared/pagination.schema.js";

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4096;

/** Opaque DocumentData JSON payload (engine-owned — server never parses it). */
export const documentTemplateDataSchema = z.record(z.string(), z.unknown());

/** Schema for creating a document template. */
export const createDocumentTemplateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  titleUid: z.string().uuid().nullable().optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
  data: documentTemplateDataSchema,
});

/** Schema for updating document template metadata (content is replaced separately). */
export const updateDocumentTemplateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).nullable().optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

/** Schema for listing document templates. */
export const documentTemplateListQuerySchema = paginationSchema.extend({
  titleUid: z.string().uuid().optional(),
  search: z.string().optional(),
});

/** Schema for replacing document template content. */
export const replaceDocumentTemplateContentSchema = z.object({
  data: documentTemplateDataSchema,
});

export type CreateDocumentTemplateRequest = z.infer<
  typeof createDocumentTemplateSchema
>;
export type UpdateDocumentTemplateRequest = z.infer<
  typeof updateDocumentTemplateSchema
>;
export type DocumentTemplateListQuery = z.infer<
  typeof documentTemplateListQuerySchema
>;
export type ReplaceDocumentTemplateContentRequest = z.infer<
  typeof replaceDocumentTemplateContentSchema
>;
