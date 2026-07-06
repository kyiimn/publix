import { z } from "zod";
import { AdInfo as Ad } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export type AdEntity = Ad;

export const createAdSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updateAdSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional(),
  height: z.number().int().positive().optional(),
  width: z.number().int().positive().optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreateAdInput = z.infer<typeof createAdSchema>;
export type UpdateAdInput = z.infer<typeof updateAdSchema>;
export type AdUidParam = z.infer<typeof uidParamSchema>;

export { uidParamSchema };