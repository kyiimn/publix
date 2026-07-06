import { z } from "zod";
import { MediaInfo } from "@/generated/client";

export type MediaEntity = MediaInfo;

export const createMediaSchema = z.object({
  mediaId: z.number().int().positive(),
  name: z.string().min(1).max(128),
  pressNum: z.number().int().min(0).default(0),
  serverJobTime: z.coerce.date().nullable().optional(),
  isUse: z.boolean().default(true),
});

export const updateMediaSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  pressNum: z.number().int().min(0).optional(),
  serverJobTime: z.coerce.date().nullable().optional(),
  isUse: z.boolean().optional(),
});

export type CreateMediaInput = z.infer<typeof createMediaSchema>;
export type UpdateMediaInput = z.infer<typeof updateMediaSchema>;