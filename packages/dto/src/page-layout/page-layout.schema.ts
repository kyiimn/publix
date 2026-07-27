import { z } from "zod";

export const PAGE_STATUS_VALUES = ["INIT", "EDIT", "PRESS"] as const;
export type PageStatusValue = (typeof PAGE_STATUS_VALUES)[number];

export const pageLayoutListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
});

export type PageLayoutListQuery = z.infer<typeof pageLayoutListQuerySchema>;

export const createPageLayoutSchema = z.object({
  planUid: z.string().uuid(),
  editionUid: z.string().uuid(),
});

export type CreatePageLayoutRequest = z.infer<typeof createPageLayoutSchema>;

export const savePageLayoutSchema = z.object({
  documentData: z.record(z.string(), z.unknown()),
});

export type SavePageLayoutRequest = z.infer<typeof savePageLayoutSchema>;

export const copyToEditionSchema = z.object({
  editionUid: z.string().uuid(),
  documentData: z.record(z.string(), z.unknown()),
});

export type CopyToEditionRequest = z.infer<typeof copyToEditionSchema>;