import { z } from "zod";

/**
 * Schema for creating a holiday within a media.
 * `mediaUid` comes from the route parameter, not the request body.
 */
export const createHolidaySchema = z.object({
  name: z.string().min(1).max(128),
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
});

/**
 * Schema for updating a holiday. All fields are mutable.
 */
export const updateHolidaySchema = z.object({
  name: z.string().min(1).max(128).optional(),
  year: z.number().int().optional(),
  month: z.number().int().min(1).max(12).optional(),
  day: z.number().int().min(1).max(31).optional(),
});

export type CreateHolidayRequest = z.infer<typeof createHolidaySchema>;
export type UpdateHolidayRequest = z.infer<typeof updateHolidaySchema>;