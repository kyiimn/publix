import { Request, Response, NextFunction } from "express";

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
    _res.status(403).json({ ok: false, message: "Company context required" });
    return;
  }
  next();
};