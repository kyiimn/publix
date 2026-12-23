import { z } from "zod";
import { editorSessionIdSchema } from "../shared/editor-session.schema.js";
import { booleanFilterSchema, paginationSchema } from "../shared/pagination.schema.js";

/** Schema for creating a document. Initial content is cloned from a template or minimal A4 data. */
export const createDocumentSchema = z.object({
  editionUid: z.string().uuid(),
  title: z.string().min(1).max(200),
  documentTemplateUid: z.string().uuid().optional(),
});

/** Schema for updating document metadata. */
export const updateDocumentSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  assignedUserUid: z.string().uuid().nullable().optional(),
});

/** Schema for listing documents. */
export const documentListQuerySchema = paginationSchema.extend({
  editionUid: z.string().uuid().optional(),
  assignedToMe: booleanFilterSchema,
});

/** Schema for PUT document content with optimistic version check. */
export const contentPutSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  baseVersion: z.number().int().min(1),
  sessionId: editorSessionIdSchema.optional(),
});

export type CreateDocumentRequest = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentRequest = z.infer<typeof updateDocumentSchema>;
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;
export type ContentPutRequest = z.infer<typeof contentPutSchema>;
