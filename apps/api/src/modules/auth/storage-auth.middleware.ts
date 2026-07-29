import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { AUTH_CODES } from "./auth-codes";

/**
 * Creates middleware that authenticates storage file requests via the
 * HttpOnly access_token cookie (browsers loading fonts via `@font-face`).
 *
 * @param authService - The AuthService instance used to verify tokens
 */
export const createStorageAuth = (authService: AuthService) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const cookieToken = req.cookies?.access_token as string | undefined;
    if (cookieToken) {
      try {
        const user = await authService.verifyAccessToken(cookieToken);
        req.user = user;
        next();
        return;
      } catch {
        res.clearCookie("access_token", { path: "/" });
      }
    }

    res.status(401).json({ ok: false, message: "Authentication required", code: AUTH_CODES.AUTH_REQUIRED });
  };
};