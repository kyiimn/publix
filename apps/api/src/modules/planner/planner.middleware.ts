import { Request, Response, NextFunction } from "express";
import { HttpError } from "@/lib/http-error";
import { AUTH_CODES } from "@/modules/auth/auth-codes";

/**
 * Ensure the authenticated user has planner privileges (isPlanner === true) or admin privileges (isAdmin === true).
 * Must be placed after the `authenticate` middleware so `req.user` is populated.
 */
export const requirePlanner = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (!req.user?.isPlanner && !req.user?.isAdmin) {
    throw new HttpError(403, "Planner access required", AUTH_CODES.ADMIN_REQUIRED);
  }
  next();
};

// Re-export requireCompanyScope from admin middleware since it's shared
export { requireCompanyScope } from "@/modules/admin/admin.middleware";