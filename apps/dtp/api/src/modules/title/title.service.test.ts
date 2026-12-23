import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { ResourceService } from "@/modules/resource/resource.service";
import { TitleService } from "./title.service";

const companyUids: string[] = [];
const service = new TitleService();

const createCompany = async (maxTitles?: number): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `Title Test ${randomUUID()}` } });
  companyUids.push(company.uid);
  if (maxTitles !== undefined) {
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxTitles } });
  }
  return company.uid;
};

const createUser = async (
  companyUid: string,
  companyRole: "OPERATOR" | "MEMBER",
): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: { companyUid, loginId: `title-${randomUUID()}`, password: "x", name: "Title User", companyRole },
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
    companyRole,
    mcpLimit: 0,
    isUse: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("TitleService", () => {
  it("rejects creation over maxTitles with 422 TITLE_LIMIT_EXCEEDED", async () => {
    const companyUid = await createCompany(1);
    const admin = await createUser(companyUid, "OPERATOR");
    await prisma.title.create({ data: { companyUid, name: `Existing ${randomUUID()}` } });

    await expect(
      service.create(companyUid, admin, { name: "Overflow Title", publicationType: "BOOK" }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.TITLE_LIMIT_EXCEEDED });
    expect(await prisma.title.count({ where: { companyUid } })).toBe(1);
  });

  it("treats maxTitles 0 as unlimited", async () => {
    const companyUid = await createCompany(0);
    const admin = await createUser(companyUid, "OPERATOR");

    for (let i = 0; i < 11; i += 1) {
      await service.create(companyUid, admin, {
        name: `Unlimited Title ${i} ${randomUUID()}`,
        publicationType: "BOOK",
      });
    }

    expect(await prisma.title.count({ where: { companyUid } })).toBe(11);
  });

  it("shows only assigned titles with mine=true and isolates other users", async () => {
    const companyUid = await createCompany();
    const member = await createUser(companyUid, "MEMBER");
    const otherUser = await createUser(companyUid, "MEMBER");
    const admin = await createUser(companyUid, "OPERATOR");
    const t1 = await prisma.title.create({ data: { companyUid, name: `T1 ${randomUUID()}` } });
    const t2 = await prisma.title.create({ data: { companyUid, name: `T2 ${randomUUID()}` } });
    await prisma.title.create({ data: { companyUid, name: `T3 ${randomUUID()}` } });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: member.uid, titleUid: t1.uid, role: "EDITOR" },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: member.uid, titleUid: t2.uid, role: "VIEWER", effect: "DENY" },
    });

    const memberMine = await service.list(companyUid, member, { mine: true });
    expect(memberMine.items.map((title) => title.uid)).toEqual([t1.uid]);

    const otherMine = await service.list(companyUid, otherUser, { mine: true });
    expect(otherMine.items).toHaveLength(0);

    await expect(service.getByUid(companyUid, member, t1.uid)).resolves.toMatchObject({ uid: t1.uid });
    await expect(service.getByUid(companyUid, member, t2.uid)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });

    const adminAll = await service.list(companyUid, admin, { mine: true });
    expect(adminAll.items).toHaveLength(3);
  });

  it("requires company PLANNER (or admin role) to create a title", async () => {
    const companyUid = await createCompany();
    const member = await createUser(companyUid, "MEMBER");
    const planner = await createUser(companyUid, "MEMBER");
    const admin = await createUser(companyUid, "OPERATOR");
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, role: "PLANNER", effect: "ALLOW" },
    });

    await expect(
      service.create(companyUid, member, { name: `Denied ${randomUUID()}`, publicationType: "BOOK" }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.ROLE_DENIED });

    await expect(
      service.create(companyUid, planner, { name: `Planner ${randomUUID()}`, publicationType: "BOOK" }),
    ).resolves.toMatchObject({ name: expect.stringContaining("Planner") });

    await expect(
      service.create(companyUid, admin, { name: `Admin ${randomUUID()}`, publicationType: "BOOK" }),
    ).resolves.toMatchObject({ name: expect.stringContaining("Admin") });
  });

  it("reflects a HIDE color override in GET /resources?titleUid", async () => {
    const companyUid = await createCompany();
    const admin = await createUser(companyUid, "OPERATOR");
    const title = await prisma.title.create({ data: { companyUid, name: `Color Title ${randomUUID()}` } });
    await prisma.color.createMany({
      data: [
        { companyUid, name: "Red", c: 0, m: 100, y: 100, k: 0, sort: 1 },
        { companyUid, name: "Blue", c: 100, m: 50, y: 0, k: 0, sort: 2 },
      ],
    });

    await service.putColorOverride(admin, title.uid, {
      items: [{ swatchKey: "Blue", operation: "HIDE", sort: 0 }],
    });

    const bundle = await new ResourceService().getBundle(companyUid, title.uid);
    expect(bundle.colors.map((color) => color.name)).toEqual(["Red"]);
  });
});
