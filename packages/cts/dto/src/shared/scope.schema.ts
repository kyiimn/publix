import { z } from "zod";

/**
 * Schema for scoping routes by company UID.
 * Used in admin routes like /admin/company/:companyUid/dept.
 * The param field name is `companyUid` (not `uid`) to match the route param.
 */
export const companyScopeParamSchema = z.object({
  companyUid: z.string().uuid(),
});

/**
 * Schema for scoping routes by media UID.
 * Used in admin routes like /admin/media/:mediaUid/ad.
 */
export const mediaScopeParamSchema = z.object({
  mediaUid: z.string().uuid(),
});

/**
 * Generic UID param schema for sub-resource routes (e.g. /:uid).
 */
export const uidParamSchema = z.object({
  uid: z.string().uuid(),
});

export type CompanyScopeParam = z.infer<typeof companyScopeParamSchema>;
export type MediaScopeParam = z.infer<typeof mediaScopeParamSchema>;
export type UidParam = z.infer<typeof uidParamSchema>;