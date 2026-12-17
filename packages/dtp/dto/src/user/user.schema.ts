import { z } from "zod";
import { companyRoleSchema } from "../company/company.enum.js";
import {
  booleanFilterSchema,
  paginationSchema,
  searchSchema,
  sortOrderSchema,
} from "../shared/pagination.schema.js";

/** Schema for creating a user. `password` is bcrypt-hashed by the service. */
export const createUserSchema = z.object({
  deptUid: z.string().uuid().optional(),
  loginId: z.string().min(1).max(100),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(100),
  email: z.string().email().optional(),
  companyRole: companyRoleSchema,
});

/** Schema for updating a user. `loginId` is immutable and omitted. */
export const updateUserSchema = z.object({
  deptUid: z.string().uuid().nullable().optional(),
  password: z.string().min(8).max(128).optional(),
  name: z.string().min(1).max(100).optional(),
  email: z.string().email().nullable().optional(),
  companyRole: companyRoleSchema.optional(),
  isUse: z.boolean().optional(),
});

/** Schema for listing users. */
export const userListQuerySchema = paginationSchema
  .extend({
    sortBy: z.enum(["name", "loginId", "createdAt"]).default("createdAt"),
    sortOrder: sortOrderSchema.default("desc"),
    isUse: booleanFilterSchema,
    companyRole: companyRoleSchema.optional(),
  })
  .merge(searchSchema);

export type CreateUserRequest = z.infer<typeof createUserSchema>;
export type UpdateUserRequest = z.infer<typeof updateUserSchema>;
export type UserListQuery = z.infer<typeof userListQuerySchema>;
