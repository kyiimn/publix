import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { AuthUserEntity } from "./auth.types";
import { AUTH_CODES } from "./auth-codes";

/**
 * Creates middleware that authenticates storage file requests.
 *
 * Accepts either:
 * 1. `Authorization: Bearer <token>` header (API clients, existing flow)
 * 2. `access_token` HttpOnly cookie (browsers loading fonts via `@font-face`)
 *
 * The cookie path is set to `/storage` so it is only sent on storage requests.
 *
 * @param authService - The AuthService instance used to verify tokens
 */
export const createStorageAuth = (authService: AuthService) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    let user: AuthUserEntity | null = null;

    // 1. Try Bearer header first (API clients)
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      try {
        const token = header.slice(7);
        user = await authService.verifyAccessToken(token);
      } catch {
        // Fall through to cookie check
      }
    }

    // 2. Try HttpOnly cookie (browsers via @font-face etc.)
    if (!user) {
      const cookieToken = req.cookies?.access_token as string | undefined;
      if (cookieToken) {
        try {
          user = await authService.verifyAccessToken(cookieToken);
        } catch {
          // Invalid or expired cookie — clear it
          res.clearCookie("access_token", { path: "/storage" });
        }
      }
    }

    if (!user) {
      res.status(401).json({ ok: false, message: "Authentication required", code: AUTH_CODES.AUTH_REQUIRED });
      return;
    }

    req.user = user;
    next();
  };
};