import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { requireDtpAdmin } from "./admin.middleware";
import { UserService } from "./user/user.service";

const companyUids: string[] = [];

const createCompanyWithLimit = async (maxUsers: number, userCount: number): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `Admin Test ${randomUUID()}` } });
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid: company.uid, maxUsers } });
  for (let index = 0; index < userCount; index += 1) {
    await prisma.user.create({
      data: {
        companyUid: company.uid,
        loginId: `u-${randomUUID()}`,
        password: "hashed",
        name: `User ${index}`,
      },
    });
  }
  return company.uid;
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("admin access and user limits", () => {
  it("blocks MEMBER requests with 403 ADMIN_REQUIRED at middleware level", () => {
    const req = { user: { companyRole: "MEMBER" } } as unknown as Request;
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    let caught: unknown;
    try {
      requireDtpAdmin(req, res, next);
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ status: 403, code: ErrorCode.ADMIN_REQUIRED });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects user creation over maxUsers with 422 USER_LIMIT_EXCEEDED", async () => {
    const companyUid = await createCompanyWithLimit(2, 2);
    const service = new UserService();

    await expect(
      service.create(companyUid, {
        loginId: `overflow-${randomUUID()}`,
        password: "password-1234",
        name: "Overflow",
        companyRole: "MEMBER",
      }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.USER_LIMIT_EXCEEDED });

    expect(await prisma.user.count({ where: { companyUid } })).toBe(2);
  });

  it("treats a zero maxUsers limit as unlimited, matching CTS", async () => {
    const companyUid = await createCompanyWithLimit(0, 0);
    const created = await new UserService().create(companyUid, {
      loginId: `unlimited-${randomUUID()}`,
      password: "password-1234",
      name: "Unlimited",
      companyRole: "MEMBER",
    });

    expect(created.companyUid).toBe(companyUid);
    expect(await prisma.user.count({ where: { companyUid } })).toBe(1);
  });

  it("isolates a deptUid belonging to another company", async () => {
    const companyA = await createCompanyWithLimit(5, 0);
    const companyB = await createCompanyWithLimit(5, 0);
    const deptB = await prisma.dept.create({
      data: { companyUid: companyB, name: `Dept ${randomUUID()}` },
    });

    await expect(
      new UserService().create(companyA, {
        deptUid: deptB.uid,
        loginId: `cross-${randomUUID()}`,
        password: "password-1234",
        name: "Cross",
        companyRole: "MEMBER",
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });
  });
});
