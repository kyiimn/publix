import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, type EditionStatus } from "@publix/dtp-db";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";

const companyUids: string[] = [];
let companyUid = "";
let titleUid = "";
let adminUid = "";
let editorUid = "";
let adminAgent: ReturnType<typeof request.agent>;
let editorAgent: ReturnType<typeof request.agent>;
let deniedAgent: ReturnType<typeof request.agent>;

const password = "password-1234";

const makeUser = async (
  company: string,
  loginId: string,
  name: string,
): Promise<{ uid: string; loginId: string }> => {
  const row = await prisma.user.create({
    data: {
      companyUid: company,
      loginId,
      password: await bcrypt.hash(password, 4),
      name,
      companyRole: "MEMBER",
    },
  });
  return { uid: row.uid, loginId: row.loginId };
};

const loginAgent = async (loginId: string): Promise<ReturnType<typeof request.agent>> => {
  const agent = request.agent(createApp());
  const response = await agent.post("/auth/login").send({ loginId, password });
  expect(response.status).toBe(200);
  return agent;
};

const createEdition = async (status: EditionStatus = "DRAFT"): Promise<string> => {
  const row = await prisma.edition.create({
    data: { companyUid, titleUid, name: `Book Edition ${randomUUID()}`, status },
  });
  return row.uid;
};

const createBook = async (editionUid: string, name = "테스트 북"): Promise<string> => {
  const response = await adminAgent.post("/books").send({ editionUid, name });
  expect(response.status).toBe(201);
  return response.body.data.uid as string;
};

const createSeededDoc = async (
  editionUid: string,
  label: string,
  content: unknown = {},
): Promise<{ uid: string; storageUid: string }> => {
  const uid = randomUUID();
  const storageUid = await storage.save(
    "dtp-doc",
    companyUid,
    uid,
    Buffer.from(JSON.stringify(content)),
    "json",
  );
  await prisma.document.create({
    data: { uid, companyUid, editionUid, title: label, storageUid, version: 1 },
  });
  return { uid, storageUid };
};

const addDocToBook = async (bookUid: string, documentUid: string): Promise<void> => {
  const response = await adminAgent
    .post(`/books/${bookUid}/documents`)
    .send({ documentUid });
  expect(response.status).toBe(201);
};

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Book Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const title = await prisma.title.create({ data: { companyUid, name: `Book Title ${randomUUID()}` } });
  titleUid = title.uid;

  const admin = await makeUser(companyUid, `book-admin-${randomUUID()}`, "book-admin");
  adminUid = admin.uid;
  await prisma.user.update({ where: { uid: adminUid }, data: { companyRole: "ADMIN" } });
  const editor = await makeUser(companyUid, `book-editor-${randomUUID()}`, "book-editor");
  editorUid = editor.uid;
  const denied = await makeUser(companyUid, `book-denied-${randomUUID()}`, "book-denied");

  await prisma.roleAssignment.createMany({
    data: [
      { companyUid, userUid: editorUid, titleUid, role: "EDITOR", effect: "ALLOW" },
      { companyUid, userUid: denied.uid, titleUid, role: "EDITOR", effect: "ALLOW" },
      { companyUid, userUid: denied.uid, titleUid, role: "EDITOR", effect: "DENY" },
    ],
  });

  adminAgent = await loginAgent(admin.loginId);
  editorAgent = await loginAgent(editor.loginId);
  deniedAgent = await loginAgent(denied.loginId);
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("book module", () => {
  it("creates/lists/gets books and enforces company isolation and role DENY", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "격리 테스트 북");

    const list = await adminAgent.get("/books").query({ editionUid });
    expect(list.status).toBe(200);
    expect(list.body.data.items.some((item: { uid: string }) => item.uid === bookUid)).toBe(true);

    const createdDoc = await adminAgent
      .post(`/books/${bookUid}/documents`)
      .send({ title: "새 문서" });
    expect(createdDoc.status).toBe(201);
    expect(createdDoc.body.data.documentUid).toBeTruthy();

    const existing = await createSeededDoc(editionUid, "기존 문서");
    await addDocToBook(bookUid, existing.uid);

    const detail = await editorAgent.get(`/books/${bookUid}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.documents).toHaveLength(2);

    const denied = await deniedAgent.get(`/books/${bookUid}`);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("ROLE_DENIED");

    // 타 업체 북 접근은 404, 타 업체 발행단위로의 북 생성도 404
    const otherCompany = await prisma.company.create({ data: { name: `Other ${randomUUID()}` } });
    companyUids.push(otherCompany.uid);
    const otherTitle = await prisma.title.create({
      data: { companyUid: otherCompany.uid, name: `Other Title ${randomUUID()}` },
    });
    const otherEdition = await prisma.edition.create({
      data: { companyUid: otherCompany.uid, titleUid: otherTitle.uid, name: `Other Ed ${randomUUID()}` },
    });
    const otherBook = await prisma.book.create({
      data: { companyUid: otherCompany.uid, editionUid: otherEdition.uid, name: "Other Book" },
    });
    const crossGet = await adminAgent.get(`/books/${otherBook.uid}`);
    expect(crossGet.status).toBe(404);
    const crossCreate = await adminAgent
      .post("/books")
      .send({ editionUid: otherEdition.uid, name: "Cross Book" });
    expect(crossCreate.status).toBe(404);
  });

  it("PATCH /books/:uid enforces optimistic version", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "버전 테스트");

    const updated = await adminAgent.patch(`/books/${bookUid}`).send({
      name: "수정된 북",
      version: 1,
      numberingOptions: { pageOrder: "continue-on-next-odd", insertBlankPage: true },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe("수정된 북");
    expect(updated.body.data.version).toBe(2);
    expect(updated.body.data.numberingOptions).toEqual({
      pageOrder: "continue-on-next-odd",
      insertBlankPage: true,
    });

    const stale = await adminAgent.patch(`/books/${bookUid}`).send({
      name: "스테일",
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
  });

  it("reorder persists exact order via 2-phase negative offsets without unique collisions", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "재정렬");
    const docs = await Promise.all([
      createSeededDoc(editionUid, "D1"),
      createSeededDoc(editionUid, "D2"),
      createSeededDoc(editionUid, "D3"),
    ]);
    for (const doc of docs) await addDocToBook(bookUid, doc.uid);

    const reversed = docs.map((doc) => doc.uid).reverse();
    const reordered = await adminAgent
      .patch(`/books/${bookUid}/documents/reorder`)
      .send({ orderedDocUids: reversed });
    expect(reordered.status).toBe(200);
    expect(
      reordered.body.data.documents.map((d: { documentUid: string }) => d.documentUid),
    ).toEqual(reversed);
    expect(
      reordered.body.data.documents.map((d: { sortOrder: number }) => d.sortOrder),
    ).toEqual([0, 1, 2]);

    const invalid = await adminAgent
      .patch(`/books/${bookUid}/documents/reorder`)
      .send({ orderedDocUids: [docs[0]!.uid] });
    expect(invalid.status).toBe(422);
  });

  it("batchUpdate saves atomically and rolls back on lock/version conflict", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "배치");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);

    const ok = await adminAgent.post(`/books/${bookUid}/batch-update`).send({
      documents: [
        { documentUid: docA.uid, data: { pages: [{ id: "pa" }] }, baseVersion: 1 },
        { documentUid: docB.uid, data: { pages: [{ id: "pb" }] }, baseVersion: 1 },
      ],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.documents).toEqual([
      { documentUid: docA.uid, version: 2 },
      { documentUid: docB.uid, version: 2 },
    ]);
    const savedA = await prisma.document.findUniqueOrThrow({ where: { uid: docA.uid } });
    const savedB = await prisma.document.findUniqueOrThrow({ where: { uid: docB.uid } });
    expect(JSON.parse((await storage.read(savedA.storageUid)).toString("utf-8"))).toEqual({
      pages: [{ id: "pa" }],
    });
    expect(JSON.parse((await storage.read(savedB.storageUid)).toString("utf-8"))).toEqual({
      pages: [{ id: "pb" }],
    });

    // 다른 사용자의 유효 잠금이 걸린 문서 → 전체 롤백 + conflicts 반환
    const lockRes = await editorAgent.post(`/documents/${docB.uid}/lock`);
    expect(lockRes.status).toBe(200);
    const conflict = await adminAgent.post(`/books/${bookUid}/batch-update`).send({
      documents: [
        { documentUid: docA.uid, data: { pages: [{ id: "pa-new" }] }, baseVersion: 2 },
        { documentUid: docB.uid, data: { pages: [{ id: "pb-new" }] }, baseVersion: 2 },
      ],
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("BOOK_BATCH_CONFLICT");
    expect(conflict.body.conflicts).toEqual([docB.uid]);
    const unchangedA = await prisma.document.findUniqueOrThrow({ where: { uid: docA.uid } });
    expect(unchangedA.version).toBe(2);

    // 잠금 좀비(만료)는 탈취 허용 — 배치 성공
    await prisma.document.update({
      where: { uid: docB.uid },
      data: { lockExpiresAt: new Date(Date.now() - 60_000) },
    });
    const afterExpiry = await adminAgent.post(`/books/${bookUid}/batch-update`).send({
      documents: [
        { documentUid: docA.uid, data: { pages: [{ id: "pa-new" }] }, baseVersion: 2 },
        { documentUid: docB.uid, data: { pages: [{ id: "pb-new" }] }, baseVersion: 2 },
      ],
    });
    expect(afterExpiry.status).toBe(200);

    // 버전 충돌 → 전체 롤백
    const versionConflict = await adminAgent.post(`/books/${bookUid}/batch-update`).send({
      documents: [
        { documentUid: docA.uid, data: { pages: [{ id: "x" }] }, baseVersion: 3 },
        { documentUid: docB.uid, data: { pages: [{ id: "y" }] }, baseVersion: 2 },
      ],
    });
    expect(versionConflict.status).toBe(409);
    expect(versionConflict.body.code).toBe("BOOK_BATCH_CONFLICT");
    expect(versionConflict.body.conflicts).toEqual([docB.uid]);
    const rolledBackA = await prisma.document.findUniqueOrThrow({ where: { uid: docA.uid } });
    expect(rolledBackA.version).toBe(3);
  });

  it("deleteDocument auto-heals the style source document to the first remaining document", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "스타일 소스 치유");
    const doc1 = await createSeededDoc(editionUid, "D1");
    const doc2 = await createSeededDoc(editionUid, "D2");
    await addDocToBook(bookUid, doc1.uid);
    await addDocToBook(bookUid, doc2.uid);

    const before = await adminAgent.get(`/books/${bookUid}`);
    expect(before.status).toBe(200);
    const patched = await adminAgent.patch(`/books/${bookUid}`).send({
      version: before.body.data.version as number,
      styleSourceDocUid: doc1.uid,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.styleSourceDocUid).toBe(doc1.uid);

    const removed = await adminAgent.delete(`/books/${bookUid}/documents/${doc1.uid}`);
    expect(removed.status).toBe(204);
    const healed = await adminAgent.get(`/books/${bookUid}`);
    expect(healed.body.data.styleSourceDocUid).toBe(doc2.uid);
    expect(healed.body.data.documents.map((d: { documentUid: string }) => d.documentUid)).toEqual([
      doc2.uid,
    ]);
  });

  it("exportPdf queues a BOOK OutputJob and returns 202 only for APPROVED/PUBLISHED", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "출력");

    const draft = await adminAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(draft.status).toBe(409);
    expect(draft.body.code).toBe("EDITION_STATUS_CONFLICT");

    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });
    const forbidden = await editorAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe("ROLE_DENIED");

    const response = await adminAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(response.status).toBe(202);
    expect(response.body.data.status).toBe("QUEUED");
    const jobUid = response.body.data.jobUid as string;
    const job = await prisma.outputJob.findUnique({ where: { uid: jobUid } });
    expect(job?.status).toBe("QUEUED");
    expect(job?.targetType).toBe("BOOK");
    expect(job?.bookUid).toBe(bookUid);
    expect(job?.pdfStorageUid).toBeNull();
    expect(job?.createdUserUid).toBe(adminUid);
    const audit = await prisma.log.findFirst({ where: { entityUid: jobUid, action: "EXPORT" } });
    expect(audit).not.toBeNull();

    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "PUBLISHED" } });
    const rerun = await adminAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(rerun.status).toBe(202);
  });

  it("rejects book write endpoints on PUBLISHED editions with 409 EDITION_IMMUTABLE", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "불변 북");
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "PUBLISHED" } });

    const patchBook = await adminAgent.patch(`/books/${bookUid}`).send({ version: 1, name: "변경" });
    expect(patchBook.status).toBe(409);
    expect(patchBook.body.code).toBe("EDITION_IMMUTABLE");

    const addDoc = await adminAgent.post(`/books/${bookUid}/documents`).send({ title: "새 문서" });
    expect(addDoc.status).toBe(409);
    expect(addDoc.body.code).toBe("EDITION_IMMUTABLE");
  });
});
