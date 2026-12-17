import { z } from "zod";

/** Schema for updating company settings. */
export const updateCompanySchema = z.object({
  name: z.string().min(1).max(200).optional(),
});

/**
 * Schema for updating company limits.
 * `storageBytes` is a bigint and must be serialized with `bigintJson`.
 */
export const updateCompanyLimitSchema = z.object({
  maxTitles: z.number().int().min(0).optional(),
  maxUsers: z.number().int().min(0).optional(),
  storageBytes: z.bigint().optional(),
  maxConcurrentOutputs: z.number().int().min(0).optional(),
  mcpLimit: z.number().int().min(-1).optional(),
});

export type UpdateCompanyRequest = z.infer<typeof updateCompanySchema>;
export type UpdateCompanyLimitRequest = z.infer<typeof updateCompanyLimitSchema>;
