import { z } from "zod";
import { UserInfo, UserToken } from "@/generated/client";

// ── Entities ────────────────────────────────────────────────────────

/** User entity without password — safe to return in API responses.
 * Includes companyUid resolved through the user's department. */
export type AuthUserEntity = Omit<UserInfo, "password"> & {
  companyUid: string;
};

// ── Token types ─────────────────────────────────────────────────────

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};

// ── Validation schemas ──────────────────────────────────────────────

export const loginSchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

// ── Inferred types ──────────────────────────────────────────────────

export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;

// ── Prisma types (re-exported for convenience) ──────────────────────

export type { UserInfo, UserToken };