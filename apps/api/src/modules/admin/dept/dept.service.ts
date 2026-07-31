import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateDeptRequest, UpdateDeptRequest, DeptListQuery } from "@paper-gen/dto";

const logger = createLogger("DeptService");

const DEPT_INCLUDE = { company: { select: { name: true } } } as const;

const formatDept = (dept: { company: { name: string }; [k: string]: unknown }) => {
  const { company, ...rest } = dept;
  return { ...rest, companyName: company.name };
};

export class DeptService {
  getAll = async (companyUid: string, query: DeptListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.deptInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: DEPT_INCLUDE,
        })
      : await prisma.deptInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: DEPT_INCLUDE,
        });

    const total = await prisma.deptInfo.count({ where });

    return { items: items.map(formatDept), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const dept = await prisma.deptInfo.findUnique({ where: { uid }, include: DEPT_INCLUDE });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(404, "Dept not found", "NOT_FOUND");
    }
    return formatDept(dept);
  };

  create = async (companyUid: string, dto: CreateDeptRequest) => {
    try {
      const dept = await prisma.deptInfo.create({
        data: { ...dto, companyUid },
        include: DEPT_INCLUDE,
      });
      logger.log("Dept created", { uid: dept.uid });
      return formatDept(dept);
    } catch (error) {
      throwPrismaAsHttpError(error, { deptId: "deptId", companyUid: "companyUid" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateDeptRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const dept = await prisma.deptInfo.update({
        where: { uid },
        data,
        include: DEPT_INCLUDE,
      });
      logger.log("Dept updated", { uid });
      return formatDept(dept);
    } catch (error) {
      throwPrismaAsHttpError(error, { deptId: "deptId", companyUid: "companyUid" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.deptInfo.delete({ where: { uid } });
    logger.log("Dept deleted", { uid });
  };
}