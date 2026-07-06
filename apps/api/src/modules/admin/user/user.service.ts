import * as bcrypt from "bcrypt";
import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateUserInput, UpdateUserInput, UserEntity } from "./user.types";

const logger = createLogger("UserService");

const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

export class UserService {
  getAll = async (companyUid: string): Promise<UserEntity[]> => {
    const users = await prisma.userInfo.findMany({
      where: { dept: { companyUid } },
      orderBy: { createdAt: "desc" },
      omit: { password: true },
    });
    return users;
  };

  getById = async (companyUid: string, uid: string): Promise<UserEntity> => {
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

  create = async (companyUid: string, dto: CreateUserInput): Promise<UserEntity> => {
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

  update = async (companyUid: string, uid: string, dto: UpdateUserInput): Promise<UserEntity> => {
    await this.getById(companyUid, uid);

    if (dto.deptUid !== undefined) {
      const dept = await prisma.deptInfo.findUnique({ where: { uid: dto.deptUid } });
      if (!dept || dept.companyUid !== companyUid) {
        throw new HttpError(422, "Dept does not belong to this company", "DEPT_SCOPE_MISMATCH");
      }
    }

    const hashedPassword = dto.password
      ? await bcrypt.hash(dto.password, SALT_ROUNDS)
      : undefined;

    const data: Record<string, unknown> = {};
    if (dto.deptUid !== undefined) data.deptUid = dto.deptUid;
    if (hashedPassword !== undefined) data.password = hashedPassword;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.isUse !== undefined) data.isUse = dto.isUse;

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
    await this.getById(companyUid, uid);
    await prisma.userInfo.delete({ where: { uid } });
    logger.log("User deleted", { uid });
  };
}