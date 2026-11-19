import { Request, Response, NextFunction } from "express";
import { prisma } from "@publix/cts-db";
import { companyScopeParamSchema, mediaScopeParamSchema } from "@publix/cts-dto";
import { HttpError } from "@/lib/http-error";

/**
 * Validate that the companyUid in route params exists in the database.
 * Attaches the found CompanyInfo to req.scopeCompany.
 *
 * @param req - Express request with companyUid param
 * @param _res - Express response (unused)
 * @param next - Express next middleware
 * @throws HttpError 404 if company not found
 */
export const validateSystemCompanyScope = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { companyUid } = companyScopeParamSchema.parse(req.params);
    const company = await prisma.companyInfo.findUnique({ where: { uid: companyUid } });
    if (!company) {
      throw new HttpError(404, "Company not found", "NOT_FOUND");
    }
    req.scopeCompany = company;
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Validate that the mediaUid in route params exists AND belongs to the
 * scoped company (req.scopeCompany). Attaches the found MediaInfo to req.scopeMedia.
 *
 * @param req - Express request with companyUid and mediaUid params
 * @param _res - Express response (unused)
 * @param next - Express next middleware
 * @throws HttpError 404 if media not found or doesn't belong to company
 */
export const validateSystemMediaScope = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { mediaUid } = mediaScopeParamSchema.parse(req.params);
    const companyUid = req.scopeCompany?.uid;
    if (!companyUid) {
      throw new HttpError(403, "Company context required", "COMPANY_REQUIRED");
    }
    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      include: { company: { select: { name: true } } },
    });
    if (!media || media.companyUid !== companyUid) {
      throw new HttpError(404, "Media not found", "NOT_FOUND");
    }
    req.scopeMedia = media;
    next();
  } catch (error) {
    next(error);
  }
};