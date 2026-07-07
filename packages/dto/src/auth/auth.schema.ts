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

export type LoginRequest = z.infer<typeof loginSchema>;
export type RefreshRequest = z.infer<typeof refreshSchema>;