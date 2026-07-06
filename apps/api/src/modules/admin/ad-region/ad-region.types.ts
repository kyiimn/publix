import { z } from "zod";
import { AdRegionInfo as AdRegion } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type AdRegionEntity = AdRegion;

export const createAdRegionSchema = z.object({
  code: z.string().min(1).max(2),
  name: z.string().min(1).max(128),
  isUse: z.boolean().default(true),
  sort: z.number().int().default(0),
});

export const updateAdRegionSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  isUse: z.boolean().optional(),
  sort: z.number().int().optional(),
});

export type CreateAdRegionInput = z.infer<typeof createAdRegionSchema>;
export type UpdateAdRegionInput = z.infer<typeof updateAdRegionSchema>;
export type AdRegionUidParam = z.infer<typeof uidParamSchema>;