import { z } from "zod";
import { CompanyInfo, CompanyRole } from "@/generated/client";

// ── Entities ────────────────────────────────────────────────────────

/** Company entity with role data merged — safe for API responses */
export type CompanyEntity = Omit<CompanyInfo, never> & {
  role: Omit<CompanyRole, "uid" | "companyUid">;
};

// ── Validation schemas ──────────────────────────────────────────────

/**
 * Schema for creating a new company.
 * `name` is required; role limits default to 0 (unlimited).
 */
export const createCompanySchema = z.object({
  name: z.string().min(1).max(128),
  userLimit: z.number().int().min(0).default(0),
  mediaLimit: z.number().int().min(0).default(0),
  pageLimit: z.number().int().min(0).default(0),
  isUse: z.boolean().default(true),
});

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
});

/**
 * Schema for route params containing a company UID.
 */
export const companyUidParamSchema = z.object({
  uid: z.string().uuid(),
});

// ── Inferred types ──────────────────────────────────────────────────

export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;
export type CompanyUidParam = z.infer<typeof companyUidParamSchema>;