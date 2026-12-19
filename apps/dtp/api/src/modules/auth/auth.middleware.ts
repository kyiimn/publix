import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { ErrorCode } from "@publix/core";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";
import type { TokenPair } from "./auth.types";

const GRACE_CACHE_TTL_MS = 10_000;

export const createAuthenticate = (authService: AuthService) => {
  const inFlightRefreshes = new Map<string, Promise<TokenPair>>();
  const graceCache = new Map<string, { tokens: TokenPair; expiresAt: number }>();

  const dedupedRefresh = async (oldToken: string): Promise<TokenPair> => {
    const cached = graceCache.get(oldToken);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.tokens;
    }

    const inFlight = inFlightRefreshes.get(oldToken);
    if (inFlight) {
      return inFlight;
    }

    const promise = authService
      .refresh(oldToken)
      .finally(() => inFlightRefreshes.delete(oldToken));

    inFlightRefreshes.set(oldToken, promise);

    const tokens = await promise;
    graceCache.set(oldToken, {
      tokens,
      expiresAt: Date.now() + GRACE_CACHE_TTL_MS,
    });
    setTimeout(() => graceCache.delete(oldToken), GRACE_CACHE_TTL_MS).unref?.();
    return tokens;
  };

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const accessToken = req.cookies?.access_token as string | undefined;
    if (accessToken) {
      try {
        req.user = await authService.verifyAccessToken(accessToken);
        next();
        return;
      } catch {
        // fall through to refresh rotation
      }
    }

    const refreshToken = req.cookies?.refresh_token as string | undefined;
    if (refreshToken) {
      try {
        const tokens = await dedupedRefresh(refreshToken);
        res.cookie("access_token", tokens.accessToken, ACCESS_COOKIE_OPTIONS);
        res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
        req.user = await authService.verifyAccessToken(tokens.accessToken);
        next();
        return;
      } catch {
        res.clearCookie("access_token", { path: "/" });
        res.clearCookie("refresh_token", { path: "/" });
      }
    }

    res.status(401).json({ ok: false, message: "Unauthorized", code: ErrorCode.UNAUTHORIZED });
  };
};
