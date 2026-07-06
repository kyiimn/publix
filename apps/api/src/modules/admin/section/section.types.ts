import { z } from "zod";
import { SectionInfo as Section } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type SectionEntity = Section;

export const createSectionSchema = z.object({
  code: z.string().min(1).max(2),
  name: z.string().min(1).max(128),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updateSectionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
export type SectionUidParam = z.infer<typeof uidParamSchema>;