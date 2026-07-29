import { z } from "zod";

export const printControlListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
  editionUid: z.string().uuid(),
});

export type PrintControlListQuery = z.infer<typeof printControlListQuerySchema>;

export const printControlPreviewQuerySchema = z.object({
  publishUid: z.string().uuid(),
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
  adRegionUid: z.string().uuid().nullable().optional(),
});

export type PrintControlPreviewQuery = z.infer<typeof printControlPreviewQuerySchema>;

export const assignOutputSchema = z.object({
  publishUid: z.string().uuid(),
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
  adRegionUid: z.string().uuid().nullable().optional(),
  outputInfoUid: z.string().uuid().nullable(),
});

export type AssignOutputRequest = z.infer<typeof assignOutputSchema>;

export const unpressPageSchema = z.object({
  pageLayoutUid: z.string().uuid(),
});

export type UnpressPageRequest = z.infer<typeof unpressPageSchema>;

export const unpressAdSchema = z.object({
  pageLayoutAdUid: z.string().uuid(),
});

export type UnpressAdRequest = z.infer<typeof unpressAdSchema>;