import { z } from "zod";

/**
 * Schema for creating a user.
 * `password` is plaintext at the API boundary and will be bcrypt-hashed by the service.
 */
export const createUserSchema = z.object({
  deptUid: z.string().uuid(),
  loginId: z.string().min(1).max(128),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(128),
  email: z.string().email().optional(),
  isUse: z.boolean().default(true),
});

/**
 * Schema for updating a user.
 * `loginId` is immutable and therefore omitted.
 * `password` is optional and will be re-hashed if provided.
 */
export const updateUserSchema = z.object({
  deptUid: z.string().uuid().optional(),
  password: z.string().min(8).max(128).optional(),
  name: z.string().min(1).max(128).optional(),
  email: z.string().email().nullable().optional(),
  isUse: z.boolean().optional(),
});

import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

export const userListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["name", "loginId", "createdAt"]).default("createdAt"),
  sortOrder: sortOrderSchema.default("desc"),
  isUse: z.coerce.boolean().optional(),
}).merge(searchSchema);

export type UserListQuery = z.infer<typeof userListQuerySchema>;

export type CreateUserRequest = z.infer<typeof createUserSchema>;
export type UpdateUserRequest = z.infer<typeof updateUserSchema>;