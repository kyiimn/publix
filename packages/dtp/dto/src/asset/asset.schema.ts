import { z } from "zod";

/** Asset listing scope. */
export const ASSET_SCOPE = ["TITLE", "COMPANY", "ALL"] as const;

/** Asset listing scope. */
export type AssetScope = (typeof ASSET_SCOPE)[number];

/** Schema for listing assets. */
export const assetListQuerySchema = z.object({
  titleUid: z.string().uuid().optional(),
  scope: z.enum(ASSET_SCOPE).optional(),
});

/** Schema for multipart asset metadata. */
export const assetMetadataSchema = z.object({
  name: z.string().min(1).max(255),
  titleUid: z.string().uuid().optional(),
  tags: z.array(z.string()).default([]),
  skipPathExtraction: z.boolean().default(false),
});

/** Schema for multipart asset version upload fields. */
export const assetVersionUploadSchema = z.object({
  skipPathExtraction: z.boolean().default(false),
});

/** Schema for asset version path params (`/assets/:uid/versions/:no/...`). */
export const assetVersionParamSchema = z.object({
  uid: z.string().uuid(),
  no: z.coerce.number().int().min(1),
});

export type AssetListQuery = z.infer<typeof assetListQuerySchema>;
export type AssetMetadataRequest = z.infer<typeof assetMetadataSchema>;
export type AssetVersionUploadRequest = z.infer<typeof assetVersionUploadSchema>;
export type AssetVersionParam = z.infer<typeof assetVersionParamSchema>;
