import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";

const companyUids: string[] = [];
let companyUid = "";
let titleUid = "";
let edition1Uid = "";
let edition2Uid = "";
let doc1Uid = "";
let doc1StorageUid = "";
let doc2Uid = "";
let agent: ReturnType<typeof request.agent>;

const password = "password-1234";

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Article Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const title = await prisma.title.create({ data: { companyUid, name: `Article Title ${randomUUID()}` } });
  titleUid = title.uid;

  const user = await prisma.user.create({
    data: {
      companyUid,
      loginId: `article-admin-${randomUUID()}`,
      password: await bcrypt.hash(password, 4),
      name: "Article Admin",
      companyRole: "OPERATOR",
    },
  });
  const app = createApp();
  agent = request.agent(app);
  const login = await agent.post("/auth/login").send({ loginId: user.loginId, password });
  expect(login.status).toBe(200);

  const e1 = await prisma.edition.create({
    data: { companyUid, titleUid, name: `Edition 1 ${randomUUID()}`, status: "DRAFT" },
  });
  const e2 = await prisma.edition.create({
    data: { companyUid, titleUid, name: `Edition 2 ${randomUUID()}`, status: "DRAFT" },
  });
  edition1Uid = e1.uid;
  edition2Uid = e2.uid;

  doc1Uid = randomUUID();
  doc1StorageUid = await storage.save("dtp-doc", companyUid, doc1Uid, Buffer.from("{}"), "json");
  await prisma.document.create({
    data: { uid: doc1Uid, companyUid, editionUid: edition1Uid, title: "Doc 1", storageUid: doc1StorageUid },
  });
  doc2Uid = randomUUID();
  const doc2StorageUid = await storage.save("dtp-doc", companyUid, doc2Uid, Buffer.from("{}"), "json");
  await prisma.document.create({
    data: { uid: doc2Uid, companyUid, editionUid: edition2Uid, title: "Doc 2", storageUid: doc2StorageUid },
  });
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("article module", () => {
  let articleUid = "";

  it("places an article and returns its body and placed version", async () => {
    const created = await agent.post("/articles").send({
      titleUid,
      name: "기사 1",
      body: "본문 텍스트",
    });
    expect(created.status).toBe(201);
    articleUid = created.body.data.uid as string;
    expect(created.body.data.version).toBe(1);

    const placed = await agent.post(`/articles/${articleUid}/place`).send({
      editionUid: edition1Uid,
      documentUid: doc1Uid,
      storyId: "story-1",
    });
    expect(placed.status).toBe(200);
    expect(placed.body.data).toEqual({ body: "본문 텍스트", placedVersionNo: 1 });

    const placement = await prisma.articlePlacement.findUnique({
      where: { documentUid_storyId: { documentUid: doc1Uid, storyId: "story-1" } },
    });
    expect(placement?.articleUid).toBe(articleUid);
    expect(placement?.placedVersionNo).toBe(1);

    const docContent = JSON.parse((await readFile(storage.getPath(doc1StorageUid))).toString("utf-8")) as unknown;
    expect(docContent).toEqual({});
  });

  it("marks placements outdated after the article is updated", async () => {
    const updated = await agent.patch(`/articles/${articleUid}`).send({ body: "수정 본문" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.version).toBe(2);

    const placements = await agent.get(`/articles/${articleUid}/placements`);
    expect(placements.status).toBe(200);
    expect(placements.body.data.items[0].isOutdated).toBe(true);
    expect(placements.body.data.items[0].placedVersionNo).toBe(1);
    expect(placements.body.data.items[0].currentVersionNo).toBe(2);
  });

  it("updates placedVersionNo on re-place", async () => {
    const replaced = await agent.post(`/articles/${articleUid}/place`).send({
      editionUid: edition1Uid,
      documentUid: doc1Uid,
      storyId: "story-1",
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.data.placedVersionNo).toBe(2);

    const placements = await agent.get(`/articles/${articleUid}/placements`);
    expect(placements.body.data.items).toHaveLength(1);
    expect(placements.body.data.items[0].placedVersionNo).toBe(2);
    expect(placements.body.data.items[0].isOutdated).toBe(false);
  });

  it("allows a PLANNER-only title member to list and read title articles", async () => {
    const created = await agent.post("/articles").send({
      titleUid,
      name: "Planner Article",
      body: "Planner body",
    });
    expect(created.status).toBe(201);
    const plannerArticleUid = created.body.data.uid as string;

    const planner = await prisma.user.create({
      data: {
        companyUid,
        loginId: `article-planner-${randomUUID()}`,
        password: await bcrypt.hash(password, 4),
        name: "Article Planner",
        companyRole: "MEMBER",
      },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid, role: "PLANNER" },
    });
    const plannerAgent = request.agent(createApp());
    const login = await plannerAgent.post("/auth/login").send({
      loginId: planner.loginId,
      password,
    });
    expect(login.status).toBe(200);

    const list = await plannerAgent.get(`/articles?titleUid=${titleUid}`);
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((item: { uid: string }) => item.uid)).toContain(
      plannerArticleUid,
    );
    const detail = await plannerAgent.get(`/articles/${plannerArticleUid}`);
    expect(detail.status).toBe(200);
    const placements = await plannerAgent.get(`/articles/${plannerArticleUid}/placements`);
    expect(placements.status).toBe(200);
  });

  it("rejects placing a document from another edition", async () => {
    const response = await agent.post(`/articles/${articleUid}/place`).send({
      editionUid: edition1Uid,
      documentUid: doc2Uid,
      storyId: "story-2",
    });
    expect(response.status).toBe(422);
    expect(
      await prisma.articlePlacement.findUnique({
        where: { documentUid_storyId: { documentUid: doc2Uid, storyId: "story-2" } },
      }),
    ).toBeNull();
  });
});
