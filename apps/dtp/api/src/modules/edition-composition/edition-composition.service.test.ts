import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { DocumentTemplateService } from "@/modules/document-template/document-template.service";
import { EditionCompositionService } from "./edition-composition.service";

const companyUids: string[] = [];
const storagePaths: string[] = [];
const service = new EditionCompositionService();
const templateService = new DocumentTemplateService();

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createAdmin = async (companyUid: string): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `comp-${randomUUID()}`,
      password: "x",
      name: "Composition Admin",
      companyRole: "OPERATOR",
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
    companyRole: "OPERATOR",
    isUse: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

const createTemplateRow = async (
  companyUid: string,
  titleUid: string | null,
  name: string,
): Promise<string> => {
  const row = await prisma.documentTemplate.create({
    data: {
      companyUid,
      titleUid,
      name,
      storageUid: `doc-template/${companyUid}/${randomUUID()}.json`,
    },
  });
  return row.uid;
};

afterAll(async () => {
  await prisma.editionCompositionTemplate.deleteMany({
    where: { companyUid: { in: companyUids } },
  });
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(storagePaths.map((path) => storage.delete(path)));
});

describe("EditionCompositionService", () => {
  it("creates a composition preserving item order and reads it back", async () => {
    const companyUid = await createCompany("comp-create");
    const admin = await createAdmin(companyUid);
    const t1 = await createTemplateRow(companyUid, null, `C1 ${randomUUID()}`);
    const t2 = await createTemplateRow(companyUid, null, `C2 ${randomUUID()}`);

    const created = await service.create(companyUid, admin, {
      name: `Composition ${randomUUID()}`,
      items: [
        { documentTemplateUid: t1, documentName: "1장" },
        { documentTemplateUid: t2, documentName: "2장" },
      ],
    });
    expect(created.items.map((item) => item.sortOrder)).toEqual([0, 1]);
    expect(created.items.map((item) => item.documentName)).toEqual(["1장", "2장"]);

    const readBack = await service.getByUid(companyUid, admin, created.uid);
    expect(readBack.items.map((item) => item.documentTemplateUid)).toEqual([t1, t2]);
  });

  it("replaces all items atomically", async () => {
    const companyUid = await createCompany("comp-replace");
    const admin = await createAdmin(companyUid);
    const t1 = await createTemplateRow(companyUid, null, `R1 ${randomUUID()}`);
    const t2 = await createTemplateRow(companyUid, null, `R2 ${randomUUID()}`);
    const created = await service.create(companyUid, admin, {
      name: `Replace ${randomUUID()}`,
      items: [{ documentTemplateUid: t1, documentName: "old" }],
    });
    const oldItemUid = created.items[0]!.uid;

    const updated = await service.replaceItems(companyUid, admin, created.uid, {
      items: [
        { documentTemplateUid: t2, documentName: "new-1" },
        { documentTemplateUid: t1, documentName: "new-2" },
      ],
    });
    expect(updated.items).toHaveLength(2);
    expect(updated.items.map((item) => item.uid)).not.toContain(oldItemUid);
    expect(updated.items.map((item) => item.documentName)).toEqual(["new-1", "new-2"]);
    expect(updated.items.map((item) => item.sortOrder)).toEqual([0, 1]);
  });

  it("rejects a title-scoped template from a different title", async () => {
    const companyUid = await createCompany("comp-title");
    const admin = await createAdmin(companyUid);
    const titleA = await prisma.title.create({
      data: { companyUid, name: `Comp Title A ${randomUUID()}` },
    });
    const titleB = await prisma.title.create({
      data: { companyUid, name: `Comp Title B ${randomUUID()}` },
    });
    const templateB = await createTemplateRow(companyUid, titleB.uid, `B Only ${randomUUID()}`);

    await expect(
      service.create(companyUid, admin, {
        name: `Wrong Scope ${randomUUID()}`,
        titleUid: titleA.uid,
        items: [{ documentTemplateUid: templateB, documentName: "Bad" }],
      }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.VALIDATION_ERROR });
  });

  it("rejects templates and assignees from another company", async () => {
    const companyA = await createCompany("comp-a");
    const companyB = await createCompany("comp-b");
    const adminA = await createAdmin(companyA);
    const adminB = await createAdmin(companyB);
    const templateB = await createTemplateRow(companyB, null, `Foreign ${randomUUID()}`);
    const templateA = await createTemplateRow(companyA, null, `Own ${randomUUID()}`);

    await expect(
      service.create(companyA, adminA, {
        name: `Foreign Template ${randomUUID()}`,
        items: [{ documentTemplateUid: templateB, documentName: "Bad" }],
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });

    await expect(
      service.create(companyA, adminA, {
        name: `Foreign User ${randomUUID()}`,
        items: [
          {
            documentTemplateUid: templateA,
            documentName: "Bad",
            assigneeUserUid: adminB.uid,
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });
  });

  it("allows a PLANNER-only title member to list and read title compositions", async () => {
    const companyUid = await createCompany("comp-planner-read");
    const admin = await createAdmin(companyUid);
    const title = await prisma.title.create({
      data: { companyUid, name: `Comp Planner ${randomUUID()}` },
    });
    const planner = await createAdmin(companyUid);
    const plannerRow = await prisma.user.update({
      where: { uid: planner.uid },
      data: { companyRole: "MEMBER" },
    });
    const plannerUser: AuthUserEntity = { ...planner, companyRole: plannerRow.companyRole };
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: plannerUser.uid, titleUid: title.uid, role: "PLANNER" },
    });
    const created = await service.create(companyUid, admin, {
      name: `Planner Composition ${randomUUID()}`,
      titleUid: title.uid,
      items: [],
    });

    await expect(service.getByUid(companyUid, plannerUser, created.uid)).resolves.toMatchObject({
      uid: created.uid,
    });
    const list = await service.list(companyUid, plannerUser, { titleUid: title.uid });
    expect(list.items.map((item) => item.uid)).toContain(created.uid);
  });

  it("blocks deleting a document template referenced by a composition item", async () => {
    const companyUid = await createCompany("comp-in-use");
    const admin = await createAdmin(companyUid);
    const template = await templateService.create(companyUid, admin, {
      name: `Referenced ${randomUUID()}`,
      data: { width: 210, height: 297 },
    });
    const row = await prisma.documentTemplate.findUnique({ where: { uid: template.uid } });
    storagePaths.push(row!.storageUid);
    await service.create(companyUid, admin, {
      name: `Refs ${randomUUID()}`,
      items: [{ documentTemplateUid: template.uid, documentName: "Ref" }],
    });

    await expect(
      templateService.delete(companyUid, admin, template.uid),
    ).rejects.toMatchObject({ status: 409, code: ErrorCode.TEMPLATE_IN_USE });
  });
});
