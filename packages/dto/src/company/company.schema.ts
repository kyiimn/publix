import { z } from "zod";
import { MCP_LIMIT_DISABLED, MCP_LIMIT_UNLIMITED } from "./company.enum.js";

// ── Create ────────────────────────────────────────────────────────────

/**
 * Schema for creating a new company.
 * `name` is required; role limits default to 0 (unlimited).
 */
export const createCompanySchema = z.object({
  name: z.string().min(1).max(128),
  isUse: z.boolean().default(true),
  userLimit: z.number().int().min(0).default(0),
  mediaLimit: z.number().int().min(0).default(0),
  pageLimit: z.number().int().min(0).default(0),
  retentionDays: z.number().int().min(0).default(0),
  storageLimit: z.number().int().min(0).default(0),
  mcpLimit: z.number().int().min(MCP_LIMIT_DISABLED).default(MCP_LIMIT_UNLIMITED),
});

// ── Update ────────────────────────────────────────────────────────────

/**
 * Schema for updating a company and its role.
 * All fields are optional — only provided fields are patched.
 */
export const updateCompanySchema = z.object({
  name: z.string().min(1).max(128).optional(),
  isUse: z.boolean().optional(),
  userLimit: z.number().int().min(0).optional(),
  mediaLimit: z.number().int().min(0).optional(),
  pageLimit: z.number().int().min(0).optional(),
  retentionDays: z.number().int().min(0).optional(),
  storageLimit: z.number().int().min(0).optional(),
  mcpLimit: z.number().int().min(MCP_LIMIT_DISABLED).optional(),
});

// ── Params ────────────────────────────────────────────────────────────

/**
 * Schema for route params containing a company UID.
 */
export const companyUidParamSchema = z.object({
  uid: z.string().uuid(),
});

// ── Inferred types ────────────────────────────────────────────────────

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const companyListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["name", "createdAt"]).default("createdAt"),
  sortOrder: sortOrderSchema.default("desc"),
  isUse: z.coerce.boolean().optional(),
}).merge(searchSchema);

export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;

export type CreateCompanyRequest = z.infer<typeof createCompanySchema>;
export type UpdateCompanyRequest = z.infer<typeof updateCompanySchema>;
export type CompanyUidParam = z.infer<typeof companyUidParamSchema>;