import { z } from "zod";
import {
  paginationSchema,
  searchSchema,
  sortOrderSchema,
} from "../shared/pagination.schema.js";

/** Schema for updating company settings. */
export const updateCompanySchema = z.object({
  name: z.string().min(1).max(128).optional(),
});

/**
 * Schema for creating a company together with its limits (system bootstrap).
 * Omitted limit fields fall back to the Prisma model defaults.
 * `maxTitles`, `maxUsers`, and `storageBytes` of `0` mean unlimited.
 */
export const createCompanySchema = z.object({
  name: z.string().min(1).max(128),
  maxTitles: z.number().int().min(0).optional(),
  maxUsers: z.number().int().min(0).optional(),
  storageBytes: z.bigint().min(0n).optional(),
  maxConcurrentOutputs: z.number().int().min(0).optional(),
  mcpLimit: z.number().int().min(-1).optional(),
});

/** Schema for listing companies (system bootstrap). */
export const companyListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["name", "createdAt"]).default("createdAt"),
    sortOrder: sortOrderSchema.default("desc"),
  })
  .merge(searchSchema);

export const companyUidParamSchema = z.object({
  uid: z.string().uuid(),
});

/**
 * Schema for updating company limits.
 * `storageBytes` is a bigint and must be serialized with `bigintJson`.
 * A `storageBytes` value of `0` means unlimited.
 */
export const updateCompanyLimitSchema = z.object({
  maxTitles: z.number().int().min(0).optional(),
  maxUsers: z.number().int().min(0).optional(),
  storageBytes: z.bigint().min(0n).optional(),
  maxConcurrentOutputs: z.number().int().min(0).optional(),
  mcpLimit: z.number().int().min(-1).optional(),
});

export type CreateCompanyRequest = z.infer<typeof createCompanySchema>;
export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;
export type CompanyUidParam = z.infer<typeof companyUidParamSchema>;
export type UpdateCompanyRequest = z.infer<typeof updateCompanySchema>;
export type UpdateCompanyLimitRequest = z.infer<typeof updateCompanyLimitSchema>;
