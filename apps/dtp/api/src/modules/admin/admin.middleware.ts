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
    throw new HttpError(403, "관리자 권한이 필요합니다.", ErrorCode.ADMIN_REQUIRED);
  }
  next();
};
