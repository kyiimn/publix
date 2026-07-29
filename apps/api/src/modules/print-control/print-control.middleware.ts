import { Request, Response, NextFunction } from "express";
import { HttpError } from "@/lib/http-error";
import { AUTH_CODES } from "@/modules/auth/auth-codes";

/**
 * Ensure the authenticated user has print-control privileges (isPrintControl === true) or admin privileges (isAdmin === true).
 * Must be placed after the `authenticate` middleware so `req.user` is populated.
 */
export const requirePrintControl = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (!req.user?.isPrintControl && !req.user?.isAdmin) {
    throw new HttpError(403, "Print control access required", AUTH_CODES.ADMIN_REQUIRED);
  }
  next();
};

// Re-export requireCompanyScope from admin middleware since it's shared
export { requireCompanyScope } from "@/modules/admin/admin.middleware";