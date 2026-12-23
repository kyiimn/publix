import { Request, Response, NextFunction } from "express";
import { prisma } from "@publix/dtp-db";
import { companyScopeParamSchema } from "@publix/dtp-dto";
import { ErrorCode, HttpError } from "@publix/core";

export const validateSystemCompanyScope = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { companyUid } = companyScopeParamSchema.parse(req.params);
    const company = await prisma.company.findUnique({ where: { uid: companyUid } });
    if (!company) {
      throw new HttpError(404, "업체를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    req.scopeCompany = company;
    next();
  } catch (error) {
    next(error);
  }
};
