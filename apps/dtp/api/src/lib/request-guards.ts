import type { Request } from "express";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import type { Company } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";

export const requireUser = (req: Request): AuthUserEntity => {
  if (!req.user) {
    throw new HttpError(401, "Authentication required", ErrorCode.AUTH_REQUIRED);
  }
  return req.user;
};

export const requireScopeCompany = (req: Request): Company => {
  if (!req.scopeCompany) {
    throw new HttpError(500, "Company scope not resolved", ErrorCode.COMPANY_REQUIRED);
  }
  return req.scopeCompany;
};

export const isAdmin = (user: AuthUserEntity): boolean =>
  user.companyRole === "ADMIN" || user.companyRole === "OPERATOR";
