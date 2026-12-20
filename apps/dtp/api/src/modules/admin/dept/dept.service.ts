import { prisma, type Dept } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  DEFAULT_LIMIT,
  type CreateDeptRequest,
  type DeptListQuery,
  type DeptResponse,
  type UpdateDeptRequest,
} from "@publix/dtp-dto";

const logger = createLogger("DeptService");

type DeptWithCompany = Dept & { company: { name: string } };

const formatDept = (dept: DeptWithCompany): DeptResponse => ({
  uid: dept.uid,
  companyUid: dept.companyUid,
  companyName: dept.company.name,
  name: dept.name,
  sort: dept.sort,
  createdAt: dept.createdAt.toISOString(),
  updatedAt: dept.updatedAt.toISOString(),
});

export class DeptService {
  getAll = async (
    companyUid: string,
    query: DeptListQuery,
  ): Promise<{ items: DeptResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const items = effectiveLimit
      ? await prisma.dept.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
          include: { company: { select: { name: true } } },
        })
      : await prisma.dept.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: { company: { select: { name: true } } },
        });
    const total = await prisma.dept.count({ where });
    return { items: items.map(formatDept), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<DeptResponse> => {
    const dept = await prisma.dept.findUnique({
      where: { uid },
      include: { company: { select: { name: true } } },
    });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(404, "Dept not found", ErrorCode.NOT_FOUND);
    }
    return formatDept(dept);
  };

  create = async (companyUid: string, dto: CreateDeptRequest): Promise<DeptResponse> => {
    try {
      const dept = await prisma.dept.create({
        data: { companyUid, name: dto.name, sort: dto.sort },
        include: { company: { select: { name: true } } },
      });
      logger.log("Dept created", { uid: dept.uid });
      return formatDept(dept);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateDeptRequest,
  ): Promise<DeptResponse> => {
    await this.getByUid(companyUid, uid);
    try {
      const dept = await prisma.dept.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.sort !== undefined && { sort: dto.sort }),
        },
        include: { company: { select: { name: true } } },
      });
      logger.log("Dept updated", { uid });
      return formatDept(dept);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.$transaction(async (tx) => {
      const [userCount, assignmentCount] = await Promise.all([
        tx.user.count({ where: { deptUid: uid } }),
        tx.roleAssignment.count({ where: { deptUid: uid } }),
      ]);
      if (userCount > 0 || assignmentCount > 0) {
        throw new HttpError(409, "Dept is still referenced", ErrorCode.ENTITY_IN_USE);
      }
      await tx.dept.delete({ where: { uid } });
    });
    logger.log("Dept deleted", { uid });
  };
}
