import { z } from "zod";
import { paginationSchema } from "../shared/pagination.schema.js";

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4096;

const editionCompositionItemSchema = z.object({
  documentTemplateUid: z.string().uuid(),
  documentName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  assigneeUserUid: z.string().uuid().nullable().optional(),
});

/** Schema for creating an edition composition template. */
export const createEditionCompositionSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  titleUid: z.string().uuid().nullable().optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
  items: z.array(editionCompositionItemSchema).min(1),
});

/** Schema for updating edition composition template metadata. */
export const updateEditionCompositionSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).nullable().optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

/** Schema for replacing the full item list of an edition composition template. */
export const replaceEditionCompositionItemsSchema = z.object({
  items: z.array(editionCompositionItemSchema).min(1),
});

/** Schema for listing edition composition templates. */
export const editionCompositionListQuerySchema = paginationSchema.extend({
  titleUid: z.string().uuid().optional(),
  search: z.string().optional(),
});

export type EditionCompositionItemRequest = z.infer<typeof editionCompositionItemSchema>;
export type CreateEditionCompositionRequest = z.infer<
  typeof createEditionCompositionSchema
>;
export type UpdateEditionCompositionRequest = z.infer<
  typeof updateEditionCompositionSchema
>;
export type ReplaceEditionCompositionItemsRequest = z.infer<
  typeof replaceEditionCompositionItemsSchema
>;
export type EditionCompositionListQuery = z.infer<
  typeof editionCompositionListQuerySchema
>;
