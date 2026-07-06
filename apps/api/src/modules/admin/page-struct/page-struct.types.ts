import { z } from "zod";
import { PageStructInfo as PageStruct } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type PageStructEntity = PageStruct;

export const createPageStructSchema = z.object({
  name: z.string().min(1).max(128),
  paddingTop: z.number().int(),
  paddingBottom: z.number().int(),
  paddingLeft: z.number().int(),
  paddingRight: z.number().int(),
  height: z.number().int(),
  width: z.number().int(),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updatePageStructSchema = z.object({
  paddingTop: z.number().int().optional(),
  paddingBottom: z.number().int().optional(),
  paddingLeft: z.number().int().optional(),
  paddingRight: z.number().int().optional(),
  height: z.number().int().optional(),
  width: z.number().int().optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreatePageStructInput = z.infer<typeof createPageStructSchema>;
export type UpdatePageStructInput = z.infer<typeof updatePageStructSchema>;
export type PageStructUidParam = z.infer<typeof uidParamSchema>;