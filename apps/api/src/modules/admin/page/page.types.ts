import { z } from "zod";
import { PageInfo as Page } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type PageEntity = Page;

export const createPageSchema = z.object({
  name: z.string().min(1).max(128),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updatePageSchema = z.object({
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreatePageInput = z.infer<typeof createPageSchema>;
export type UpdatePageInput = z.infer<typeof updatePageSchema>;
export type PageUidParam = z.infer<typeof uidParamSchema>;