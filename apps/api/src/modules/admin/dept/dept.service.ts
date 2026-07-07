import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateDeptRequest, UpdateDeptRequest, DeptListQuery } from "@paper-gen/dto";

const logger = createLogger("DeptService");

export class DeptService {
  getAll = async (companyUid: string, query: DeptListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const skip = (page - 1) * limit;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const [items, total] = await Promise.all([
      prisma.deptInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.deptInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const dept = await prisma.deptInfo.findUnique({ where: { uid } });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(404, "Dept not found", "NOT_FOUND");
    }
    return dept;
  };

  create = async (companyUid: string, dto: CreateDeptRequest) => {
    try {
      const dept = await prisma.deptInfo.create({
        data: { ...dto, companyUid },
      });
      logger.log("Dept created", { uid: dept.uid });
      return dept;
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
      });
      logger.log("Dept updated", { uid });
      return dept;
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