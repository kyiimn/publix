import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { createRoleAssignmentSchema } from "@publix/dtp-dto";
import { RoleAssignmentService } from "./role-assignment.service";

const companyUids: string[] = [];
const service = new RoleAssignmentService();

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("RoleAssignmentService", () => {
  it("creates and lists a valid user+title assignment", async () => {
    const companyUid = await createCompany("ra");
    const user = await prisma.user.create({
      data: { companyUid, loginId: `ra-${randomUUID()}`, password: "x", name: "RA User" },
    });
    const title = await prisma.title.create({
      data: { companyUid, name: `RA Title ${randomUUID()}` },
    });

    const created = await service.create(companyUid, {
      userUid: user.uid,
      titleUid: title.uid,
      role: "EDITOR",
      effect: "ALLOW",
    });

    expect(created.userUid).toBe(user.uid);
    expect(created.titleUid).toBe(title.uid);
    expect(created.role).toBe("EDITOR");

    const listed = await service.getAll(companyUid, { titleUid: title.uid });
    expect(listed.items.map((item) => item.uid)).toContain(created.uid);
    await expect(service.getByUid(companyUid, created.uid)).resolves.toMatchObject({ uid: created.uid });
  });

  it("rejects another company's titleUid with SCOPE_MISMATCH", async () => {
    const companyA = await createCompany("ra-a");
    const companyB = await createCompany("ra-b");
    const user = await prisma.user.create({
      data: { companyUid: companyA, loginId: `ra-${randomUUID()}`, password: "x", name: "RA User" },
    });
    const titleB = await prisma.title.create({
      data: { companyUid: companyB, name: `RA Title ${randomUUID()}` },
    });

    await expect(
      service.create(companyA, {
        userUid: user.uid,
        titleUid: titleB.uid,
        role: "VIEWER",
        effect: "ALLOW",
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });
  });

  it("rejects DTO XOR violation at schema level with 422 semantics", () => {
    const userUid = randomUUID();
    const titleUid = randomUUID();
    expect(
      createRoleAssignmentSchema.safeParse({ userUid, deptUid: userUid, titleUid, role: "EDITOR" }).success,
    ).toBe(false);
    expect(
      createRoleAssignmentSchema.safeParse({ titleUid, role: "EDITOR" }).success,
    ).toBe(false);
  });

  it("cascades assignment deletion when the target user is deleted", async () => {
    const companyUid = await createCompany("ra-cascade");
    const user = await prisma.user.create({
      data: { companyUid, loginId: `ra-${randomUUID()}`, password: "x", name: "RA Cascade" },
    });
    const title = await prisma.title.create({
      data: { companyUid, name: `RA Title ${randomUUID()}` },
    });
    const created = await service.create(companyUid, {
      userUid: user.uid,
      titleUid: title.uid,
      role: "VIEWER",
      effect: "ALLOW",
    });

    await prisma.user.delete({ where: { uid: user.uid } });

    expect(await prisma.roleAssignment.findUnique({ where: { uid: created.uid } })).toBeNull();
  });

  it("creates a company-scoped assignment when titleUid and editionUid are null", async () => {
    const companyUid = await createCompany("ra-company-scope");
    const user = await prisma.user.create({
      data: { companyUid, loginId: `ra-${randomUUID()}`, password: "x", name: "Company Planner" },
    });
    const created = await service.create(companyUid, {
      userUid: user.uid,
      role: "PLANNER",
      effect: "ALLOW",
    });
    expect(created.titleUid).toBeNull();
    expect(created.editionUid).toBeNull();
    expect(created.role).toBe("PLANNER");
  });

  it("enforces at-most-one scope at the database level", async () => {
    const companyUid = await createCompany("ra-scope-check");
    const user = await prisma.user.create({
      data: { companyUid, loginId: `ra-${randomUUID()}`, password: "x", name: "Scope User" },
    });
    const title = await prisma.title.create({
      data: { companyUid, name: `Scope Title ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid, titleUid: title.uid, name: "Scope Edition" },
    });

    await expect(
      prisma.roleAssignment.create({
        data: {
          companyUid,
          userUid: user.uid,
          titleUid: title.uid,
          editionUid: edition.uid,
          role: "VIEWER",
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects partial PATCH that would violate subject/scope XOR with 422", async () => {
    const companyUid = await createCompany("ra-partial-xor");
    const user = await prisma.user.create({
      data: { companyUid, loginId: `ra-u-${randomUUID()}`, password: "x", name: "RA User" },
    });
    const dept = await prisma.dept.create({
      data: { companyUid, name: `RA Dept ${randomUUID()}` },
    });
    const title = await prisma.title.create({
      data: { companyUid, name: `RA Title ${randomUUID()}` },
    });
    const created = await service.create(companyUid, {
      deptUid: dept.uid,
      titleUid: title.uid,
      role: "VIEWER",
      effect: "ALLOW",
    });

    await expect(
      service.update(companyUid, created.uid, { userUid: user.uid }),
    ).rejects.toMatchObject({
      status: 422,
      code: "VALIDATION_ERROR",
    });
  });
});
