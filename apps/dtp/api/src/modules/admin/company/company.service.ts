import { prisma, type Company, type CompanyLimit } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type {
  CompanyLimitResponse,
  CompanyResponse,
  UpdateCompanyLimitRequest,
  UpdateCompanyRequest,
} from "@publix/dtp-dto";

const logger = createLogger("CompanyService");

export const formatCompany = (company: Company): CompanyResponse => ({
  uid: company.uid,
  name: company.name,
  createdAt: company.createdAt.toISOString(),
  updatedAt: company.updatedAt.toISOString(),
});

export const formatCompanyLimit = (limit: CompanyLimit): CompanyLimitResponse => ({
  uid: limit.uid,
  companyUid: limit.companyUid,
  maxTitles: limit.maxTitles,
  maxUsers: limit.maxUsers,
  storageBytes: limit.storageBytes,
  maxConcurrentOutputs: limit.maxConcurrentOutputs,
  mcpLimit: limit.mcpLimit,
  createdAt: limit.createdAt.toISOString(),
  updatedAt: limit.updatedAt.toISOString(),
});

export class AdminCompanyService {
  get = async (companyUid: string): Promise<CompanyResponse> => {
    const company = await prisma.company.findUnique({ where: { uid: companyUid } });
    if (!company) {
      throw new HttpError(404, "Company not found", ErrorCode.NOT_FOUND);
    }
    return formatCompany(company);
  };

  update = async (companyUid: string, dto: UpdateCompanyRequest): Promise<CompanyResponse> => {
    await this.get(companyUid);
    try {
      const company = await prisma.company.update({
        where: { uid: companyUid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
        },
      });
      logger.log("Company updated", { companyUid });
      return formatCompany(company);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  getLimits = async (companyUid: string): Promise<CompanyLimitResponse> => {
    await this.get(companyUid);
    const existing = await prisma.companyLimit.findUnique({ where: { companyUid } });
    if (existing) return formatCompanyLimit(existing);
    const created = await prisma.companyLimit.create({ data: { companyUid } });
    return formatCompanyLimit(created);
  };

  updateLimits = async (
    companyUid: string,
    dto: UpdateCompanyLimitRequest,
  ): Promise<CompanyLimitResponse> => {
    await this.get(companyUid);
    const data = {
      ...(dto.maxTitles !== undefined && { maxTitles: dto.maxTitles }),
      ...(dto.maxUsers !== undefined && { maxUsers: dto.maxUsers }),
      ...(dto.storageBytes !== undefined && { storageBytes: dto.storageBytes }),
      ...(dto.maxConcurrentOutputs !== undefined && {
        maxConcurrentOutputs: dto.maxConcurrentOutputs,
      }),
      ...(dto.mcpLimit !== undefined && { mcpLimit: dto.mcpLimit }),
    };
    try {
      const limit = await prisma.companyLimit.upsert({
        where: { companyUid },
        create: { companyUid, ...data },
        update: data,
      });
      logger.log("Company limits updated", { companyUid });
      return formatCompanyLimit(limit);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}
