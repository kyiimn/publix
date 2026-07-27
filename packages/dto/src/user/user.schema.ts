import { z } from "zod";

// ── Create ────────────────────────────────────────────────────────────

/**
 * Schema for creating a user.
 * `password` is plaintext at the API boundary and will be bcrypt-hashed by the service.
 * Role fields (isAdmin, isPlanner, isEditor, isUse) are flattened at top level
 * and create the 1:1 UserRole alongside UserInfo.
 */
export const createUserSchema = z.object({
  deptUid: z.string().uuid(),
  loginId: z.string().min(1).max(128),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(128),
  email: z.string().email().optional(),
  isAdmin: z.boolean().default(false),
  isPlanner: z.boolean().default(false),
  isEditor: z.boolean().default(false),
  isAd: z.boolean().default(false),
  isPrintControl: z.boolean().default(false),
  isUse: z.boolean().default(true),
  mediaUid: z.string().uuid().nullable().optional(),
});

// ── Update ────────────────────────────────────────────────────────────

/**
 * Schema for updating a user.
 * `loginId` is immutable and therefore omitted.
 * `password` is optional and will be re-hashed if provided.
 * Role fields are optional and flattened at top level — only provided fields are patched.
 */
export const updateUserSchema = z.object({
  deptUid: z.string().uuid().optional(),
  password: z.string().min(8).max(128).optional(),
  name: z.string().min(1).max(128).optional(),
  email: z.string().email().nullable().optional(),
  isAdmin: z.boolean().optional(),
  isPlanner: z.boolean().optional(),
  isEditor: z.boolean().optional(),
  isAd: z.boolean().optional(),
  isPrintControl: z.boolean().optional(),
  isUse: z.boolean().optional(),
  mediaUid: z.string().uuid().nullable().optional(),
});

// ── List query ────────────────────────────────────────────────────────

import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

export const userListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["name", "loginId", "createdAt"]).default("createdAt"),
  sortOrder: sortOrderSchema.default("desc"),
  isUse: booleanFilterSchema,
  role: z.enum(["admin", "planner", "editor"]).optional(),
}).merge(searchSchema);

// ── Duplicate check ──────────────────────────────────────────────────

/** Schema for checking loginId availability. */
export const checkLoginIdSchema = z.object({
  loginId: z.string().min(1).max(128),
});

export type UserListQuery = z.infer<typeof userListQuerySchema>;

export type CheckLoginIdRequest = z.infer<typeof checkLoginIdSchema>;

export type CreateUserRequest = z.infer<typeof createUserSchema>;
export type UpdateUserRequest = z.infer<typeof updateUserSchema>;