import { Request, Response, NextFunction } from "express";
import { ErrorCode, HttpError } from "@publix/core";

export const requireCompanyScope = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.user?.companyUid) {
    res.status(403).json({ ok: false, message: "Company context required", code: ErrorCode.COMPANY_REQUIRED });
    return;
  }
  next();
};

export const requireDtpAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (!req.user || req.user.companyRole === "MEMBER") {
    throw new HttpError(403, "Admin access required", ErrorCode.ADMIN_REQUIRED);
  }
  next();
};
