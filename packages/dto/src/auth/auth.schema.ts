import { z } from "zod";

/**
 * Schema for login requests.
 * Both `loginId` and `password` must be non-empty strings.
 */
export const loginSchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

/**
 * Schema for token refresh requests.
 * `refreshToken` must be a non-empty string.
 */
export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

/**
 * Schema for self-service password change requests.
 *
 * The new password must differ from the current password. Password complexity
 * rules (min 8, max 128) mirror `createUserSchema` in `user.schema.ts` so that
 * admin-created users and self-service changes share the same constraints.
 *
 * Note: `newPasswordConfirm` is NOT part of this server schema — confirmation
 * equality is enforced client-side only (the server trusts the single
 * `newPassword` field, same convention as `createUserSchema`).
 *
 * @example
 * const parsed = changePasswordSchema.parse({
 *   currentPassword: 'old-pass-123',
 *   newPassword: 'new-pass-456',
 * });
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