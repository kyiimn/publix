import { z } from "zod";
import { EditionInfo as Edition } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type EditionEntity = Edition;

export const createEditionSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1).max(128),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updateEditionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreateEditionInput = z.infer<typeof createEditionSchema>;
export type UpdateEditionInput = z.infer<typeof updateEditionSchema>;
export type EditionUidParam = z.infer<typeof uidParamSchema>;