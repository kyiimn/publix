import { z } from "zod";

/**
 * Schema for creating a holiday within a media.
 * `mediaUid` identifies the parent media (was previously from route param).
 */
export const createHolidaySchema = z.object({
  mediaUid: z.string().uuid(),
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

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const holidayListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["year", "month", "day", "name"]).default("year"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  year: z.coerce.number().int().optional(),
}).merge(searchSchema);

export type HolidayListQuery = z.infer<typeof holidayListQuerySchema>;

export type CreateHolidayRequest = z.infer<typeof createHolidaySchema>;
export type UpdateHolidayRequest = z.infer<typeof updateHolidaySchema>;