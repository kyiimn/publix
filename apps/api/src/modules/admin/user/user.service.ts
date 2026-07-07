import * as bcrypt from "bcrypt";
import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateUserRequest, UpdateUserRequest, UserListQuery } from "@paper-gen/dto";
import type { UserEntity } from "./user.types";

const logger = createLogger("UserService");

const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

/** Extract the single UserRole from the Prisma result array (1:1 via unique userUid). */
const getSingleRole = (userRoles: { isAdmin: boolean; isPlanner: boolean; isEditor: boolean; isUse: boolean }[]): { isAdmin: boolean; isPlanner: boolean; isEditor: boolean; isUse: boolean } | undefined => {
  return userRoles[0] === undefined
    ? undefined
    : { isAdmin: userRoles[0].isAdmin, isPlanner: userRoles[0].isPlanner, isEditor: userRoles[0].isEditor, isUse: userRoles[0].isUse };
};

export class UserService {
  getAll = async (companyUid: string, query: UserListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      dept: { companyUid },
      ...(isUse !== undefined && { userRoles: { some: { isUse } } }),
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
          include: { userRoles: true },
        })
      : await prisma.userInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          omit: { password: true },
          include: { userRoles: true },
        });

    const total = await prisma.userInfo.count({ where });

    const formatted = items.map(({ userRoles, ...userFields }) => ({
      ...userFields,
      role: getSingleRole(userRoles) ?? { isAdmin: false, isPlanner: false, isEditor: false, isUse: true },
    }));

    return { items: formatted as UserEntity[], total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<UserEntity> => {
    const user = await prisma.userInfo.findUnique({
      where: { uid },
      omit: { password: true },
      include: {
        dept: { select: { companyUid: true } },
        userRoles: true,
      },
    });
    if (!user || user.dept.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", "NOT_FOUND");
    }
    const { dept, userRoles, ...userFields } = user;
    return { ...userFields, role: getSingleRole(userRoles) ?? { isAdmin: false, isPlanner: false, isEditor: false, isUse: true } };
  };

  create = async (companyUid: string, dto: CreateUserRequest): Promise<UserEntity> => {
    const dept = await prisma.deptInfo.findUnique({ where: { uid: dto.deptUid } });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(422, "Dept does not belong to this company", "DEPT_SCOPE_MISMATCH");
    }

    const hashedPassword = await bcrypt.hash(dto.password, SALT_ROUNDS);

    try {
      const result = await prisma.$transaction(async (tx) => {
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
            isAdmin: dto.role.isAdmin,
            isPlanner: dto.role.isPlanner,
            isEditor: dto.role.isEditor,
            isUse: dto.role.isUse,
          },
        });

        return { user, role };
      });

      logger.log("User created", { uid: result.user.uid });

      return {
        ...result.user,
        role: {
          isAdmin: result.role.isAdmin,
          isPlanner: result.role.isPlanner,
          isEditor: result.role.isEditor,
          isUse: result.role.isUse,
        },
      };
    } catch (error) {
      throwPrismaAsHttpError(error, { loginId: "loginId" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateUserRequest): Promise<UserEntity> => {
    await this.getByUid(companyUid, uid);

    if (dto.deptUid !== undefined) {
      const dept = await prisma.deptInfo.findUnique({ where: { uid: dto.deptUid } });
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
          ...(dto.role?.isAdmin !== undefined && { isAdmin: dto.role.isAdmin }),
          ...(dto.role?.isPlanner !== undefined && { isPlanner: dto.role.isPlanner }),
          ...(dto.role?.isEditor !== undefined && { isEditor: dto.role.isEditor }),
          ...(dto.role?.isUse !== undefined && { isUse: dto.role.isUse }),
        };

        const role = Object.keys(roleData).length > 0
          ? await tx.userRole.update({
              where: { userUid: uid },
              data: roleData,
            })
          : await tx.userRole.findUniqueOrThrow({
              where: { userUid: uid },
            });

        return { user, role };
      });

      logger.log("User updated", { uid });

      return {
        ...result.user,
        role: {
          isAdmin: result.role.isAdmin,
          isPlanner: result.role.isPlanner,
          isEditor: result.role.isEditor,
          isUse: result.role.isUse,
        },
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