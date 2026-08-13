import { Request, Response, NextFunction } from "express";
import { HttpError } from "@/lib/http-error";
import { AUTH_CODES } from "@/modules/auth/auth-codes";
import { ErrorCode } from "@paper-gen/core";

/**
 * Ensure the authenticated user has a company context (companyUid in JWT).
 * Rejects with 403 if companyUid is missing.
 */
export const requireCompanyScope = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (!req.user?.companyUid) {
    _res.status(403).json({ ok: false, message: "Company context required", code: ErrorCode.COMPANY_REQUIRED });
    return;
  }
  next();
};

/**
 * Ensure the authenticated user has admin privileges (isAdmin === true).
 * Must be placed after the `authenticate` middleware so `req.user` is populated.
 * @param req - Express request with user property set by authenticate middleware
 * @param _res - Express response
 * @param next - Express next middleware
 * @throws HttpError 403 if user is not an admin
 */
export const requireAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (!req.user?.isAdmin) {
    throw new HttpError(403, "Admin access required", AUTH_CODES.ADMIN_REQUIRED);
  }
  next();
};