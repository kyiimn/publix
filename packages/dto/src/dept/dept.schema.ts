import { z } from "zod";

/**
 * Schema for creating a department within a company.
 * `deptId` is part of the unique key (deptId, companyUid) and immutable after creation.
 */
export const createDeptSchema = z.object({
  deptId: z.number().int().positive(),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a department.
 * `deptId` is intentionally omitted — it is part of the unique key and immutable.
 */
export const updateDeptSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const deptListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "deptId", "createdAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

export type DeptListQuery = z.infer<typeof deptListQuerySchema>;

export type CreateDeptRequest = z.infer<typeof createDeptSchema>;
export type UpdateDeptRequest = z.infer<typeof updateDeptSchema>;