import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import type { CreateCompanyInput, UpdateCompanyInput, CompanyEntity } from "./company.types";

const logger = createLogger("CompanyService");

export class CompanyService {
  /**
   * Get all companies with their roles.
   * @returns Array of company entities with role data
   */
  getAll = async (): Promise<CompanyEntity[]> => {
    const companies = await prisma.companyInfo.findMany({
      include: { companyRoles: true },
      orderBy: { createdAt: "desc" },
    });

    return companies.map((c) => {
      const { companyRoles, ...info } = c;
      const role = companyRoles[0] ?? {
        userLimit: 0,
        mediaLimit: 0,
        pageLimit: 0,
        isUse: true,
      };
      return {
        ...info,
        role: {
          userLimit: role.userLimit,
          mediaLimit: role.mediaLimit,
          pageLimit: role.pageLimit,
          isUse: role.isUse,
        },
      };
    });
  };

  /**
   * Get a single company by UID, including its role.
   * @param uid - Company UID
   * @returns Company entity with role data
   * @throws Error if company not found
   */
  getById = async (uid: string): Promise<CompanyEntity> => {
    const company = await prisma.companyInfo.findUnique({
      where: { uid },
      include: { companyRoles: true },
    });
    if (!company) throw new Error("Company not found");

    const { companyRoles, ...info } = company;
    const role = companyRoles[0] ?? {
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      isUse: true,
    };
    return {
      ...info,
      role: {
        userLimit: role.userLimit,
        mediaLimit: role.mediaLimit,
        pageLimit: role.pageLimit,
        isUse: role.isUse,
      },
    };
  };

  /**
   * Create a new company with its role.
   * Uses a transaction to create both CompanyInfo and CompanyRole atomically.
   * @param dto - Create company input
   * @returns Created company entity with role data
   */
  create = async (dto: CreateCompanyInput): Promise<CompanyEntity> => {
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
          isUse: dto.isUse,
        },
      });

      return { company, role };
    });

    logger.log("Company created", { uid: result.company.uid });

    return {
      ...result.company,
      role: {
        userLimit: result.role.userLimit,
        mediaLimit: result.role.mediaLimit,
        pageLimit: result.role.pageLimit,
        isUse: result.role.isUse,
      },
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
  update = async (uid: string, dto: UpdateCompanyInput): Promise<CompanyEntity> => {
    // Verify company exists
    const existing = await prisma.companyInfo.findUnique({ where: { uid } });
    if (!existing) throw new Error("Company not found");

    const result = await prisma.$transaction(async (tx) => {
      // Update CompanyInfo fields if provided
      const companyData: Record<string, unknown> = {};
      if (dto.name !== undefined) companyData.name = dto.name;

      const company = Object.keys(companyData).length > 0
        ? await tx.companyInfo.update({ where: { uid }, data: companyData })
        : await tx.companyInfo.findUniqueOrThrow({ where: { uid } });

      // Update CompanyRole fields if provided
      const roleData: Record<string, unknown> = {};
      if (dto.isUse !== undefined) roleData.isUse = dto.isUse;
      if (dto.userLimit !== undefined) roleData.userLimit = dto.userLimit;
      if (dto.mediaLimit !== undefined) roleData.mediaLimit = dto.mediaLimit;
      if (dto.pageLimit !== undefined) roleData.pageLimit = dto.pageLimit;

      const role = Object.keys(roleData).length > 0
        ? await tx.companyRole.update({ where: { companyUid: uid }, data: roleData })
        : await tx.companyRole.findUniqueOrThrow({ where: { companyUid: uid } });

      return { company, role };
    });

    logger.log("Company updated", { uid });

    return {
      ...result.company,
      role: {
        userLimit: result.role.userLimit,
        mediaLimit: result.role.mediaLimit,
        pageLimit: result.role.pageLimit,
        isUse: result.role.isUse,
      },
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
    if (!existing) throw new Error("Company not found");

    await prisma.companyInfo.delete({ where: { uid } });
    logger.log("Company deleted", { uid });
  };
}