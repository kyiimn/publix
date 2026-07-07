import { z } from "zod";
import { UserInfo } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

/** User entity without password — safe for API responses */
export type UserEntity = Omit<UserInfo, "password">;

export const createUserSchema = z.object({
  deptUid: z.string().uuid(),
  loginId: z.string().min(1).max(128),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(128),
  email: z.string().email().optional(),
  isUse: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  deptUid: z.string().uuid().optional(),
  password: z.string().min(8).max(128).optional(),
  name: z.string().min(1).max(128).optional(),
  email: z.string().email().nullable().optional(),
  isUse: z.boolean().optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UserUidParam = z.infer<typeof uidParamSchema>;

export { uidParamSchema };