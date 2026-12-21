import { prisma, type RoleAssignment } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertDeptOwnership,
  assertEditionOwnership,
  assertTitleOwnership,
  assertUserOwnership,
} from "@/lib/scope-assertions";
import {
  DEFAULT_LIMIT,
  type CreateRoleAssignmentRequest,
  type RoleAssignmentListQuery,
  type RoleAssignmentResponse,
  type UpdateRoleAssignmentRequest,
} from "@publix/dtp-dto";

const logger = createLogger("RoleAssignmentService");

/**
 * Maps a `RoleAssignment` row to its API response shape.
 *
 * @param row - Prisma `RoleAssignment` row.
 * @returns `RoleAssignmentResponse` with ISO timestamps.
 * @throws This function does not throw.
 */
export const formatRoleAssignment = (row: RoleAssignment): RoleAssignmentResponse => ({
  uid: row.uid,
  companyUid: row.companyUid,
  userUid: row.userUid,
  deptUid: row.deptUid,
  titleUid: row.titleUid,
  editionUid: row.editionUid,
  role: row.role,
  effect: row.effect,
  createdAt: row.createdAt.toISOString(),
});

export class RoleAssignmentService {
  getAll = async (
    companyUid: string,
    query: RoleAssignmentListQuery,
  ): Promise<{ items: RoleAssignmentResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, userUid, deptUid, titleUid, editionUid, role, effect } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(userUid !== undefined && { userUid }),
      ...(deptUid !== undefined && { deptUid }),
      ...(titleUid !== undefined && { titleUid }),
      ...(editionUid !== undefined && { editionUid }),
      ...(role !== undefined && { role }),
      ...(effect !== undefined && { effect }),
    };
    const rows = effectiveLimit
      ? await prisma.roleAssignment.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.roleAssignment.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.roleAssignment.count({ where });
    return { items: rows.map(formatRoleAssignment), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<RoleAssignmentResponse> => {
    const row = await prisma.roleAssignment.findUnique({ where: { uid } });
    if (!row || row.companyUid !== companyUid) {
      throw new HttpError(404, "RoleAssignment not found", ErrorCode.NOT_FOUND);
    }
    return formatRoleAssignment(row);
  };

  create = async (
    companyUid: string,
    dto: CreateRoleAssignmentRequest,
  ): Promise<RoleAssignmentResponse> => {
    if (dto.userUid !== undefined && dto.userUid !== null) {
      await assertUserOwnership(companyUid, dto.userUid);
    }
    if (dto.deptUid !== undefined && dto.deptUid !== null) {
      await assertDeptOwnership(companyUid, dto.deptUid);
    }
    if (dto.titleUid !== undefined && dto.titleUid !== null) {
      await assertTitleOwnership(companyUid, dto.titleUid);
    }
    if (dto.editionUid !== undefined && dto.editionUid !== null) {
      await assertEditionOwnership(companyUid, dto.editionUid);
    }

    try {
      const row = await prisma.roleAssignment.create({
        data: {
          companyUid,
          userUid: dto.userUid ?? null,
          deptUid: dto.deptUid ?? null,
          titleUid: dto.titleUid ?? null,
          editionUid: dto.editionUid ?? null,
          role: dto.role,
          effect: dto.effect,
        },
      });
      logger.log("RoleAssignment created", { uid: row.uid });
      return formatRoleAssignment(row);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateRoleAssignmentRequest,
  ): Promise<RoleAssignmentResponse> => {
    const existing = await this.getByUid(companyUid, uid);
    const nextUserUid = dto.userUid !== undefined ? dto.userUid : existing.userUid;
    const nextDeptUid = dto.deptUid !== undefined ? dto.deptUid : existing.deptUid;
    const subjectCount = (nextUserUid !== null ? 1 : 0) + (nextDeptUid !== null ? 1 : 0);
    if (subjectCount !== 1) {
      throw new HttpError(
        422,
        "userUid와 deptUid 중 정확히 하나를 지정해야 합니다",
        ErrorCode.VALIDATION_ERROR,
      );
    }
    const nextTitleUid = dto.titleUid !== undefined ? dto.titleUid : existing.titleUid;
    const nextEditionUid = dto.editionUid !== undefined ? dto.editionUid : existing.editionUid;
    const scopeCount = (nextTitleUid !== null ? 1 : 0) + (nextEditionUid !== null ? 1 : 0);
    if (scopeCount > 1) {
      throw new HttpError(
        422,
        "titleUid와 editionUid는 동시에 지정할 수 없습니다",
        ErrorCode.VALIDATION_ERROR,
      );
    }
    if (dto.userUid !== undefined && dto.userUid !== null) {
      await assertUserOwnership(companyUid, dto.userUid);
    }
    if (dto.deptUid !== undefined && dto.deptUid !== null) {
      await assertDeptOwnership(companyUid, dto.deptUid);
    }
    if (dto.titleUid !== undefined && dto.titleUid !== null) {
      await assertTitleOwnership(companyUid, dto.titleUid);
    }
    if (dto.editionUid !== undefined && dto.editionUid !== null) {
      await assertEditionOwnership(companyUid, dto.editionUid);
    }

    try {
      const row = await prisma.roleAssignment.update({
        where: { uid },
        data: {
          ...(dto.userUid !== undefined && { userUid: dto.userUid }),
          ...(dto.deptUid !== undefined && { deptUid: dto.deptUid }),
          ...(dto.titleUid !== undefined && { titleUid: dto.titleUid }),
          ...(dto.editionUid !== undefined && { editionUid: dto.editionUid }),
          ...(dto.role !== undefined && { role: dto.role }),
          ...(dto.effect !== undefined && { effect: dto.effect }),
        },
      });
      logger.log("RoleAssignment updated", { uid });
      return formatRoleAssignment(row);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.roleAssignment.delete({ where: { uid } });
    logger.log("RoleAssignment deleted", { uid });
  };
}
