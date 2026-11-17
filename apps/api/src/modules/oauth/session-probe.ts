import { Request } from "express";
import { createLogger } from "@publix/core";
import { AuthService } from "@/modules/auth/auth.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("OAuthSessionProbe");

/** Identity resolved from the browser's existing publix session. */
export type ProbedSession = {
  userUid: string;
  userName: string;
  companyUid: string;
};

const authService = new AuthService();

/** Name of the human session cookie issued by the login flow. */
const ACCESS_COOKIE = "access_token";

/** Name of the persistent refresh cookie issued by the login flow. */
const REFRESH_COOKIE = "refresh_token";

/**
 * Projects an auth entity onto the fields the consent screen needs.
 *
 * @param user - Authenticated user entity.
 * @returns The delegating identity.
 */
const toProbedSession = (user: AuthUserEntity): ProbedSession => ({
  userUid: user.uid,
  userName: user.name,
  companyUid: user.companyUid,
});

/**
 * Verifies the caller's existing session **without mutating it** (invariant I-2).
 *
 * This is deliberately narrower than the `authenticate` middleware: that
 * middleware rotates the refresh token and rewrites both cookies when the access
 * token has expired, which would touch the user's session lifecycle from inside
 * the OAuth consent flow. Here the access cookie is only *read*.
 *
 * When the access cookie has expired, the persistent refresh cookie is verified
 * through `AuthService.verifyRefreshSession`, which applies the same activation
 * and session-ownership checks while writing nothing. A session is therefore
 * usable for consent for as long as the refresh token itself remains the active
 * one (14 days by default), and no password re-entry is needed just because the
 * one-hour access token elapsed.
 *
 * @param req - Request carrying the browser's cookies.
 * @returns The delegating identity, or `null` when no live session exists.
 *
 * @example
 * ```typescript
 * const session = await probeSession(req);
 * if (session === null) {
 *   renderNeedLoginPage(res);
 *   return;
 * }
 * ```
 */
export const probeSession = async (req: Request): Promise<ProbedSession | null> => {
  const accessToken = req.cookies?.[ACCESS_COOKIE] as string | undefined;
  if (typeof accessToken === "string" && accessToken !== "") {
    try {
      return toProbedSession(await authService.verifyAccessToken(accessToken));
    } catch (error) {
      logger.debug("OAuth session probe rejected the access token", {
        reason: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  const refreshToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (typeof refreshToken === "string" && refreshToken !== "") {
    try {
      return toProbedSession(await authService.verifyRefreshSession(refreshToken));
    } catch (error) {
      logger.debug("OAuth session probe rejected the refresh token", {
        reason: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return null;
};
