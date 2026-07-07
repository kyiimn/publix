import { Request, Response, NextFunction } from "express";
import { prisma } from "@/lib/db";
import { mediaScopeParamSchema } from "@paper-gen/dto";
import { HttpError } from "@/lib/http-error";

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

/**
 * Validate that the media UID in route params exists AND belongs to the
 * authenticated user's company. Attaches the found MediaInfo to req.scopeMedia.
 * Used for all /admin/media/:mediaUid routes (direct CRUD + sub-resources).
 */
export const validateMediaScope = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { mediaUid } = mediaScopeParamSchema.parse(req.params);
    const companyUid = req.user?.companyUid;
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