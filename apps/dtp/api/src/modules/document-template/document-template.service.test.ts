import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { DocumentTemplateService } from "./document-template.service";

const companyUids: string[] = [];
const storagePaths: string[] = [];
const service = new DocumentTemplateService();

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createMember = async (
  companyUid: string,
  companyRole: "MEMBER" | "OPERATOR",
  name: string,
): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `tpl-${randomUUID()}`,
      password: "x",
      name,
      companyRole,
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
    companyRole,
    isUse: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

const grantCompanyPlanner = async (companyUid: string, userUid: string): Promise<void> => {
  await prisma.roleAssignment.create({
    data: { companyUid, userUid, role: "PLANNER", effect: "ALLOW" },
  });
};

const fileExists = async (relativePath: string): Promise<boolean> => {
  try {
    await access(storage.getPath(relativePath));
    return true;
  } catch {
    return false;
  }
};

afterAll(async () => {
  const templates = await prisma.documentTemplate.findMany({
    where: { companyUid: { in: companyUids } },
    select: { storageUid: true },
  });
  await prisma.editionCompositionTemplate.deleteMany({
    where: { companyUid: { in: companyUids } },
  });
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(
    [...storagePaths, ...templates.map((template) => template.storageUid)].map((path) =>
      storage.delete(path),
    ),
  );
});

describe("DocumentTemplateService", () => {
  it("creates a company-shared template for a PLANNER with byte-preserved content", async () => {
    const companyUid = await createCompany("tpl-create");
    const planner = await createMember(companyUid, "MEMBER", "Planner");
    await grantCompanyPlanner(companyUid, planner.uid);
    const data = { width: 210, height: 297, pages: [{ id: "p1" }] };

    const created = await service.create(companyUid, planner, {
      name: `A4 ${randomUUID()}`,
      data,
    });
    expect(created.titleUid).toBeNull();
    expect(created.isUse).toBe(true);

    const row = await prisma.documentTemplate.findUnique({ where: { uid: created.uid } });
    expect(row).not.toBeNull();
    expect(row!.storageUid).toBe(`doc-template/${companyUid}/${created.uid}.json`);
    storagePaths.push(row!.storageUid);
    const readBack = await storage.read(row!.storageUid);
    expect(readBack.equals(Buffer.from(JSON.stringify(data)))).toBe(true);
  });

  it("denies a plain member and a title-scoped template for another title", async () => {
    const companyUid = await createCompany("tpl-denied");
    const member = await createMember(companyUid, "MEMBER", "Member");
    const titleA = await prisma.title.create({
      data: { companyUid, name: `Tpl A ${randomUUID()}` },
    });
    const titleB = await prisma.title.create({
      data: { companyUid, name: `Tpl B ${randomUUID()}` },
    });
    const planner = await createMember(companyUid, "MEMBER", "Title Planner");
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid: titleA.uid, role: "PLANNER" },
    });

    await expect(
      service.create(companyUid, member, { name: `Denied ${randomUUID()}`, data: {} }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.ROLE_DENIED });

    await expect(
      service.create(companyUid, planner, {
        name: `Another Title ${randomUUID()}`,
        titleUid: titleB.uid,
        data: {},
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.ROLE_DENIED });

    const otherCompany = await createCompany("tpl-other-title");
    const foreignPlanner = await createMember(otherCompany, "MEMBER", "Foreign");
    await grantCompanyPlanner(otherCompany, foreignPlanner.uid);
    await expect(
      service.create(otherCompany, foreignPlanner, {
        name: `Foreign ${randomUUID()}`,
        titleUid: titleA.uid,
        data: {},
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });
  });

  it("lists only shared templates without titleUid and shared+title templates with titleUid", async () => {
    const companyUid = await createCompany("tpl-list");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const viewer = await createMember(companyUid, "MEMBER", "Viewer");
    const title = await prisma.title.create({
      data: { companyUid, name: `List Title ${randomUUID()}` },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: viewer.uid, titleUid: title.uid, role: "VIEWER" },
    });

    const shared = await service.create(companyUid, admin, {
      name: `Shared ${randomUUID()}`,
      data: {},
    });
    const titleOnly = await service.create(companyUid, admin, {
      name: `TitleOnly ${randomUUID()}`,
      titleUid: title.uid,
      data: {},
    });

    const sharedList = await service.list(companyUid, viewer, {});
    expect(sharedList.items.map((item) => item.uid)).toContain(shared.uid);
    expect(sharedList.items.map((item) => item.uid)).not.toContain(titleOnly.uid);

    const scopedList = await service.list(companyUid, viewer, { titleUid: title.uid });
    expect(scopedList.items.map((item) => item.uid)).toContain(shared.uid);
    expect(scopedList.items.map((item) => item.uid)).toContain(titleOnly.uid);
  });

  it("rejects deletion with TEMPLATE_IN_USE when referenced by a composition item", async () => {
    const companyUid = await createCompany("tpl-in-use");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const template = await service.create(companyUid, admin, {
      name: `Used ${randomUUID()}`,
      data: {},
    });
    const composition = await prisma.editionCompositionTemplate.create({
      data: { companyUid, name: `Composition ${randomUUID()}` },
    });
    await prisma.editionCompositionTemplateItem.create({
      data: {
        compositionUid: composition.uid,
        documentTemplateUid: template.uid,
        documentName: "Chapter 1",
        sortOrder: 0,
      },
    });

    await expect(service.delete(companyUid, admin, template.uid)).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.TEMPLATE_IN_USE,
    });
  });

  it("replaces content by staging a new file and cleaning up the previous one", async () => {
    const companyUid = await createCompany("tpl-replace");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const template = await service.create(companyUid, admin, {
      name: `Replace ${randomUUID()}`,
      data: { old: true },
    });
    const before = await prisma.documentTemplate.findUnique({ where: { uid: template.uid } });
    const oldStorageUid = before!.storageUid;
    storagePaths.push(oldStorageUid);

    const newData = { new: true, pages: [1, 2, 3] };
    const updated = await service.replaceContent(companyUid, admin, template.uid, {
      data: newData,
    });
    expect(updated.uid).toBe(template.uid);
    const after = await prisma.documentTemplate.findUnique({ where: { uid: template.uid } });
    expect(after!.storageUid).not.toBe(oldStorageUid);
    storagePaths.push(after!.storageUid);
    const readBack = await storage.read(after!.storageUid);
    expect(readBack.equals(Buffer.from(JSON.stringify(newData)))).toBe(true);
    expect(await fileExists(oldStorageUid)).toBe(false);
  });

  it("cleans up the staged file when the content swap fails", async () => {
    const companyUid = await createCompany("tpl-replace-fail");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const template = await service.create(companyUid, admin, {
      name: `ReplaceFail ${randomUUID()}`,
      data: { old: true },
    });
    let stagedPath = "";
    const originalSave = storage.save.bind(storage);
    const saveSpy = vi.spyOn(storage, "save").mockImplementation(async (type, cUid, uid, content, ext) => {
      const saved = await originalSave(type, cUid, uid, content, ext);
      stagedPath = saved;
      await prisma.documentTemplate.delete({ where: { uid: template.uid } });
      return saved;
    });
    try {
      await expect(
        service.replaceContent(companyUid, admin, template.uid, { data: { new: true } }),
      ).rejects.toMatchObject({ status: 404, code: ErrorCode.NOT_FOUND });
    } finally {
      saveSpy.mockRestore();
    }
    expect(stagedPath).not.toBe("");
    expect(await fileExists(stagedPath)).toBe(false);
  });

  it("denies content replacement from another company", async () => {
    const companyA = await createCompany("tpl-replace-a");
    const companyB = await createCompany("tpl-replace-b");
    const adminA = await createMember(companyA, "OPERATOR", "Admin A");
    const adminB = await createMember(companyB, "OPERATOR", "Admin B");
    const template = await service.create(companyA, adminA, {
      name: `Owned ${randomUUID()}`,
      data: {},
    });
    await expect(
      service.replaceContent(companyB, adminB, template.uid, { data: { x: 1 } }),
    ).rejects.toMatchObject({ status: 404, code: ErrorCode.NOT_FOUND });
  });
});
