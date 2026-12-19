import { Request } from "express";
import { createLogger } from "@publix/core";
import { authService } from "@/modules/auth/auth.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import type { ProbedSession } from "@publix/layout-session";

const logger = createLogger("OAuthSessionProbe");

const ACCESS_COOKIE = "access_token";
const REFRESH_COOKIE = "refresh_token";

const toProbedSession = (user: AuthUserEntity): ProbedSession => ({
  userUid: user.uid,
  userName: user.name,
  companyUid: user.companyUid,
});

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
