import type { Request } from "express";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import type { Company } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";

export const requireUser = (req: Request): AuthUserEntity => {
  if (!req.user) {
    throw new HttpError(401, "인증이 필요합니다.", ErrorCode.AUTH_REQUIRED);
  }
  return req.user;
};

export const requireScopeCompany = (req: Request): Company => {
  if (!req.scopeCompany) {
    throw new HttpError(500, "회사 범위를 확인할 수 없습니다.", ErrorCode.COMPANY_REQUIRED);
  }
  return req.scopeCompany;
};

export const isAdmin = (user: AuthUserEntity): boolean =>
  user.companyRole === "ADMIN" || user.companyRole === "OPERATOR";
