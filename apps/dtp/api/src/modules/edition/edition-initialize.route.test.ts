import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { createApp } from "@/app";
import { storage } from "@/lib/storage";

const companyUids: string[] = [];
const templateStoragePaths: string[] = [];
const PASSWORD = "password-1234";

const createFixture = async (): Promise<{
  companyUid: string;
  titleUid: string;
  templateUid: string;
  plannerAgent: ReturnType<typeof request.agent>;
  editorAgent: ReturnType<typeof request.agent>;
}> => {
  const company = await prisma.company.create({
    data: { name: `init-route-${randomUUID()}` },
  });
  companyUids.push(company.uid);
  const title = await prisma.title.create({
    data: {
      companyUid: company.uid,
      name: `Route Title ${randomUUID()}`,
      publicationType: "BOOK",
    },
  });
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const plannerLoginId = `planner-${randomUUID()}`;
  const editorLoginId = `editor-${randomUUID()}`;
  const plannerRow = await prisma.user.create({
    data: {
      companyUid: company.uid,
      loginId: plannerLoginId,
      password: passwordHash,
      name: "Planner",
      companyRole: "MEMBER",
    },
  });
  const editorRow = await prisma.user.create({
    data: {
      companyUid: company.uid,
      loginId: editorLoginId,
      password: passwordHash,
      name: "Editor",
      companyRole: "MEMBER",
    },
  });
  await prisma.roleAssignment.createMany({
    data: [
      { companyUid: company.uid, userUid: plannerRow.uid, titleUid: title.uid, role: "PLANNER" },
      { companyUid: company.uid, userUid: editorRow.uid, titleUid: title.uid, role: "EDITOR" },
    ],
  });
  const templateUid = randomUUID();
  const storageUid = await storage.save(
    "dtp-doc-template",
    company.uid,
    templateUid,
    Buffer.from(JSON.stringify({ width: 152, height: 225 })),
    "json",
  );
  templateStoragePaths.push(storageUid);
  await prisma.documentTemplate.create({
    data: {
      uid: templateUid,
      companyUid: company.uid,
      name: `Tpl ${randomUUID()}`,
      storageUid,
      isUse: true,
    },
  });

  const app = createApp();
  const plannerAgent = request.agent(app);
  const editorAgent = request.agent(app);
  const plannerLogin = await plannerAgent
    .post("/auth/login")
    .send({ loginId: plannerLoginId, password: PASSWORD });
  const editorLogin = await editorAgent
    .post("/auth/login")
    .send({ loginId: editorLoginId, password: PASSWORD });
  expect(plannerLogin.status).toBe(200);
  expect(editorLogin.status).toBe(200);

  return {
    companyUid: company.uid,
    titleUid: title.uid,
    templateUid,
    plannerAgent,
    editorAgent,
  };
};

afterAll(async () => {
  const docs = await prisma.document.findMany({
    where: { companyUid: { in: companyUids } },
    select: { storageUid: true },
  });
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(
    [...templateStoragePaths, ...docs.map((doc) => doc.storageUid)].map((path) =>
      storage.delete(path),
    ),
  );
});

describe("POST /editions/initialize route", () => {
  it("returns 403 for EDITOR without PLANNER role", async () => {
    const fx = await createFixture();
    const res = await fx.editorAgent.post("/editions/initialize").send({
      titleUid: fx.titleUid,
      edition: { name: "무권한", printingNo: 1 },
      items: [{ documentTemplateUid: fx.templateUid, documentName: "1장" }],
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ ok: false, code: ErrorCode.ROLE_DENIED });
  });

  it("returns 422 when payload fails schema validation", async () => {
    const fx = await createFixture();
    const res = await fx.plannerAgent.post("/editions/initialize").send({
      titleUid: fx.titleUid,
      edition: { name: "빈 항목" },
      items: [],
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ ok: false, code: ErrorCode.VALIDATION_ERROR });
  });

  it("returns 422 when more than one item is marked as style source", async () => {
    const fx = await createFixture();
    const res = await fx.plannerAgent.post("/editions/initialize").send({
      titleUid: fx.titleUid,
      edition: { name: "스타일 소스 중복", printingNo: 1 },
      items: [
        { documentTemplateUid: fx.templateUid, documentName: "1장", isStyleSource: true },
        { documentTemplateUid: fx.templateUid, documentName: "2장", isStyleSource: true },
      ],
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ ok: false, code: ErrorCode.VALIDATION_ERROR });
  });

  it("returns 201 envelope on valid initialize request", async () => {
    const fx = await createFixture();
    const res = await fx.plannerAgent.post("/editions/initialize").send({
      titleUid: fx.titleUid,
      edition: { name: "초판", printingNo: 1 },
      items: [{ documentTemplateUid: fx.templateUid, documentName: "1장" }],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      ok: true,
      data: {
        edition: { titleUid: fx.titleUid, name: "초판", status: "DRAFT", forkReason: "NEW" },
        book: null,
        createdTitle: null,
      },
    });
    expect(res.body.data.documents).toHaveLength(1);
  });
});
