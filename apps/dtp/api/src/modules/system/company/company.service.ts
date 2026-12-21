import { rm } from "node:fs/promises";
import { prisma, type Company, type CompanyLimit } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { FILE_TYPES } from "@publix/dtp-storage";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { storage } from "@/lib/storage";
import { formatCompany as formatBaseCompany, formatCompanyLimit } from "@/modules/admin/company/company.service";
import {
  DEFAULT_LIMIT,
  type CompanyLimitResponse,
  type CompanyListQuery,
  type CompanyResponse,
  type CreateCompanyRequest,
  type UpdateCompanyRequest,
} from "@publix/dtp-dto";

const logger = createLogger("SystemCompanyService");

export type SystemCompanyResponse = CompanyResponse & { limit: CompanyLimitResponse | null };

const formatCompany = (company: Company, limit: CompanyLimit | null): SystemCompanyResponse => ({
  ...formatBaseCompany(company),
  limit: limit === null ? null : formatCompanyLimit(limit),
});

export class SystemCompanyService {
  getAll = async (
    query: CompanyListQuery,
  ): Promise<{ items: SystemCompanyResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const companies = effectiveLimit
      ? await prisma.company.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
          include: { limit: true },
        })
      : await prisma.company.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: { limit: true },
        });
    const total = await prisma.company.count({ where });
    return {
      items: companies.map((company) => formatCompany(company, company.limit)),
      total,
      page,
      limit: effectiveLimit,
    };
  };

  getByUid = async (uid: string): Promise<SystemCompanyResponse> => {
    const company = await prisma.company.findUnique({ where: { uid }, include: { limit: true } });
    if (!company) {
      throw new HttpError(404, "Company not found", ErrorCode.NOT_FOUND);
    }
    return formatCompany(company, company.limit);
  };

  create = async (dto: CreateCompanyRequest): Promise<SystemCompanyResponse> => {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const company = await tx.company.create({ data: { name: dto.name } });
        const limit = await tx.companyLimit.create({
          data: {
            companyUid: company.uid,
            ...(dto.maxTitles !== undefined && { maxTitles: dto.maxTitles }),
            ...(dto.maxUsers !== undefined && { maxUsers: dto.maxUsers }),
            ...(dto.storageBytes !== undefined && { storageBytes: dto.storageBytes }),
            ...(dto.maxConcurrentOutputs !== undefined && {
              maxConcurrentOutputs: dto.maxConcurrentOutputs,
            }),
            ...(dto.mcpLimit !== undefined && { mcpLimit: dto.mcpLimit }),
          },
        });
        return { company, limit };
      });
      logger.log("Company created", { uid: result.company.uid });
      return formatCompany(result.company, result.limit);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (uid: string, dto: UpdateCompanyRequest): Promise<SystemCompanyResponse> => {
    await this.getByUid(uid);
    try {
      const company = await prisma.company.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
        },
        include: { limit: true },
      });
      logger.log("Company updated", { uid });
      return formatCompany(company, company.limit);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (uid: string): Promise<void> => {
    await this.getByUid(uid);
    await prisma.$transaction(async (tx) => {
      // dtp_edition_composition_template_item → dtp_document_template is ON DELETE RESTRICT
      // (TEMPLATE_IN_USE last defense), so composition items must be removed before
      // the company cascade can delete the referenced document templates.
      await tx.editionCompositionTemplate.deleteMany({ where: { companyUid: uid } });
      await tx.company.delete({ where: { uid } });
    });
    // Best-effort cleanup of per-company storage directories after DB cascade succeeds.
    await Promise.all(
      Object.values(FILE_TYPES).map(async (def) => {
        try {
          const dirPath = storage.getPath(`${def.pathPrefix}/${uid}`);
          await rm(dirPath, { recursive: true, force: true });
        } catch (error) {
          logger.warn("Failed to clean up company storage directory", {
            uid,
            prefix: def.pathPrefix,
            error,
          });
        }
      }),
    );
    logger.log("Company deleted", { uid });
  };
}
