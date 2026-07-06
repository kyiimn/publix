import { z } from "zod";
import { Holiday } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export { uidParamSchema };

export type HolidayEntity = Holiday;

export const createHolidaySchema = z.object({
  name: z.string().min(1).max(128),
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
});

export const updateHolidaySchema = z.object({
  name: z.string().min(1).max(128).optional(),
  year: z.number().int().optional(),
  month: z.number().int().min(1).max(12).optional(),
  day: z.number().int().min(1).max(31).optional(),
});

export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;
export type HolidayUidParam = z.infer<typeof uidParamSchema>;