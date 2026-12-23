import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { createEditionSchema } from "@publix/dtp-dto";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { EditionService } from "./edition.service";

const companyUids: string[] = [];
const storagePaths: string[] = [];

let companyUid = "";
let titleUid = "";
let adminUid = "";
let sourceEditionUid = "";
let sourceDoc1Uid = "";
let sourceStorageUid1 = "";
let agent: ReturnType<typeof request.agent>;

const loginId = `edition-admin-${randomUUID()}`;
const password = "password-1234";

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Edition Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const title = await prisma.title.create({ data: { companyUid, name: `Edition Title ${randomUUID()}` } });
  titleUid = title.uid;
  const admin = await prisma.user.create({
    data: {
      companyUid,
      loginId,
      password: await bcrypt.hash(password, 4),
      name: "Edition Admin",
      companyRole: "OPERATOR",
    },
  });
  adminUid = admin.uid;

  const app = createApp();
  agent = request.agent(app);
  const login = await agent.post("/auth/login").send({ loginId, password });
  expect(login.status).toBe(200);

  const makeDoc = async (label: string, version: number): Promise<{ uid: string; storageUid: string }> => {
    const uid = randomUUID();
    const content = Buffer.from(JSON.stringify({ label, pages: [] }));
    const storageUid = await storage.save("dtp-doc", companyUid, uid, content, "json");
    storagePaths.push(storageUid);
    await prisma.document.create({
      data: {
        uid,
        companyUid,
        editionUid: sourceEditionUid,
        title: label,
        storageUid,
        version,
      },
    });
    return { uid, storageUid };
  };

  const source = await prisma.edition.create({
    data: {
      companyUid,
      titleUid,
      name: "Source Published Edition",
      status: "PUBLISHED",
      forkReason: "NEW",
    },
  });
  sourceEditionUid = source.uid;

  const doc1 = await makeDoc("Doc 1", 2);
  const doc2 = await makeDoc("Doc 2", 1);
  sourceDoc1Uid = doc1.uid;
  sourceStorageUid1 = doc1.storageUid;
  await prisma.document.update({
    where: { uid: doc1.uid },
    data: { isLock: true, lockUserUid: adminUid, lockExpiresAt: new Date(Date.now() + 60_000) },
  });

  const book = await prisma.book.create({
    data: {
      companyUid,
      editionUid: sourceEditionUid,
      name: "Book 1",
      styleSourceDocUid: doc1.uid,
      numberingOptions: { start: 1 },
    },
  });
  await prisma.bookDocument.createMany({
    data: [
      { bookUid: book.uid, documentUid: doc1.uid, sortOrder: 0 },
      { bookUid: book.uid, documentUid: doc2.uid, sortOrder: 1 },
    ],
  });

  const asset = await prisma.asset.create({
    data: { companyUid, name: "Asset 1", mimeType: "image/png" },
  });
  await prisma.assetVersion.create({
    data: {
      assetUid: asset.uid,
      versionNo: 1,
      origStorageUid: "orig/path",
      proxyStorageUid: "proxy/path",
      widthPx: 10,
      heightPx: 10,
      bytes: 10n,
      sha256: "a".repeat(64),
    },
  });
  await prisma.assetPlacement.createMany({
    data: [
      { companyUid, documentUid: doc1.uid, frameId: "frame-a", assetUid: asset.uid, placedVersionNo: 1 },
      { companyUid, documentUid: doc2.uid, frameId: "frame-b", assetUid: asset.uid, placedVersionNo: 1 },
    ],
  });

  const article = await prisma.article.create({
    data: { companyUid, titleUid, name: "Article 1", body: "Hello", version: 2 },
  });
  await prisma.articlePlacement.create({
    data: {
      companyUid,
      editionUid: sourceEditionUid,
      documentUid: doc1.uid,
      storyId: "story-1",
      articleUid: article.uid,
      placedVersionNo: 2,
    },
  });
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(storagePaths.map((path) => storage.delete(path)));
});

describe("edition module", () => {
  it("allows a PLANNER-only title member to list editions by titleUid", async () => {
    const planner = await prisma.user.create({
      data: {
        companyUid,
        loginId: `edition-planner-${randomUUID()}`,
        password: await bcrypt.hash(password, 4),
        name: "Edition Planner",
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
    const list = await plannerAgent.get(`/editions?titleUid=${titleUid}`);
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((item: { uid: string }) => item.uid)).toContain(
      sourceEditionUid,
    );
  });

  it("rejects magazine fields on BOOK and creates a DRAFT edition", async () => {
    expect(
      createEditionSchema.safeParse({
        titleUid,
        publicationType: "BOOK",
        name: "Invalid Book",
        printingNo: 1,
        issueNo: 3,
      }).success,
    ).toBe(false);

    const response = await agent.post("/editions").send({
      titleUid,
      publicationType: "BOOK",
      name: "BOOK Edition",
      printingNo: 1,
    });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("DRAFT");
    expect(response.body.data.forkReason).toBe("NEW");
    expect(response.body.data.parentEditionUid).toBeNull();
    expect(response.body.data.printingNo).toBe(1);
  });

  it("walks DRAFT → IN_REVIEW → APPROVED → PUBLISHED with audit rows and rejects direct DRAFT → PUBLISHED", async () => {
    const created = await agent.post("/editions").send({
      titleUid,
      publicationType: "BOOK",
      name: `Status Edition ${randomUUID()}`,
      printingNo: 1,
    });
    const editionUid = created.body.data.uid as string;

    for (const to of ["IN_REVIEW", "APPROVED", "PUBLISHED"]) {
      const step = await agent.patch(`/editions/${editionUid}/status`).send({ to });
      expect(step.status).toBe(200);
      expect(step.body.data.status).toBe(to);
    }

    const auditRows = await prisma.log.findMany({
      where: { entityUid: editionUid, action: "STATUS_CHANGE" },
    });
    expect(auditRows).toHaveLength(3);

    const draft = await agent.post("/editions").send({
      titleUid,
      publicationType: "BOOK",
      name: `Direct Publish ${randomUUID()}`,
      printingNo: 1,
    });
    const direct = await agent.patch(`/editions/${draft.body.data.uid}/status`).send({ to: "PUBLISHED" });
    expect(direct.status).toBe(409);
    expect(direct.body.code).toBe(ErrorCode.EDITION_STATUS_CONFLICT);
  });

  it("rejects PATCH on a PUBLISHED edition with EDITION_IMMUTABLE even for OPERATOR", async () => {
    const response = await agent.patch(`/editions/${sourceEditionUid}`).send({ name: "Renamed" });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe(ErrorCode.EDITION_IMMUTABLE);
  });

  it("allows forking an ARCHIVED edition into a new DRAFT edition", async () => {
    const archived = await prisma.edition.create({
      data: {
        companyUid,
        titleUid,
        name: `Archived Fork Source ${randomUUID()}`,
        status: "ARCHIVED",
      },
    });
    const response = await agent.post(`/editions/${archived.uid}/fork`).send({
      forkReason: "REPRINT",
      name: "아카이브 복제판",
    });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("DRAFT");
    expect(response.body.data.parentEditionUid).toBe(archived.uid);
    expect(response.body.data.forkReason).toBe("REPRINT");
  });

  it("forks a PUBLISHED edition preserving content, book composition, and placements while keeping the source intact", async () => {
    const sourceDocsBefore = await prisma.document.findMany({
      where: { editionUid: sourceEditionUid },
      orderBy: { title: "asc" },
    });
    const assetVersionCountBefore = await prisma.assetVersion.count({ where: { asset: { companyUid } } });

    const response = await agent.post(`/editions/${sourceEditionUid}/fork`).send({
      forkReason: "REVISION",
      name: "개정판",
    });
    expect(response.status).toBe(201);
    const newEditionUid = response.body.data.uid as string;
    expect(response.body.data.status).toBe("DRAFT");
    expect(response.body.data.parentEditionUid).toBe(sourceEditionUid);
    expect(response.body.data.forkReason).toBe("REVISION");

    const newDocs = await prisma.document.findMany({
      where: { editionUid: newEditionUid },
      orderBy: { title: "asc" },
    });
    expect(newDocs).toHaveLength(2);
    for (const newDoc of newDocs) {
      expect(newDoc.version).toBe(1);
      expect(newDoc.isLock).toBe(false);
      expect(newDoc.lockUserUid).toBeNull();
      expect(newDoc.lockExpiresAt).toBeNull();
      const sourceDoc = sourceDocsBefore.find((doc) => doc.title === newDoc.title);
      expect(sourceDoc).toBeDefined();
      const newBytes = await readFile(storage.getPath(newDoc.storageUid));
      const sourceBytes = await readFile(storage.getPath(sourceDoc!.storageUid));
      expect(newBytes.equals(sourceBytes)).toBe(true);
      storagePaths.push(newDoc.storageUid);
    }

    const newBook = await prisma.book.findFirst({
      where: { editionUid: newEditionUid },
      include: { documents: true },
    });
    expect(newBook).not.toBeNull();
    expect(newBook!.documents).toHaveLength(2);
    const newDocUids = newDocs.map((doc) => doc.uid);
    expect(newBook!.documents.every((bd) => newDocUids.includes(bd.documentUid))).toBe(true);
    expect(newDocUids).toContain(newBook!.styleSourceDocUid);

    const placements = await prisma.assetPlacement.findMany({
      where: { documentUid: { in: newDocUids } },
    });
    expect(placements).toHaveLength(2);
    expect(placements.map((p) => p.frameId).sort()).toEqual(["frame-a", "frame-b"]);
    expect(placements.every((p) => p.placedVersionNo === 1)).toBe(true);

    const articlePlacements = await prisma.articlePlacement.findMany({
      where: { editionUid: newEditionUid },
    });
    expect(articlePlacements).toHaveLength(1);
    expect(articlePlacements[0]?.placedVersionNo).toBe(2);

    const sourceDocAfter = await prisma.document.findUnique({ where: { uid: sourceDoc1Uid } });
    expect(sourceDocAfter?.version).toBe(2);
    expect(sourceDocAfter?.isLock).toBe(true);
    expect(sourceDocAfter?.lockUserUid).toBe(adminUid);
    const sourceBytesAfter = await readFile(storage.getPath(sourceStorageUid1));
    expect(sourceBytesAfter.length).toBeGreaterThan(0);
    expect(await prisma.assetVersion.count({ where: { asset: { companyUid } } })).toBe(assetVersionCountBefore);

    const forkLog = await prisma.log.findFirst({
      where: { entityUid: newEditionUid, action: "FORK" },
    });
    expect(forkLog).not.toBeNull();
  });

  it("rejects fork from a DRAFT source with FORK_SOURCE_INVALID", async () => {
    const draft = await agent.post("/editions").send({
      titleUid,
      publicationType: "BOOK",
      name: `Draft Fork ${randomUUID()}`,
      printingNo: 1,
    });
    const response = await agent.post(`/editions/${draft.body.data.uid}/fork`).send({
      forkReason: "REPRINT",
      name: "Reprint",
    });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe(ErrorCode.FORK_SOURCE_INVALID);
  });

  it("gates edition creation on PLANNER instead of EDITOR", async () => {
    const makeMember = async (): Promise<AuthUserEntity> => {
      const row = await prisma.user.create({
        data: {
          companyUid,
          loginId: `member-${randomUUID()}`,
          password: "x",
          name: "Member",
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
        companyName: "Test Company",
        deptName: null,
        companyRole: "MEMBER",
        mcpLimit: 0,
        isUse: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    };
    const editor = await makeMember();
    const titlePlanner = await makeMember();
    const companyPlanner = await makeMember();
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: editor.uid, titleUid, role: "EDITOR", effect: "ALLOW" },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: titlePlanner.uid, titleUid, role: "PLANNER", effect: "ALLOW" },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: companyPlanner.uid, role: "PLANNER", effect: "ALLOW" },
    });
    const service = new EditionService();

    await expect(
      service.create(companyUid, editor, {
        titleUid,
        publicationType: "BOOK",
        name: `Editor Denied ${randomUUID()}`,
      }),
    ).rejects.toMatchObject({ status: 403, code: ErrorCode.ROLE_DENIED });

    await expect(
      service.create(companyUid, titlePlanner, {
        titleUid,
        publicationType: "BOOK",
        name: `Title Planner ${randomUUID()}`,
      }),
    ).resolves.toMatchObject({ status: "DRAFT" });

    await expect(
      service.create(companyUid, companyPlanner, {
        titleUid,
        publicationType: "BOOK",
        name: `Company Planner ${randomUUID()}`,
      }),
    ).resolves.toMatchObject({ status: "DRAFT" });
  });
});
