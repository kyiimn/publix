import { prisma } from "@publix/db";
import { createLogger, ErrorCode } from "@publix/core";
import { DEFAULT_LIMIT, type CreateCompanyRequest, type UpdateCompanyRequest, type CompanyListQuery } from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import type { CompanyEntity } from "./company.types";

const logger = createLogger("CompanyService");

export class CompanyService {
  /**
   * Get all companies with their roles, paginated.
   * @returns Paginated result with items and total count
   */
  getAll = async (query: CompanyListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { companyRoles: { some: { isUse } } }),
    };

    const companies = effectiveLimit
      ? await prisma.companyInfo.findMany({
          where,
          include: { companyRoles: true },
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.companyInfo.findMany({
          where,
          include: { companyRoles: true },
          orderBy: { [sortBy]: sortOrder },
        });

    const total = await prisma.companyInfo.count({ where });

    const items: CompanyEntity[] = companies.map((c) => {
      const { companyRoles, ...info } = c;
      const role = companyRoles[0] ?? {
        userLimit: 0,
        mediaLimit: 0,
        pageLimit: 0,
        retentionDays: 0,
        storageLimit: 0,
        isUse: true,
      };
      return {
        ...info,
        userLimit: role.userLimit,
        mediaLimit: role.mediaLimit,
        pageLimit: role.pageLimit,
        retentionDays: role.retentionDays,
        storageLimit: role.storageLimit,
        isUse: role.isUse,
      };
    });

    return { items, total, page, limit: effectiveLimit };
  };

  /**
   * Get a single company by UID, including its role.
   * @param uid - Company UID
   * @returns Company entity with role data
   * @throws Error if company not found
   */
  getByUid = async (uid: string): Promise<CompanyEntity> => {
    const company = await prisma.companyInfo.findUnique({
      where: { uid },
      include: { companyRoles: true },
    });
    if (!company) throw new HttpError(404, "Company not found", ErrorCode.NOT_FOUND);

    const { companyRoles, ...info } = company;
    const role = companyRoles[0] ?? {
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      retentionDays: 0,
      storageLimit: 0,
      isUse: true,
    };
    return {
      ...info,
      userLimit: role.userLimit,
      mediaLimit: role.mediaLimit,
      pageLimit: role.pageLimit,
      retentionDays: role.retentionDays,
      storageLimit: role.storageLimit,
      isUse: role.isUse,
    };
  };

  /**
   * Create a new company with its role.
   * Uses a transaction to create both CompanyInfo and CompanyRole atomically.
   * @param dto - Create company input
   * @returns Created company entity with role data
   */
  create = async (dto: CreateCompanyRequest): Promise<CompanyEntity> => {
    const result = await prisma.$transaction(async (tx) => {
      const company = await tx.companyInfo.create({
        data: { name: dto.name },
      });

      const role = await tx.companyRole.create({
        data: {
          companyUid: company.uid,
          userLimit: dto.userLimit,
          mediaLimit: dto.mediaLimit,
          pageLimit: dto.pageLimit,
          retentionDays: dto.retentionDays,
          storageLimit: dto.storageLimit,
          isUse: dto.isUse ?? true,
        },
      });

      return { company, role };
    });

    logger.log("Company created", { uid: result.company.uid });

    return {
      ...result.company,
      userLimit: result.role.userLimit,
      mediaLimit: result.role.mediaLimit,
      pageLimit: result.role.pageLimit,
      retentionDays: result.role.retentionDays,
      storageLimit: result.role.storageLimit,
      isUse: result.role.isUse,
    };
  };

  /**
   * Update a company and/or its role.
   * Uses a transaction to update both CompanyInfo and CompanyRole atomically.
   * @param uid - Company UID
   * @param dto - Update company input (partial)
   * @returns Updated company entity with role data
   * @throws Error if company not found
   */
  update = async (uid: string, dto: UpdateCompanyRequest): Promise<CompanyEntity> => {
    // Verify company exists
    const existing = await prisma.companyInfo.findUnique({ where: { uid } });
    if (!existing) throw new HttpError(404, "Company not found", ErrorCode.NOT_FOUND);

    const result = await prisma.$transaction(async (tx) => {
      // Update CompanyInfo fields if provided
      const company = await tx.companyInfo.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
        },
      });

      // Update CompanyRole fields if provided
      const role = await tx.companyRole.update({
        where: { companyUid: uid },
        data: {
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
          ...(dto.userLimit !== undefined && { userLimit: dto.userLimit }),
          ...(dto.mediaLimit !== undefined && { mediaLimit: dto.mediaLimit }),
          ...(dto.pageLimit !== undefined && { pageLimit: dto.pageLimit }),
          ...(dto.retentionDays !== undefined && { retentionDays: dto.retentionDays }),
          ...(dto.storageLimit !== undefined && { storageLimit: dto.storageLimit }),
        },
      });

      return { company, role };
    });

    logger.log("Company updated", { uid });

    return {
      ...result.company,
      userLimit: result.role.userLimit,
      mediaLimit: result.role.mediaLimit,
      pageLimit: result.role.pageLimit,
      retentionDays: result.role.retentionDays,
      storageLimit: result.role.storageLimit,
      isUse: result.role.isUse,
    };
  };

  /**
   * Delete a company and its role.
   * Cascading delete handles CompanyRole automatically via Prisma schema.
   * @param uid - Company UID
   * @throws Error if company not found
   */
  delete = async (uid: string): Promise<void> => {
    const existing = await prisma.companyInfo.findUnique({ where: { uid } });
    if (!existing) throw new HttpError(404, "Company not found", ErrorCode.NOT_FOUND);

    await prisma.companyInfo.delete({ where: { uid } });
    logger.log("Company deleted", { uid });
  };
}