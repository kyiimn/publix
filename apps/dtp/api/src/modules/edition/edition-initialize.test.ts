import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { EditionInitializeService } from "./edition-initialize";

const companyUids: string[] = [];
const templateStoragePaths: string[] = [];
const service = new EditionInitializeService();

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createMember = async (
  companyUid: string,
  name: string,
): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `init-${randomUUID()}`,
      password: "x",
      name,
      companyRole: "MEMBER",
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

const createTemplate = async (
  companyUid: string,
  name: string,
  content: Record<string, unknown>,
): Promise<{ uid: string; bytes: Buffer }> => {
  const uid = randomUUID();
  const bytes = Buffer.from(JSON.stringify(content));
  const storageUid = await storage.save(
    "dtp-doc-template",
    companyUid,
    uid,
    bytes,
    "json",
  );
  templateStoragePaths.push(storageUid);
  await prisma.documentTemplate.create({
    data: { uid, companyUid, name, storageUid, isUse: true },
  });
  return { uid, bytes };
};

const docDirectoryCount = async (companyUid: string): Promise<number> => {
  try {
    const entries = await readdir(storage.getPath(`doc/${companyUid}`));
    return entries.length;
  } catch {
    return 0;
  }
};

afterAll(async () => {
  const documents = await prisma.document.findMany({
    where: { companyUid: { in: companyUids } },
    select: { storageUid: true },
  });
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(
    [...templateStoragePaths, ...documents.map((doc) => doc.storageUid)].map((path) =>
      storage.delete(path),
    ),
  );
});

describe("EditionInitializeService", () => {
  it("initializes a new title, edition, documents, book, and assignees atomically", async () => {
    const companyUid = await createCompany("init-create");
    const planner = await createMember(companyUid, "Company Planner");
    await grantCompanyPlanner(companyUid, planner.uid);
    const assignee = await createMember(companyUid, "Assignee");
    const t1 = await createTemplate(companyUid, `T1 ${randomUUID()}`, { width: 152, height: 225 });
    const t2 = await createTemplate(companyUid, `T2 ${randomUUID()}`, { width: 210, height: 297 });

    const result = await service.initialize(companyUid, planner, {
      newTitle: { name: `New Book ${randomUUID()}`, publicationType: "BOOK" },
      edition: { name: "초판", printingNo: 1, trimWidthMm: 152, trimHeightMm: 225 },
      bookName: "본문 북",
      items: [
        { documentTemplateUid: t1.uid, documentName: "1장", assigneeUserUid: assignee.uid },
        { documentTemplateUid: t2.uid, documentName: "2장" },
      ],
    });

    expect(result.edition.status).toBe("DRAFT");
    expect(result.edition.forkReason).toBe("NEW");
    expect(result.createdTitle).not.toBeNull();
    expect(result.documents).toHaveLength(2);
    expect(result.book).not.toBeNull();
    expect(result.book!.documentCount).toBe(2);
    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0]).toMatchObject({
      userUid: assignee.uid,
      editionUid: result.edition.uid,
      role: "EDITOR",
      effect: "ALLOW",
    });

    const templates = [t1, t2];
    for (const [index, doc] of result.documents.entries()) {
      const stored = await storage.read(doc.storageUid);
      expect(stored.equals(templates[index]!.bytes)).toBe(true);
    }

    const book = await prisma.book.findUnique({
      where: { uid: result.book!.uid },
      include: { documents: { orderBy: { sortOrder: "asc" } } },
    });
    expect(book).not.toBeNull();
    expect(book!.documents).toHaveLength(2);
    expect(book!.styleSourceDocUid).toBe(result.documents[0]!.uid);
    expect(book!.documents.map((entry) => entry.sortOrder)).toEqual([0, 1]);

    const log = await prisma.log.findFirst({
      where: { entityUid: result.edition.uid, action: "CREATE", module: "EDITION" },
    });
    expect(log).not.toBeNull();
    expect(log!.metadata).toMatchObject({
      initialize: true,
      documentCount: 2,
      bookCreated: true,
    });
  });

  it("requires title PLANNER on the titleUid path", async () => {
    const companyUid = await createCompany("init-title-path");
    const title = await prisma.title.create({
      data: { companyUid, name: `Init Title ${randomUUID()}` },
    });
    const titlePlanner = await createMember(companyUid, "Title Planner");
    const editorOnly = await createMember(companyUid, "Editor Only");
    await prisma.roleAssignment.createMany({
      data: [
        { companyUid, userUid: titlePlanner.uid, titleUid: title.uid, role: "PLANNER" },
        { companyUid, userUid: editorOnly.uid, titleUid: title.uid, role: "EDITOR" },
      ],
    });
    const template = await createTemplate(companyUid, `Init Tpl ${randomUUID()}`, {
      width: 210,
    });
    const dto = {
      titleUid: title.uid,
      edition: { name: "기획 발행", printingNo: 1 },
      items: [{ documentTemplateUid: template.uid, documentName: "1장" }],
    };

    await expect(service.initialize(companyUid, editorOnly, dto)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    const result = await service.initialize(companyUid, titlePlanner, dto);
    expect(result.edition.titleUid).toBe(title.uid);
    expect(result.documents).toHaveLength(1);
    expect(result.book).toBeNull();
    expect(result.createdTitle).toBeNull();
  });

  it("rolls back all rows and orphan files when a document template is missing", async () => {
    const companyUid = await createCompany("init-rollback");
    const planner = await createMember(companyUid, "Planner");
    await grantCompanyPlanner(companyUid, planner.uid);
    const validTemplate = await createTemplate(companyUid, `Valid ${randomUUID()}`, {
      width: 210,
    });

    await expect(
      service.initialize(companyUid, planner, {
        newTitle: { name: `Rollback Book ${randomUUID()}`, publicationType: "BOOK" },
        edition: { name: "초판", printingNo: 1 },
        items: [
          { documentTemplateUid: validTemplate.uid, documentName: "1장" },
          { documentTemplateUid: randomUUID(), documentName: "2장" },
        ],
      }),
    ).rejects.toMatchObject({ status: 404, code: ErrorCode.NOT_FOUND });

    expect(await prisma.title.count({ where: { companyUid } })).toBe(0);
    expect(await prisma.edition.count({ where: { companyUid } })).toBe(0);
    expect(await prisma.document.count({ where: { companyUid } })).toBe(0);
    expect(await prisma.book.count({ where: { companyUid } })).toBe(0);
    expect(await docDirectoryCount(companyUid)).toBe(0);
  });

  it("rejects newTitle creation over the title quota and rolls back", async () => {
    const companyUid = await createCompany("init-quota");
    await prisma.companyLimit.create({ data: { companyUid, maxTitles: 1 } });
    await prisma.title.create({ data: { companyUid, name: `Existing ${randomUUID()}` } });
    const planner = await createMember(companyUid, "Planner");
    await grantCompanyPlanner(companyUid, planner.uid);
    const template = await createTemplate(companyUid, `Quota Tpl ${randomUUID()}`, {
      width: 210,
    });

    await expect(
      service.initialize(companyUid, planner, {
        newTitle: { name: `Overflow ${randomUUID()}`, publicationType: "BOOK" },
        edition: { name: "초판", printingNo: 1 },
        items: [{ documentTemplateUid: template.uid, documentName: "1장" }],
      }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.TITLE_LIMIT_EXCEEDED });
    expect(await prisma.title.count({ where: { companyUid } })).toBe(1);
    expect(await prisma.edition.count({ where: { companyUid } })).toBe(0);
  });

  it("deduplicates assignees across items into a single assignment", async () => {
    const companyUid = await createCompany("init-dedupe");
    const title = await prisma.title.create({
      data: { companyUid, name: `Dedupe Title ${randomUUID()}` },
    });
    const planner = await createMember(companyUid, "Planner");
    const assignee = await createMember(companyUid, "Assignee");
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid: title.uid, role: "PLANNER" },
    });
    const template = await createTemplate(companyUid, `Dedupe Tpl ${randomUUID()}`, {
      width: 210,
    });

    const result = await service.initialize(companyUid, planner, {
      titleUid: title.uid,
      edition: { name: "중복 배정", printingNo: 1 },
      items: [
        { documentTemplateUid: template.uid, documentName: "1장", assigneeUserUid: assignee.uid },
        { documentTemplateUid: template.uid, documentName: "2장", assigneeUserUid: assignee.uid },
      ],
    });
    expect(result.assignments).toHaveLength(1);
    expect(
      await prisma.roleAssignment.count({
        where: { editionUid: result.edition.uid, userUid: assignee.uid, role: "EDITOR" },
      }),
    ).toBe(1);
  });

  it("rejects a duplicate title name on the newTitle path with 422", async () => {
    const companyUid = await createCompany("init-duplicate");
    const name = `Duplicate Book ${randomUUID()}`;
    await prisma.title.create({ data: { companyUid, name } });
    const planner = await createMember(companyUid, "Planner");
    await grantCompanyPlanner(companyUid, planner.uid);
    const template = await createTemplate(companyUid, `Dup Tpl ${randomUUID()}`, {
      width: 210,
    });

    await expect(
      service.initialize(companyUid, planner, {
        newTitle: { name, publicationType: "BOOK" },
        edition: { name: "초판", printingNo: 1 },
        items: [{ documentTemplateUid: template.uid, documentName: "1장" }],
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
