import * as bcrypt from "bcrypt";
import { prisma } from "@publix/cts-db";
import { createLogger, ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { acquireCompanyQuotaLock, getCompanyLimits } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT, type CreateUserRequest, type UpdateUserRequest, type UserListQuery } from "@publix/cts-dto";
import type { UserEntity } from "./user.types";

const logger = createLogger("UserService");

const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

/** Extract the single UserRole from the Prisma result array (1:1 via unique userUid). */
const getSingleRole = (userRoles: { isAdmin: boolean; isPlanner: boolean; isEditor: boolean; isAd: boolean; isPrintControl: boolean; isUse: boolean; mediaUid: string | null; media?: { name: string } | null }[]): { isAdmin: boolean; isPlanner: boolean; isEditor: boolean; isAd: boolean; isPrintControl: boolean; isUse: boolean; mediaUid: string | null; mediaName: string | null } | undefined => {
  return userRoles[0] === undefined
    ? undefined
    : { isAdmin: userRoles[0].isAdmin, isPlanner: userRoles[0].isPlanner, isEditor: userRoles[0].isEditor, isAd: userRoles[0].isAd, isPrintControl: userRoles[0].isPrintControl, isUse: userRoles[0].isUse, mediaUid: userRoles[0].mediaUid, mediaName: userRoles[0].media?.name ?? null };
};

const DEFAULT_ROLE = { isAdmin: false, isPlanner: false, isEditor: false, isAd: false, isPrintControl: false, isUse: true, mediaUid: null, mediaName: null } as const;

export class UserService {
  getAll = async (companyUid: string, query: UserListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse, role } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const roleFilter = role === "admin" ? { isAdmin: true }
      : role === "planner" ? { isPlanner: true }
      : role === "editor" ? { isEditor: true }
      : undefined;

    const userRolesSome = isUse !== undefined || roleFilter
      ? { some: { ...(isUse !== undefined && { isUse }), ...roleFilter } }
      : undefined;

    const where = {
      dept: { companyUid },
      ...(userRolesSome && { userRoles: userRolesSome }),
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { loginId: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };

    const items = effectiveLimit
      ? await prisma.userInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          omit: { password: true },
          include: {
            userRoles: { include: { media: { select: { name: true } } } },
            dept: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
          },
        })
      : await prisma.userInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          omit: { password: true },
          include: {
            userRoles: { include: { media: { select: { name: true } } } },
            dept: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
          },
        });

    const total = await prisma.userInfo.count({ where });

    const formatted = items.map(({ userRoles, dept, ...userFields }) => ({
      ...userFields,
      companyUid: dept.companyUid,
      companyName: dept.company.name,
      deptName: dept.name,
      ...(getSingleRole(userRoles) ?? DEFAULT_ROLE),
    }));

    return { items: formatted as UserEntity[], total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<UserEntity> => {
    const user = await prisma.userInfo.findUnique({
      where: { uid },
      omit: { password: true },
      include: {
        dept: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
        userRoles: { include: { media: { select: { name: true } } } },
      },
    });
    if (!user || user.dept.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", "NOT_FOUND");
    }
    const { dept, userRoles, ...userFields } = user;
    return { ...userFields, companyUid: dept.companyUid, companyName: dept.company.name, deptName: dept.name, ...(getSingleRole(userRoles) ?? DEFAULT_ROLE) };
  };

  create = async (companyUid: string, dto: CreateUserRequest): Promise<UserEntity> => {
    const dept = await prisma.deptInfo.findUnique({
      where: { uid: dto.deptUid },
      include: { company: { select: { name: true } } },
    });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(422, "Dept does not belong to this company", "DEPT_SCOPE_MISMATCH");
    }

    const hashedPassword = await bcrypt.hash(dto.password, SALT_ROUNDS);

    try {
      const result = await prisma.$transaction(async (tx) => {
        await acquireCompanyQuotaLock(tx, companyUid);
        const { userLimit } = await getCompanyLimits(companyUid, tx);
        if (userLimit > 0) {
          const count = await tx.userInfo.count({ where: { dept: { companyUid } } });
          if (count >= userLimit) {
            throw new HttpError(422, "사용자 수 한도를 초과했습니다.", ErrorCode.USER_LIMIT_EXCEEDED);
          }
        }

        const user = await tx.userInfo.create({
          data: {
            deptUid: dto.deptUid,
            loginId: dto.loginId,
            password: hashedPassword,
            name: dto.name,
            email: dto.email ?? null,
          },
          omit: { password: true },
        });

        const role = await tx.userRole.create({
          data: {
            userUid: user.uid,
            isAdmin: dto.isAdmin,
            isPlanner: dto.isPlanner,
            isEditor: dto.isEditor,
            isAd: dto.isAd,
            isPrintControl: dto.isPrintControl,
            isUse: dto.isUse ?? true,
            ...(dto.mediaUid !== undefined && { mediaUid: dto.mediaUid ?? null }),
          },
          include: { media: { select: { name: true } } },
        });

        return { user, role };
      });

      logger.log("User created", { uid: result.user.uid });

      return {
        ...result.user,
        companyUid: dept.companyUid,
        companyName: dept.company.name,
        deptName: dept.name,
        isAdmin: result.role.isAdmin,
        isPlanner: result.role.isPlanner,
        isEditor: result.role.isEditor,
        isAd: result.role.isAd,
        isPrintControl: result.role.isPrintControl,
        isUse: result.role.isUse,
        mediaUid: result.role.mediaUid,
        mediaName: result.role.media?.name ?? null,
      };
    } catch (error) {
      throwPrismaAsHttpError(error, { loginId: "loginId" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateUserRequest): Promise<UserEntity> => {
    await this.getByUid(companyUid, uid);

    if (dto.deptUid !== undefined) {
      const dept = await prisma.deptInfo.findUnique({
        where: { uid: dto.deptUid },
        include: { company: { select: { name: true } } },
      });
      if (!dept || dept.companyUid !== companyUid) {
        throw new HttpError(422, "Dept does not belong to this company", "DEPT_SCOPE_MISMATCH");
      }
    }

    const hashedPassword = dto.password
      ? await bcrypt.hash(dto.password, SALT_ROUNDS)
      : undefined;

    try {
      const result = await prisma.$transaction(async (tx) => {
        const userData = {
          ...(dto.deptUid !== undefined && { deptUid: dto.deptUid }),
          ...(hashedPassword !== undefined && { password: hashedPassword }),
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.email !== undefined && { email: dto.email ?? null }),
        };

        const user = Object.keys(userData).length > 0
          ? await tx.userInfo.update({
              where: { uid },
              data: userData,
              omit: { password: true },
            })
          : await tx.userInfo.findUniqueOrThrow({
              where: { uid },
              omit: { password: true },
            });

        const roleData = {
          ...(dto.isAdmin !== undefined && { isAdmin: dto.isAdmin }),
          ...(dto.isPlanner !== undefined && { isPlanner: dto.isPlanner }),
          ...(dto.isEditor !== undefined && { isEditor: dto.isEditor }),
          ...(dto.isAd !== undefined && { isAd: dto.isAd }),
          ...(dto.isPrintControl !== undefined && { isPrintControl: dto.isPrintControl }),
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
          ...(dto.mediaUid !== undefined && { mediaUid: dto.mediaUid ?? null }),
        };

        const role = Object.keys(roleData).length > 0
          ? await tx.userRole.update({
              where: { userUid: uid },
              data: roleData,
              include: { media: { select: { name: true } } },
            })
          : await tx.userRole.findUniqueOrThrow({
              where: { userUid: uid },
              include: { media: { select: { name: true } } },
            });

        return { user, role };
      });

      logger.log("User updated", { uid });

      const dept = await prisma.deptInfo.findUnique({
        where: { uid: result.user.deptUid },
        include: { company: { select: { name: true } } },
      });

      return {
        ...result.user,
        companyUid: dept!.companyUid,
        companyName: dept!.company.name,
        deptName: dept!.name,
        isAdmin: result.role.isAdmin,
        isPlanner: result.role.isPlanner,
        isEditor: result.role.isEditor,
        isAd: result.role.isAd,
        isPrintControl: result.role.isPrintControl,
        isUse: result.role.isUse,
        mediaUid: result.role.mediaUid,
        mediaName: result.role.media?.name ?? null,
      };
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    // UserRole is deleted via onDelete: Cascade on the foreign key
    await prisma.userInfo.delete({ where: { uid } });
    logger.log("User deleted", { uid });
  };

  /**
   * Check if a loginId is already taken.
   * @param loginId - The loginId to check
   * @param excludeUid - Optional user UID to exclude from the check (for update scenarios)
   * @returns Object indicating whether the loginId is available
   */
  checkLoginId = async (loginId: string, excludeUid?: string): Promise<{ available: boolean }> => {
    const where = { loginId, ...(excludeUid && { uid: { not: excludeUid } }) };
    const existing = await prisma.userInfo.findFirst({ where, select: { uid: true } });
    return { available: existing === null };
  };
}