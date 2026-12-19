import { z } from "zod";
import {
  paginationSchema,
  searchSchema,
  sortOrderSchema,
} from "../shared/pagination.schema.js";

/** Schema for creating a department within a company. */
export const createDeptSchema = z.object({
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
});

/** Schema for updating a department. */
export const updateDeptSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
});

/** Schema for listing departments. */
export const deptListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["sort", "name", "createdAt"]).default("sort"),
    sortOrder: sortOrderSchema.default("asc"),
  })
  .merge(searchSchema);

export type CreateDeptRequest = z.infer<typeof createDeptSchema>;
export type UpdateDeptRequest = z.infer<typeof updateDeptSchema>;
export type DeptListQuery = z.infer<typeof deptListQuerySchema>;
