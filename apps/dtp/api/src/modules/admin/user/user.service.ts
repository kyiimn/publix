import * as bcrypt from "bcrypt";
import { prisma, type User } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError, readIntEnv } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertDeptOwnership, getCompanyLimits, withCompanyQuotaLock } from "@/lib/scope-assertions";
import {
  DEFAULT_LIMIT,
  type CreateUserRequest,
  type UpdateUserRequest,
  type UserListQuery,
  type UserResponse,
} from "@publix/dtp-dto";

const logger = createLogger("UserService");
const SALT_ROUNDS = readIntEnv("PASSWORD_HASH_SALT", 10);

type UserWithRelations = User & {
  company: { name: string };
  dept: { name: string } | null;
};

const formatUser = (user: UserWithRelations): UserResponse => ({
  uid: user.uid,
  companyUid: user.companyUid,
  companyName: user.company.name,
  deptUid: user.deptUid,
  deptName: user.dept?.name ?? null,
  loginId: user.loginId,
  name: user.name,
  email: user.email,
  companyRole: user.companyRole,
  isUse: user.isUse,
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
});

export class UserService {
  getAll = async (
    companyUid: string,
    query: UserListQuery,
  ): Promise<{ items: UserResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search, isUse, companyRole } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(isUse !== undefined && { isUse }),
      ...(companyRole !== undefined && { companyRole }),
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { loginId: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };
    const include = {
      company: { select: { name: true } },
      dept: { select: { name: true } },
    } as const;
    const items = effectiveLimit
      ? await prisma.user.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
          include,
        })
      : await prisma.user.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include,
        });
    const total = await prisma.user.count({ where });
    return { items: items.map(formatUser), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<UserResponse> => {
    const user = await prisma.user.findUnique({
      where: { uid },
      include: { company: { select: { name: true } }, dept: { select: { name: true } } },
    });
    if (!user || user.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", ErrorCode.NOT_FOUND);
    }
    return formatUser(user);
  };

  create = async (
    companyUid: string,
    dto: CreateUserRequest,
    actorRole?: string,
  ): Promise<UserResponse> => {
    if (dto.companyRole === "ADMIN" && actorRole !== undefined && actorRole !== "ADMIN") {
      throw new HttpError(403, "Only ADMIN can create an ADMIN account", ErrorCode.ADMIN_REQUIRED);
    }
    if (dto.deptUid !== undefined) {
      await assertDeptOwnership(companyUid, dto.deptUid);
    }
    const hashedPassword = await bcrypt.hash(dto.password, SALT_ROUNDS);
    try {
      const created = await withCompanyQuotaLock(companyUid, async (tx) => {
        const limits = await getCompanyLimits(companyUid, tx);
        const count = await tx.user.count({ where: { companyUid } });
        if (limits.maxUsers > 0 && count >= limits.maxUsers) {
          throw new HttpError(422, "User limit exceeded", ErrorCode.USER_LIMIT_EXCEEDED);
        }
        return tx.user.create({
          data: {
            companyUid,
            deptUid: dto.deptUid ?? null,
            loginId: dto.loginId,
            password: hashedPassword,
            name: dto.name,
            email: dto.email ?? null,
            companyRole: dto.companyRole,
          },
          include: { company: { select: { name: true } }, dept: { select: { name: true } } },
        });
      });
      logger.log("User created", { uid: created.uid });
      return formatUser(created);
    } catch (error) {
      return throwPrismaAsHttpError(error, { loginId: "loginId", companyUid: "companyUid" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateUserRequest,
    actorUid?: string,
    actorRole?: string,
  ): Promise<UserResponse> => {
    const existing = await this.getByUid(companyUid, uid);
    if (
      actorRole !== undefined &&
      actorRole !== "ADMIN" &&
      (existing.companyRole === "ADMIN" || dto.companyRole === "ADMIN")
    ) {
      throw new HttpError(403, "Only ADMIN can modify or grant ADMIN role", ErrorCode.ADMIN_REQUIRED);
    }
    if (typeof dto.deptUid === "string") {
      await assertDeptOwnership(companyUid, dto.deptUid);
    }
    if (dto.isUse === false && actorUid === uid) {
      throw new HttpError(422, "Cannot deactivate yourself", ErrorCode.VALIDATION_ERROR);
    }
    const hashedPassword = dto.password !== undefined
      ? await bcrypt.hash(dto.password, SALT_ROUNDS)
      : undefined;
    try {
      const updated = await prisma.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { uid },
          data: {
            ...(dto.deptUid !== undefined && { deptUid: dto.deptUid }),
            ...(hashedPassword !== undefined && { password: hashedPassword }),
            ...(dto.name !== undefined && { name: dto.name }),
            ...(dto.email !== undefined && { email: dto.email }),
            ...(dto.companyRole !== undefined && { companyRole: dto.companyRole }),
            ...(dto.isUse !== undefined && { isUse: dto.isUse }),
          },
          include: { company: { select: { name: true } }, dept: { select: { name: true } } },
        });
        if (hashedPassword !== undefined || dto.isUse === false) {
          await tx.userToken.deleteMany({ where: { userUid: uid } });
          const lockWhere = { companyUid, lockUserUid: uid, isLock: true };
          await tx.document.updateMany({
            where: lockWhere,
            data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
          });
          await tx.documentTemplate.updateMany({
            where: lockWhere,
            data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
          });
        }
        return user;
      });
      logger.log("User updated", { uid });
      return formatUser(updated);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string, actorRole?: string): Promise<void> => {
    const existing = await this.getByUid(companyUid, uid);
    if (actorRole !== undefined && actorRole !== "ADMIN" && existing.companyRole === "ADMIN") {
      throw new HttpError(403, "Only ADMIN can delete an ADMIN account", ErrorCode.ADMIN_REQUIRED);
    }
    await prisma.user.delete({ where: { uid } });
    logger.log("User deleted", { uid });
  };
}
