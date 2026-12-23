import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { UserService } from "./user.service";

const companyUids: string[] = [];
const service = new UserService();

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createMember = async (
  companyUid: string,
  name: string,
  isUse = true,
): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `opt-${randomUUID()}`,
      password: "x",
      name,
      companyRole: "MEMBER",
      isUse,
    },
  });
  return {
    uid: row.uid,
    loginId: row.loginId,
    name: row.name,
    email: null,
    companyUid,
    deptUid: null,
    companyName: "Test",
    deptName: null,
    companyRole: "MEMBER",
    mcpLimit: 0,
    isUse,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("UserService.listOptions", () => {
  it("returns active company users with uid and name for a company PLANNER", async () => {
    const companyUid = await createCompany("user-option");
    const planner = await createMember(companyUid, "Planner");
    await createMember(companyUid, "Active A");
    await createMember(companyUid, "Inactive B", false);
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, role: "PLANNER", effect: "ALLOW" },
    });

    const result = await service.listOptions(companyUid, planner);
    const names = result.items.map((item) => item.name);
    expect(names).toContain("Planner");
    expect(names).toContain("Active A");
    expect(names).not.toContain("Inactive B");
    expect(Object.keys(result.items[0] ?? {}).sort()).toEqual(["name", "uid"]);
  });

  it("rejects a member without PLANNER with 403 ROLE_DENIED", async () => {
    const companyUid = await createCompany("user-option-denied");
    const member = await createMember(companyUid, "Plain Member");
    await expect(service.listOptions(companyUid, member)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
  });

  it("isolates users of another company", async () => {
    const companyA = await createCompany("user-option-a");
    const companyB = await createCompany("user-option-b");
    const plannerA = await createMember(companyA, "Planner A");
    await createMember(companyB, "User B");
    await prisma.roleAssignment.create({
      data: { companyUid: companyA, userUid: plannerA.uid, role: "PLANNER", effect: "ALLOW" },
    });

    const result = await service.listOptions(companyA, plannerA);
    expect(result.items.map((item) => item.name)).not.toContain("User B");
  });
});
