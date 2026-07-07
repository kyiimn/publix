import * as bcrypt from "bcrypt";
import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateUserRequest, UpdateUserRequest, UserListQuery } from "@paper-gen/dto";
import type { UserEntity } from "./user.types";

const logger = createLogger("UserService");

const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

export class UserService {
  getAll = async (companyUid: string, query: UserListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const skip = (page - 1) * limit;

    const where = {
      dept: { companyUid },
      ...(isUse !== undefined && { isUse }),
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { loginId: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.userInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
        omit: { password: true },
      }),
      prisma.userInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (companyUid: string, uid: string): Promise<UserEntity> => {
    const user = await prisma.userInfo.findUnique({
      where: { uid },
      omit: { password: true },
      include: { dept: { select: { companyUid: true } } },
    });
    if (!user || user.dept.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", "NOT_FOUND");
    }
    const { dept, ...userFields } = user;
    return userFields;
  };

  create = async (companyUid: string, dto: CreateUserRequest): Promise<UserEntity> => {
    const dept = await prisma.deptInfo.findUnique({ where: { uid: dto.deptUid } });
    if (!dept || dept.companyUid !== companyUid) {
      throw new HttpError(422, "Dept does not belong to this company", "DEPT_SCOPE_MISMATCH");
    }

    const hashedPassword = await bcrypt.hash(dto.password, SALT_ROUNDS);

    try {
      const user = await prisma.userInfo.create({
        data: {
          deptUid: dto.deptUid,
          loginId: dto.loginId,
          password: hashedPassword,
          name: dto.name,
          email: dto.email ?? null,
          isUse: dto.isUse,
        },
        omit: { password: true },
      });
      logger.log("User created", { uid: user.uid });
      return user;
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

    const data = {
      ...(dto.deptUid !== undefined && { deptUid: dto.deptUid }),
      ...(hashedPassword !== undefined && { password: hashedPassword }),
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.email !== undefined && { email: dto.email ?? null }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };

    try {
      const user = await prisma.userInfo.update({
        where: { uid },
        data,
        omit: { password: true },
      });
      logger.log("User updated", { uid });
      return user;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.userInfo.delete({ where: { uid } });
    logger.log("User deleted", { uid });
  };
}