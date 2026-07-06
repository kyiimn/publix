import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";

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
      res.status(401).json({ ok: false, message: "Unauthorized" });
      return;
    }
    try {
      const token = header.slice(7);
      req.user = await authService.verifyAccessToken(token);
      next();
    } catch {
      res.status(401).json({ ok: false, message: "Invalid or expired token" });
    }
  };
};