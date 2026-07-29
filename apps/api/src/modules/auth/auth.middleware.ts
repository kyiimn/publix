import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { AUTH_CODES } from "./auth-codes";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";

/**
 * Creates an Express middleware that authenticates via HttpOnly access_token
 * cookie, with automatic refresh-token rotation when the access token is
 * missing or expired.
 *
 * Flow:
 * 1. Verify the access_token cookie → attach `req.user` and continue.
 * 2. If access token verification fails AND a refresh_token cookie exists,
 *    rotate the refresh token and issue a new token pair.
 *    Both new access_token and refresh_token are set as HttpOnly cookies.
 *    `req.user` is attached and the request continues normally.
 * 3. If neither succeeds, respond 401.
 *
 * @param authService - The AuthService instance used to verify/issue tokens
 */
export const createAuthenticate = (authService: AuthService) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    // 1. Try access_token cookie
    const accessToken = req.cookies?.access_token as string | undefined;
    if (accessToken) {
      try {
        req.user = await authService.verifyAccessToken(accessToken);
        next();
        return;
      } catch {
        // Access token invalid/expired — fall through to refresh-cookie rotation
      }
    }

    // 2. Try refresh-token cookie rotation
    const refreshToken = req.cookies?.refresh_token as string | undefined;
    if (refreshToken) {
      try {
        const tokens = await authService.refresh(refreshToken);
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

    // 3. No valid credentials
    res.status(401).json({ ok: false, message: "Unauthorized", code: AUTH_CODES.UNAUTHORIZED });
  };
};