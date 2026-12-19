import { z } from "zod";

/**
 * Schema for login requests.
 * Both `loginId` and `password` must be non-empty strings.
 */
export const loginSchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

/** Schema for token refresh requests. */
export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

/**
 * Schema for self-service password change requests.
 *
 * The new password must differ from the current password and satisfies the
 * same min-8/max-128 constraint as `createUserSchema`.
 */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "새 비밀번호가 현재 비밀번호와 같습니다",
    path: ["newPassword"],
  });

export type LoginRequest = z.infer<typeof loginSchema>;
export type RefreshRequest = z.infer<typeof refreshSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>;
