import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { readDocumentTemplateContent } from "./template-content";

const companyUids: string[] = [];
const storagePaths: string[] = [];

const createCompany = async (label: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${label}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createMember = async (companyUid: string): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `tpl-content-${randomUUID()}`,
      password: "x",
      name: "Template Content User",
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
    mcpLimit: 0,
    isUse: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(storagePaths.map((path) => storage.delete(path)));
});

describe("readDocumentTemplateContent", () => {
  it("returns raw bytes and rejects inactive or foreign templates", async () => {
    const companyUid = await createCompany("tpl-content");
    const otherCompanyUid = await createCompany("tpl-content-other");
    const user = await createMember(companyUid);
    const content = Buffer.from(JSON.stringify({ width: 210, height: 297, pages: [] }));
    const uid = randomUUID();
    const storageUid = await storage.save(
      "dtp-doc-template",
      companyUid,
      uid,
      content,
      "json",
    );
    storagePaths.push(storageUid);
    await prisma.documentTemplate.create({
      data: {
        uid,
        companyUid,
        name: `Content ${randomUUID()}`,
        storageUid,
        isUse: true,
        createdUserUid: user.uid,
      },
    });

    const bytes = await readDocumentTemplateContent(companyUid, uid);
    expect(bytes.equals(content)).toBe(true);

    await prisma.documentTemplate.update({ where: { uid }, data: { isUse: false } });
    await expect(readDocumentTemplateContent(companyUid, uid)).rejects.toMatchObject({
      status: 422,
      code: ErrorCode.VALIDATION_ERROR,
    });

    await expect(
      readDocumentTemplateContent(otherCompanyUid, uid),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.SCOPE_MISMATCH });
    await expect(
      readDocumentTemplateContent(companyUid, randomUUID()),
    ).rejects.toMatchObject({ status: 404, code: ErrorCode.NOT_FOUND });
  });
});
