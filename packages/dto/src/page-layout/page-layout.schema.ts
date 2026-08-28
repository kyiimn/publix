import { z } from "zod";

export const PAGE_STATUS_VALUES = ["INIT", "EDIT", "PRESS"] as const;
export type PageStatusValue = (typeof PAGE_STATUS_VALUES)[number];

export const PAGE_STATUS_LABELS: Record<PageStatusValue, string> = {
  INIT: "대기",
  EDIT: "편집",
  PRESS: "강판",
};

export const PAGE_STATUS_STYLES: Record<PageStatusValue, string> = {
  INIT: "bg-muted text-muted-foreground",
  EDIT: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  PRESS: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
};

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

export const createNewPageLayoutSchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
  editionUid: z.string().uuid(),
  sectionUid: z.string().uuid(),
  regionUid: z.string().uuid(),
  pageStructUid: z.string().uuid(),
  pageName: z.string().min(1).max(128),
  page: z.number().int().min(1),
  sectionPage: z.number().int().min(1),
  colorType: z.enum(["CMYK", "GRAY", "RGB"]),
  adInfoUid: z.string().uuid().optional(),
  pageHeaderUid: z.string().uuid().optional(),
  pageTemplateUid: z.string().uuid().optional(),
}).refine(
  (data) => (data.pageHeaderUid !== undefined) !== (data.pageTemplateUid !== undefined),
  {
    message: "pageHeaderUid 또는 pageTemplateUid 중 하나는 반드시 선택되어야 합니다.",
    path: ["pageHeaderUid"],
  },
);

export type CreateNewPageLayoutRequest = z.infer<typeof createNewPageLayoutSchema>;

export const savePageLayoutSchema = z.object({
  documentData: z.record(z.string(), z.unknown()),
});

export type SavePageLayoutRequest = z.infer<typeof savePageLayoutSchema>;

export const copyToEditionSchema = z.object({
  editionUid: z.string().uuid(),
  documentData: z.record(z.string(), z.unknown()),
});

export type CopyToEditionRequest = z.infer<typeof copyToEditionSchema>;

export const proofPageLayoutSchema = z.object({
  printerUid: z.string().uuid(),
  documentData: z.record(z.string(), z.unknown()),
});

export type ProofPageLayoutRequest = z.infer<typeof proofPageLayoutSchema>;