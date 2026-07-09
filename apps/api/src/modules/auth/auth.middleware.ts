import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { AUTH_CODES } from "./auth-codes";

/**
 * Creates an Express middleware that validates a Bearer access token.
 * On success, attaches `req.user` (AuthUserEntity); on failure, responds 401.
 * @param authService - The AuthService instance used to verify tokens
 */
export const createAuthenticate = (authService: AuthService) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ ok: false, message: "Unauthorized", code: AUTH_CODES.UNAUTHORIZED });
      return;
    }
    try {
      const token = header.slice(7);
      req.user = await authService.verifyAccessToken(token);
      next();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid or expired token";
      const code = err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : AUTH_CODES.INVALID_TOKEN;
      res.status(401).json({ ok: false, message, code });
    }
  };
};