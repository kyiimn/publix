import type { Request } from "express";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import type { CompanyInfo } from "@/generated/client";
import { HttpError } from "./http-error";
import { AUTH_CODES } from "@/modules/auth/auth-codes";

type MediaInfoWithCompany = import("@/generated/client").MediaInfo & {
  company: { name: string };
};

/**
 * Extract authenticated user from request, throwing 401 if missing.
 * @param req - Express request with optional user property
 * @returns The authenticated user entity
 * @throws HttpError 401 if user is not set (middleware ordering issue)
 */
export const requireUser = (req: Request): AuthUserEntity => {
  if (!req.user) {
    throw new HttpError(401, "Authentication required", AUTH_CODES.AUTH_REQUIRED);
  }
  return req.user;
};

/**
 * Extract company scope from request, throwing 500 if missing.
 * @param req - Express request with optional scopeCompany property
 * @returns The company scope entity
 * @throws HttpError 500 if scopeCompany is not set (middleware ordering issue)
 */
export const requireScopeCompany = (req: Request): CompanyInfo => {
  if (!req.scopeCompany) {
    throw new HttpError(500, "Company scope not resolved", "SCOPE_COMPANY_MISSING");
  }
  return req.scopeCompany;
};

/**
 * Extract media scope from request, throwing 500 if missing.
 * @param req - Express request with optional scopeMedia property
 * @returns The media scope entity with company relation
 * @throws HttpError 500 if scopeMedia is not set (middleware ordering issue)
 */
export const requireScopeMedia = (req: Request): MediaInfoWithCompany => {
  if (!req.scopeMedia) {
    throw new HttpError(500, "Media scope not resolved", "SCOPE_MEDIA_MISSING");
  }
  return req.scopeMedia;
};