import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { access, writeFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { createApp } from "@/app";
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
    mcpLimit: 0,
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
  await prisma.bookCompositionTemplate.deleteMany({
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

  it("allows a PLANNER-only title member to read title-scoped templates and denies no-role members", async () => {
    const companyUid = await createCompany("tpl-planner-read");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const planner = await createMember(companyUid, "MEMBER", "Title Planner");
    const noRole = await createMember(companyUid, "MEMBER", "No Role");
    const title = await prisma.title.create({
      data: { companyUid, name: `Planner Read ${randomUUID()}` },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid: title.uid, role: "PLANNER" },
    });
    const template = await service.create(companyUid, admin, {
      name: `Title Template ${randomUUID()}`,
      titleUid: title.uid,
      data: {},
    });

    await expect(service.getByUid(companyUid, planner, template.uid)).resolves.toMatchObject({
      uid: template.uid,
    });
    const list = await service.list(companyUid, planner, { titleUid: title.uid });
    expect(list.items.map((item) => item.uid)).toContain(template.uid);

    await expect(service.getByUid(companyUid, noRole, template.uid)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(
      service.list(companyUid, noRole, { titleUid: title.uid }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.ROLE_DENIED });
  });

  it("rejects deletion with TEMPLATE_IN_USE when referenced by a composition item", async () => {
    const companyUid = await createCompany("tpl-in-use");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const template = await service.create(companyUid, admin, {
      name: `Used ${randomUUID()}`,
      data: {},
    });
    const composition = await prisma.bookCompositionTemplate.create({
      data: { companyUid, name: `Composition ${randomUUID()}` },
    });
    await prisma.bookCompositionTemplateItem.create({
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

  it("locks a template per editor tab session so other tabs stay read-only", async () => {
    const companyUid = await createCompany("tpl-lock-session");
    const admin = await createMember(companyUid, "OPERATOR", "Lock Admin");
    const template = await service.create(companyUid, admin, {
      name: `Locked ${randomUUID()}`,
      data: { old: true },
    });

    const locked = await service.lock(companyUid, admin, template.uid, "tab-1");
    expect(typeof locked.lockExpiresAt).toBe("string");

    await expect(service.lock(companyUid, admin, template.uid, "tab-2")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
    });
    await expect(
      service.heartbeat(companyUid, admin, template.uid, "tab-2"),
    ).rejects.toMatchObject({ status: 409, code: ErrorCode.DOCUMENT_TEMPLATE_LOCKED });
    await expect(
      service.replaceContent(companyUid, admin, template.uid, {
        data: { other: true },
        sessionId: "tab-2",
      }),
    ).rejects.toMatchObject({ status: 409, code: ErrorCode.DOCUMENT_TEMPLATE_LOCKED });
    await expect(
      service.replaceContent(companyUid, admin, template.uid, { data: { other: true } }),
    ).rejects.toMatchObject({ status: 409, code: ErrorCode.DOCUMENT_TEMPLATE_LOCKED });

    const heartbeat = await service.heartbeat(companyUid, admin, template.uid, "tab-1");
    expect(typeof heartbeat.lockExpiresAt).toBe("string");
    const updated = await service.replaceContent(companyUid, admin, template.uid, {
      data: { new: true },
      sessionId: "tab-1",
    });
    expect(updated.uid).toBe(template.uid);

    await expect(
      service.unlock(companyUid, admin, template.uid, "tab-2"),
    ).rejects.toMatchObject({ status: 409, code: ErrorCode.DOCUMENT_TEMPLATE_LOCKED });
    await expect(service.unlock(companyUid, admin, template.uid, "tab-1")).resolves.toEqual({
      wasLocked: true,
    });
    const row = await prisma.documentTemplate.findUniqueOrThrow({ where: { uid: template.uid } });
    expect(row.isLock).toBe(false);
    expect(row.lockSessionId).toBeNull();
    storagePaths.push(row.storageUid);
  });

  it("allows taking over an expired template lock from another tab", async () => {
    const companyUid = await createCompany("tpl-lock-expired");
    const admin = await createMember(companyUid, "OPERATOR", "Expired Admin");
    const template = await service.create(companyUid, admin, {
      name: `Expired ${randomUUID()}`,
      data: {},
    });
    await service.lock(companyUid, admin, template.uid, "tab-1");
    await prisma.documentTemplate.update({
      where: { uid: template.uid },
      data: { lockExpiresAt: new Date(Date.now() - 1_000) },
    });
    const takeover = await service.lock(companyUid, admin, template.uid, "tab-2");
    expect(typeof takeover.lockExpiresAt).toBe("string");
    const row = await prisma.documentTemplate.findUniqueOrThrow({ where: { uid: template.uid } });
    expect(row.lockSessionId).toBe("tab-2");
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

  it("getContent returns stored JSON for active and inactive templates", async () => {
    const companyUid = await createCompany("tpl-content");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const member = await createMember(companyUid, "MEMBER", "Member");
    const data = { width: 210, height: 297, pages: [{ id: "p1" }] };
    const template = await service.create(companyUid, admin, {
      name: `Content ${randomUUID()}`,
      data,
    });

    await expect(service.getContent(companyUid, member, template.uid)).resolves.toEqual({ data });
    await service.update(companyUid, admin, template.uid, { isUse: false });
    await expect(service.getContent(companyUid, member, template.uid)).resolves.toEqual({ data });
  });

  it("getContent enforces title any-role read access and company isolation", async () => {
    const companyUid = await createCompany("tpl-content-gate");
    const otherCompanyUid = await createCompany("tpl-content-other");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const planner = await createMember(companyUid, "MEMBER", "Title Planner");
    const noRole = await createMember(companyUid, "MEMBER", "No Role");
    const otherAdmin = await createMember(otherCompanyUid, "OPERATOR", "Other Admin");
    const title = await prisma.title.create({
      data: { companyUid, name: `Content Gate ${randomUUID()}` },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid: title.uid, role: "PLANNER" },
    });
    const template = await service.create(companyUid, admin, {
      name: `Title Content ${randomUUID()}`,
      titleUid: title.uid,
      data: { titleOnly: true },
    });

    await expect(service.getContent(companyUid, planner, template.uid)).resolves.toEqual({
      data: { titleOnly: true },
    });
    await expect(service.getContent(companyUid, noRole, template.uid)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(
      service.getContent(otherCompanyUid, otherAdmin, template.uid),
    ).rejects.toMatchObject({ status: 404, code: ErrorCode.NOT_FOUND });
  });

  it("getContent rejects corrupt template JSON with 500 INTERNAL_ERROR", async () => {
    const companyUid = await createCompany("tpl-content-corrupt");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const template = await service.create(companyUid, admin, {
      name: `Corrupt ${randomUUID()}`,
      data: { valid: true },
    });
    const row = await prisma.documentTemplate.findUnique({ where: { uid: template.uid } });
    storagePaths.push(row!.storageUid);
    await writeFile(storage.getPath(row!.storageUid), JSON.stringify([1, 2]));

    await expect(service.getContent(companyUid, admin, template.uid)).rejects.toMatchObject({
      status: 500,
      code: ErrorCode.INTERNAL_ERROR,
    });

    await writeFile(storage.getPath(row!.storageUid), "{invalid-json");
    await expect(service.getContent(companyUid, admin, template.uid)).rejects.toMatchObject({
      status: 500,
      code: ErrorCode.INTERNAL_ERROR,
    });
  });

  it("list scope=all returns shared plus assigned title templates with admin and search support", async () => {
    const companyUid = await createCompany("tpl-list-all");
    const otherCompanyUid = await createCompany("tpl-list-all-other");
    const admin = await createMember(companyUid, "OPERATOR", "Admin");
    const otherAdmin = await createMember(otherCompanyUid, "OPERATOR", "Other Admin");
    const member = await createMember(companyUid, "MEMBER", "Member");
    const titleA = await prisma.title.create({
      data: { companyUid, name: `List All A ${randomUUID()}` },
    });
    const titleB = await prisma.title.create({
      data: { companyUid, name: `List All B ${randomUUID()}` },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: member.uid, titleUid: titleA.uid, role: "PLANNER" },
    });
    const token = randomUUID();
    const shared = await service.create(companyUid, admin, {
      name: `Shared ${token}`,
      data: {},
    });
    const titleATemplate = await service.create(companyUid, admin, {
      name: `TitleA ${token}`,
      titleUid: titleA.uid,
      data: {},
    });
    const titleBTemplate = await service.create(companyUid, admin, {
      name: `TitleB ${token}`,
      titleUid: titleB.uid,
      data: {},
    });
    const otherCompanyTemplate = await service.create(otherCompanyUid, otherAdmin, {
      name: `Other ${token}`,
      data: {},
    });

    const memberList = await service.list(companyUid, member, { scope: "all" });
    const memberUids = memberList.items.map((item) => item.uid);
    expect(memberUids).toContain(shared.uid);
    expect(memberUids).toContain(titleATemplate.uid);
    expect(memberUids).not.toContain(titleBTemplate.uid);
    expect(memberUids).not.toContain(otherCompanyTemplate.uid);

    const adminList = await service.list(companyUid, admin, { scope: "all" });
    const adminUids = adminList.items.map((item) => item.uid);
    expect(adminUids).toContain(shared.uid);
    expect(adminUids).toContain(titleATemplate.uid);
    expect(adminUids).toContain(titleBTemplate.uid);
    expect(adminUids).not.toContain(otherCompanyTemplate.uid);

    const searched = await service.list(companyUid, admin, {
      scope: "all",
      search: `TitleA ${token}`,
    });
    expect(searched.items.map((item) => item.uid)).toEqual([titleATemplate.uid]);
  });

  it("serves GET /document-templates/:uid/content and scope=all list envelopes at the route", async () => {
    const companyUid = await createCompany("tpl-list-route");
    const loginId = `tpl-route-${randomUUID()}`;
    const password = "password-1234";
    const admin = await createMember(companyUid, "OPERATOR", "Route Admin");
    await prisma.user.update({
      where: { uid: admin.uid },
      data: { loginId, password: await bcrypt.hash(password, 4) },
    });
    const created = await service.create(companyUid, admin, {
      name: `RouteTpl ${randomUUID()}`,
      data: { pages: [1], ok: true },
    });
    const agent = request.agent(createApp());
    const login = await agent.post("/auth/login").send({ loginId, password });
    expect(login.status).toBe(200);

    const contentRes = await agent.get(`/document-templates/${created.uid}/content`);
    expect(contentRes.status).toBe(200);
    expect(contentRes.body).toEqual({
      ok: true,
      data: { data: { pages: [1], ok: true } },
    });

    const listRes = await agent.get("/document-templates?scope=all");
    expect(listRes.status).toBe(200);
    expect(listRes.body.ok).toBe(true);
    expect(listRes.body.data.items.map((item: { uid: string }) => item.uid)).toContain(
      created.uid,
    );

    const invalidRes = await agent.get(
      `/document-templates?scope=all&titleUid=${randomUUID()}`,
    );
    expect(invalidRes.status).toBe(422);
    expect(invalidRes.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    const lockRes = await agent
      .post(`/document-templates/${created.uid}/lock`)
      .send({ sessionId: "route-tab-1" });
    expect(lockRes.status).toBe(200);
    const secondTabLock = await agent
      .post(`/document-templates/${created.uid}/lock`)
      .send({ sessionId: "route-tab-2" });
    expect(secondTabLock.status).toBe(409);
    expect(secondTabLock.body.code).toBe(ErrorCode.DOCUMENT_TEMPLATE_LOCKED);
    const secondTabSave = await agent
      .put(`/document-templates/${created.uid}/content`)
      .send({ data: { changed: true }, sessionId: "route-tab-2" });
    expect(secondTabSave.status).toBe(409);
    expect(secondTabSave.body.code).toBe(ErrorCode.DOCUMENT_TEMPLATE_LOCKED);
    const ownerSave = await agent
      .put(`/document-templates/${created.uid}/content`)
      .send({ data: { changed: true }, sessionId: "route-tab-1" });
    expect(ownerSave.status).toBe(200);
    const unlockRes = await agent
      .delete(`/document-templates/${created.uid}/lock`)
      .send({ sessionId: "route-tab-1" });
    expect(unlockRes.status).toBe(204);
  });
});
