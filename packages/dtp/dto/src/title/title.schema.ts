import { z } from "zod";
import { publicationTypeSchema } from "./title.enum.js";
import {
  booleanFilterSchema,
  paginationSchema,
  searchSchema,
} from "../shared/pagination.schema.js";

/** Schema for creating a title. */
export const createTitleSchema = z.object({
  name: z.string().min(1).max(200),
  publicationType: publicationTypeSchema,
  subtitle: z.string().max(255).optional(),
  imprint: z.string().max(100).optional(),
  series: z.string().max(100).optional(),
  authorsJson: z.unknown().optional(),
  issn: z.string().max(9).optional(),
  onixMetadata: z.unknown().optional(),
});

/** Schema for updating a title. */
export const updateTitleSchema = createTitleSchema.partial();

/** Schema for listing titles (`mine=true` filters to assigned titles). */
export const titleListQuerySchema = paginationSchema
  .extend({ mine: booleanFilterSchema })
  .merge(searchSchema);

export type CreateTitleRequest = z.infer<typeof createTitleSchema>;
export type UpdateTitleRequest = z.infer<typeof updateTitleSchema>;
export type TitleListQuery = z.infer<typeof titleListQuerySchema>;
