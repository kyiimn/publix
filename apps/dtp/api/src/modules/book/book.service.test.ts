import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, type EditionStatus } from "@publix/dtp-db";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";

const companyUids: string[] = [];
const templateStoragePaths: string[] = [];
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
  await prisma.user.update({ where: { uid: adminUid }, data: { companyRole: "OPERATOR" } });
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

const createDocumentTemplate = async (
  bytes: Buffer,
): Promise<{ uid: string; bytes: Buffer }> => {
  const uid = randomUUID();
  const storageUid = await storage.save("dtp-doc-template", companyUid, uid, bytes, "json");
  templateStoragePaths.push(storageUid);
  await prisma.documentTemplate.create({
    data: { uid, companyUid, name: `Book Tpl ${uid}`, storageUid, isUse: true },
  });
  return { uid, bytes };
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

describe("book module", () => {
  it("creates/lists/gets books and enforces company isolation and role DENY", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "격리 테스트 북");

    const list = await adminAgent.get("/books").query({ editionUid });
    expect(list.status).toBe(200);
    expect(list.body.data.items.some((item: { uid: string }) => item.uid === bookUid)).toBe(true);
    const listedBook = list.body.data.items.find((item: { uid: string }) => item.uid === bookUid);
    expect(listedBook.sourceCompositionUid).toBeNull();

    const template = await createDocumentTemplate(
      Buffer.from(JSON.stringify({ width: 210, height: 297, pages: [] })),
    );
    const createdDoc = await adminAgent
      .post(`/books/${bookUid}/documents`)
      .send({ title: "새 문서", documentTemplateUid: template.uid });
    expect(createdDoc.status).toBe(201);
    expect(createdDoc.body.data.documentUid).toBeTruthy();
    expect(createdDoc.body.data.sourceSlotUid).toBeNull();

    const existing = await createSeededDoc(editionUid, "기존 문서");
    await addDocToBook(bookUid, existing.uid);

    const detail = await editorAgent.get(`/books/${bookUid}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.documents).toHaveLength(2);
    expect(detail.body.data.sourceCompositionUid).toBeNull();
    expect(detail.body.data.documents[0].sourceSlotUid).toBeNull();
    expect(detail.body.data.documents[0].expectedPages).toBeNull();
    expect(typeof detail.body.data.documents[0].documentContentUpdatedAt).toBe("string");
    expect(typeof detail.body.data.documents[0].numberingRefreshedAt).toBe("string");

    const denied = await deniedAgent.get(`/books/${bookUid}`);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("ROLE_DENIED");

    // 타 업체 북 접근은 404, 타 업체 발행본으로의 북 생성도 404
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

  it("PATCH /books/:uid/documents/:docUid saves cached seeds and clears them with null", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "시드 북");
    const seeded = await createSeededDoc(editionUid, "시드 문서");
    await addDocToBook(bookUid, seeded.uid);

    const seeds = {
      cachedListSeeds: {
        ol: { counters: [2, 1], levelTypes: ["decimal", "lower-alpha"], prevLevel: 1 },
      },
      cachedNoteSeeds: { footnote: 4, endnote: 2 },
    };
    const patched = await adminAgent
      .patch(`/books/${bookUid}/documents/${seeded.uid}`)
      .send(seeds);
    expect(patched.status).toBe(200);
    expect(patched.body.data.cachedListSeeds).toEqual(seeds.cachedListSeeds);
    expect(patched.body.data.cachedNoteSeeds).toEqual(seeds.cachedNoteSeeds);

    const detail = await adminAgent.get(`/books/${bookUid}`);
    expect(detail.body.data.documents[0].cachedListSeeds).toEqual(seeds.cachedListSeeds);
    expect(detail.body.data.documents[0].cachedNoteSeeds).toEqual(seeds.cachedNoteSeeds);

    const audit = await prisma.log.findFirst({
      where: { entityUid: seeded.uid, action: "UPDATE", entityType: "BookDocument" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject(seeds);

    const cleared = await adminAgent
      .patch(`/books/${bookUid}/documents/${seeded.uid}`)
      .send({ cachedListSeeds: null, cachedNoteSeeds: null });
    expect(cleared.status).toBe(200);
    expect("cachedListSeeds" in cleared.body.data).toBe(false);
    expect("cachedNoteSeeds" in cleared.body.data).toBe(false);
    const stored = await prisma.bookDocument.findFirstOrThrow({
      where: { bookUid, documentUid: seeded.uid },
    });
    expect(stored.cachedListSeeds).toBeNull();
    expect(stored.cachedNoteSeeds).toBeNull();
  });

  it("persists expectedPages on add and updates/clears it via PATCH", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "예정 쪽수 북");
    const seeded = await createSeededDoc(editionUid, "예정 문서");

    const added = await adminAgent
      .post(`/books/${bookUid}/documents`)
      .send({ documentUid: seeded.uid, expectedPages: 12 });
    expect(added.status).toBe(201);
    expect(added.body.data.expectedPages).toBe(12);

    const detail = await adminAgent.get(`/books/${bookUid}`);
    expect(detail.body.data.documents[0].expectedPages).toBe(12);

    const updated = await adminAgent
      .patch(`/books/${bookUid}/documents/${seeded.uid}`)
      .send({ expectedPages: 20 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.expectedPages).toBe(20);

    const cleared = await adminAgent
      .patch(`/books/${bookUid}/documents/${seeded.uid}`)
      .send({ expectedPages: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.expectedPages).toBeNull();
    const stored = await prisma.bookDocument.findFirstOrThrow({
      where: { bookUid, documentUid: seeded.uid },
      select: { expectedPages: true },
    });
    expect(stored.expectedPages).toBeNull();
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

    const firstDocUid = docs[0]?.uid;
    expect(firstDocUid).toBeDefined();
    const invalid = await adminAgent
      .patch(`/books/${bookUid}/documents/reorder`)
      .send({ orderedDocUids: [firstDocUid] });
    expect(invalid.status).toBe(422);
  });

  it("markNumberingRefreshed updates baselines and book version", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "번호 갱신 마킹");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);

    // 결정적 기준선: 기준선을 epoch로 되돌려, 마킹 시각(new Date())이 반드시 그보다 크도록 한다.
    await prisma.bookDocument.updateMany({
      where: { bookUid },
      data: { numberingRefreshedAt: new Date(0) },
    });
    const before = await adminAgent.get(`/books/${bookUid}`);
    expect(before.status).toBe(200);
    const docsBefore = before.body.data.documents as Array<{
      documentUid: string;
      numberingRefreshedAt: string;
      version: number;
    }>;
    const baselineA = Date.parse(docsBefore.find((d) => d.documentUid === docA.uid)!.numberingRefreshedAt);
    const baselineB = Date.parse(docsBefore.find((d) => d.documentUid === docB.uid)!.numberingRefreshedAt);
    const versionBefore = before.body.data.version as number;

    const saved = await adminAgent
      .put(`/documents/${docA.uid}/content`)
      .send({ data: { pages: [] }, baseVersion: 1 });
    expect(saved.status).toBe(200);
    expect(saved.body.data.version).toBe(2);

    const marked = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({
        documents: [
          { documentUid: docA.uid, version: 2 },
          { documentUid: docB.uid, version: 1 },
        ],
      });
    expect(marked.status).toBe(200);
    const docsAfter = marked.body.data.documents as Array<{
      documentUid: string;
      numberingRefreshedAt: string;
    }>;
    expect(
      Date.parse(docsAfter.find((d) => d.documentUid === docA.uid)!.numberingRefreshedAt),
    ).toBeGreaterThan(baselineA);
    expect(
      Date.parse(docsAfter.find((d) => d.documentUid === docB.uid)!.numberingRefreshedAt),
    ).toBeGreaterThan(baselineB);

    const afterGet = await adminAgent.get(`/books/${bookUid}`);
    expect(afterGet.body.data.version).toBe(versionBefore + 1);

    const outsider = await createSeededDoc(editionUid, "북 미소속");
    const nonMember = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({ documents: [{ documentUid: outsider.uid, version: 1 }] });
    expect(nonMember.status).toBe(422);
    expect(nonMember.body.code).toBe("VALIDATION_ERROR");

    const duplicate = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({
        documents: [
          { documentUid: docA.uid, version: 1 },
          { documentUid: docA.uid, version: 2 },
        ],
      });
    expect(duplicate.status).toBe(422);

    const empty = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({ documents: [] });
    expect(empty.status).toBe(422);

    const denied = await deniedAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({ documents: [{ documentUid: docA.uid, version: 1 }] });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("ROLE_DENIED");
  });

  it("markNumberingRefreshed skips documents saved after the read version", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "버전 불일치 스킵");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);

    // 결정적 기준선: epoch로 되돌린다. 건너뛴 문서의 기준선은 0 그대로, 갱신 문서는 now(>0)가 된다.
    await prisma.bookDocument.updateMany({
      where: { bookUid },
      data: { numberingRefreshedAt: new Date(0) },
    });
    const before = await adminAgent.get(`/books/${bookUid}`);
    const docsBefore = before.body.data.documents as Array<{
      documentUid: string;
      numberingRefreshedAt: string;
    }>;
    const baselineA = Date.parse(docsBefore.find((d) => d.documentUid === docA.uid)!.numberingRefreshedAt);
    const baselineB = Date.parse(docsBefore.find((d) => d.documentUid === docB.uid)!.numberingRefreshedAt);

    const saved = await adminAgent
      .put(`/documents/${docA.uid}/content`)
      .send({ data: { pages: [] }, baseVersion: 1 });
    expect(saved.status).toBe(200);

    const marked = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({
        documents: [
          { documentUid: docA.uid, version: 1 },
          { documentUid: docB.uid, version: 1 },
        ],
      });
    expect(marked.status).toBe(200);
    const docsAfter = marked.body.data.documents as Array<{
      documentUid: string;
      numberingRefreshedAt: string;
      documentContentUpdatedAt: string;
    }>;
    const afterA = docsAfter.find((d) => d.documentUid === docA.uid)!;
    expect(Date.parse(afterA.numberingRefreshedAt)).toBe(baselineA);
    expect(Date.parse(afterA.documentContentUpdatedAt)).toBeGreaterThan(
      Date.parse(afterA.numberingRefreshedAt),
    );
    const afterB = docsAfter.find((d) => d.documentUid === docB.uid)!;
    expect(Date.parse(afterB.numberingRefreshedAt)).toBeGreaterThan(baselineB);

    // B도 저장해 두 문서 모두 버전이 맞지 않으면 book.version은 오르지 않는다.
    const savedB = await adminAgent
      .put(`/documents/${docB.uid}/content`)
      .send({ data: { pages: [] }, baseVersion: 1 });
    expect(savedB.status).toBe(200);
    const beforeNoop = await adminAgent.get(`/books/${bookUid}`);
    const versionBeforeNoop = beforeNoop.body.data.version as number;
    const noop = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({
        documents: [
          { documentUid: docA.uid, version: 1 },
          { documentUid: docB.uid, version: 1 },
        ],
      });
    expect(noop.status).toBe(200);
    const afterNoop = await adminAgent.get(`/books/${bookUid}`);
    expect(afterNoop.body.data.version).toBe(versionBeforeNoop);
  });

  it("markNumberingRefreshed rejects non-editable editions", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "발행본 마킹 거부");
    const doc = await createSeededDoc(editionUid, "A");
    await addDocToBook(bookUid, doc.uid);
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });

    const response = await adminAgent
      .patch(`/books/${bookUid}/documents/numbering-refreshed`)
      .send({ documents: [{ documentUid: doc.uid, version: 1 }] });
    expect(response.status).toBe(409);
  });

  it("reorder and document metadata PATCH preserve contentSavedAt and numberingRefreshedAt", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "배지 기준선 보존");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);

    // 결정적 기준선: A는 modified(contentSavedAt > numberingRefreshedAt), B는 epoch 동일.
    const savedAtA = new Date(1_000);
    const refreshedAt = new Date(0);
    await prisma.document.update({
      where: { uid: docA.uid },
      data: { contentSavedAt: savedAtA },
    });
    await prisma.document.update({
      where: { uid: docB.uid },
      data: { contentSavedAt: refreshedAt },
    });
    await prisma.bookDocument.updateMany({
      where: { bookUid },
      data: { numberingRefreshedAt: refreshedAt },
    });

    const reordered = await adminAgent
      .patch(`/books/${bookUid}/documents/reorder`)
      .send({ orderedDocUids: [docB.uid, docA.uid] });
    expect(reordered.status).toBe(200);
    const afterReorder = reordered.body.data.documents as Array<{
      documentUid: string;
      documentContentUpdatedAt: string;
      numberingRefreshedAt: string;
    }>;
    const reorderedA = afterReorder.find((d) => d.documentUid === docA.uid);
    const reorderedB = afterReorder.find((d) => d.documentUid === docB.uid);
    expect(reorderedA).toBeDefined();
    expect(reorderedB).toBeDefined();
    expect(Date.parse(reorderedA!.documentContentUpdatedAt)).toBe(savedAtA.getTime());
    expect(Date.parse(reorderedA!.numberingRefreshedAt)).toBe(refreshedAt.getTime());
    expect(Date.parse(reorderedB!.documentContentUpdatedAt)).toBe(refreshedAt.getTime());
    expect(Date.parse(reorderedB!.numberingRefreshedAt)).toBe(refreshedAt.getTime());

    const patched = await adminAgent
      .patch(`/books/${bookUid}/documents/${docA.uid}`)
      .send({
        title: "A 제목 변경",
        numberingOverride: { chapterMode: "start-at", startChapterNumber: 3 },
      });
    expect(patched.status).toBe(200);
    expect(Date.parse(patched.body.data.documentContentUpdatedAt)).toBe(savedAtA.getTime());
    expect(Date.parse(patched.body.data.numberingRefreshedAt)).toBe(refreshedAt.getTime());
  });

  it("batchUpdate saves atomically and rolls back on lock/version conflict", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "배치");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);

    // 결정적 기준선: epoch로 되돌려 배치 저장 시각(new Date())이 반드시 그보다 크도록 한다.
    await prisma.document.updateMany({
      where: { uid: { in: [docA.uid, docB.uid] } },
      data: { contentSavedAt: new Date(0) },
    });
    const beforeBatchA = (await prisma.document.findUniqueOrThrow({ where: { uid: docA.uid } })).contentSavedAt;
    const beforeBatchB = (await prisma.document.findUniqueOrThrow({ where: { uid: docB.uid } })).contentSavedAt;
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
    expect(savedA.contentSavedAt.getTime()).toBeGreaterThan(beforeBatchA.getTime());
    expect(savedB.contentSavedAt.getTime()).toBeGreaterThan(beforeBatchB.getTime());
    expect(JSON.parse((await storage.read(savedA.storageUid)).toString("utf-8"))).toEqual({
      pages: [{ id: "pa" }],
    });
    expect(JSON.parse((await storage.read(savedB.storageUid)).toString("utf-8"))).toEqual({
      pages: [{ id: "pb" }],
    });

    // 다른 사용자의 유효 잠금이 걸린 문서 → 전체 롤백 + conflicts 반환
    const lockRes = await editorAgent.post(`/documents/${docB.uid}/lock`).send({
      sessionId: "book-editor-tab",
    });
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
    const exportDoc = await createSeededDoc(editionUid, "내보낼 문서");
    await addDocToBook(bookUid, exportDoc.uid);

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

  it("applies edition default output preset and rejects unsupported preset fields", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "프리셋 북");
    const presetDoc = await createSeededDoc(editionUid, "프리셋 문서");
    await addDocToBook(bookUid, presetDoc.uid);
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });
    const preset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Book Preset ${randomUUID()}`,
        enablePressPdf: true,
        enableCropMarks: true,
        enableBleedMarks: false,
      },
    });
    await prisma.edition.update({
      where: { uid: editionUid },
      data: { outputPresetUid: preset.uid },
    });

    const response = await adminAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(response.status).toBe(202);
    const job = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: response.body.data.jobUid as string },
    });
    expect(job.outputPresetUid).toBe(preset.uid);
    expect(job.options).toEqual({
      printMarks: { cropMarks: true },
      resolvedFromPresetUid: preset.uid,
    });

    const tiffPreset = await prisma.outputPreset.create({
      data: { companyUid, name: `Book Tiff ${randomUUID()}`, enableTiff: true },
    });
    const rejected = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ outputPresetUid: tiffPreset.uid });
    expect(rejected.status).toBe(422);
    expect(rejected.body.code).toBe("PRESET_OPTION_UNSUPPORTED");
    expect(rejected.body.message).toContain("enableTiff");
  });

  it("stores book export documentUids subset and rejects non-member or empty arrays", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "서브셋 북");
    const docA = await createSeededDoc(editionUid, "A");
    const docB = await createSeededDoc(editionUid, "B");
    await addDocToBook(bookUid, docA.uid);
    await addDocToBook(bookUid, docB.uid);
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });

    const subset = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ documentUids: [docA.uid] });
    expect(subset.status).toBe(202);
    const job = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: subset.body.data.jobUid as string },
    });
    expect(job.options).toMatchObject({ documentUids: [docA.uid] });

    const otherDoc = await createSeededDoc(editionUid, "outside");
    const invalid = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ documentUids: [otherDoc.uid] });
    expect(invalid.status).toBe(422);
    expect(invalid.body.code).toBe("VALIDATION_ERROR");

    const empty = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ documentUids: [] });
    expect(empty.status).toBe(422);

    const all = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ documentUids: [docA.uid, docB.uid] });
    expect(all.status).toBe(202);
    const allJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: all.body.data.jobUid as string },
    });
    expect(allJob.options).toMatchObject({ documentUids: [docA.uid, docB.uid] });
  });

  it("queues a BOOK_PACKAGE job and rejects empty books, invalid subsets and duplicate package jobs", async () => {
    const emptyEditionUid = await createEdition("DRAFT");
    const emptyBookUid = await createBook(emptyEditionUid, "빈 패키지 북");
    await prisma.edition.update({ where: { uid: emptyEditionUid }, data: { status: "APPROVED" } });
    const empty = await adminAgent.post(`/books/${emptyBookUid}/package`).send({});
    expect(empty.status).toBe(422);

    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "패키지 북");
    const doc = await createSeededDoc(editionUid, "패키지 문서");
    await addDocToBook(bookUid, doc.uid);
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });

    const invalid = await adminAgent
      .post(`/books/${bookUid}/package`)
      .send({ documentUids: [randomUUID()] });
    expect(invalid.status).toBe(422);
    expect(invalid.body.code).toBe("VALIDATION_ERROR");

    const created = await adminAgent
      .post(`/books/${bookUid}/package`)
      .send({ documentUids: [doc.uid] });
    expect(created.status).toBe(202);
    const job = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: created.body.data.jobUid as string },
    });
    expect(job.targetType).toBe("BOOK_PACKAGE");
    expect(job.options).toMatchObject({ documentUids: [doc.uid] });

    const duplicate = await adminAgent.post(`/books/${bookUid}/package`).send({});
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("EDITION_STATUS_CONFLICT");
  });

  it("requires documentTemplateUid for new book documents and clones template bytes", async () => {
    const editionUid = await createEdition();
    const bookUid = await createBook(editionUid, "템플릿 북");
    const bytes = Buffer.from(
      JSON.stringify({
        width: 152,
        height: 225,
        paddingTop: 12,
        bleedTop: 3,
        pages: [{ id: "page-1", width: 152, height: 225, paddingTop: 12, bleedTop: 3 }],
      }),
    );
    const template = await createDocumentTemplate(bytes);

    const created = await adminAgent.post(`/books/${bookUid}/documents`).send({
      title: "템플릿 문서",
      documentTemplateUid: template.uid,
    });
    expect(created.status).toBe(201);
    const doc = await prisma.document.findUniqueOrThrow({
      where: { uid: created.body.data.documentUid as string },
    });
    const stored = await readFile(storage.getPath(doc.storageUid));
    expect(stored.equals(bytes)).toBe(true);

    const missingTemplate = await adminAgent.post(`/books/${bookUid}/documents`).send({
      title: "템플릿 없음",
    });
    expect(missingTemplate.status).toBe(422);
    expect(missingTemplate.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects book write endpoints on PUBLISHED editions with 409 EDITION_IMMUTABLE", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "불변 북");
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "PUBLISHED" } });

    const patchBook = await adminAgent.patch(`/books/${bookUid}`).send({ version: 1, name: "변경" });
    expect(patchBook.status).toBe(409);
    expect(patchBook.body.code).toBe("EDITION_IMMUTABLE");

    const addDoc = await adminAgent.post(`/books/${bookUid}/documents`).send({
      title: "새 문서",
      documentTemplateUid: randomUUID(),
    });
    expect(addDoc.status).toBe(409);
    expect(addDoc.body.code).toBe("EDITION_IMMUTABLE");
  });

  it("passes preset PDF/X-4 defaults and request overrides into OutputJob.options", async () => {
    const editionUid = await createEdition("DRAFT");
    const bookUid = await createBook(editionUid, "PDFX4 북");
    const doc = await createSeededDoc(editionUid, "PDFX4 문서");
    await addDocToBook(bookUid, doc.uid);
    await prisma.edition.update({ where: { uid: editionUid }, data: { status: "APPROVED" } });

    const legacy = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ options: { printMarks: { cropMarks: true } } });
    expect(legacy.status).toBe(202);
    const legacyJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: legacy.body.data.jobUid as string },
    });
    expect(legacyJob.options).toEqual({ printMarks: { cropMarks: true } });
    expect((legacyJob.options as Record<string, unknown>).pdfx4).toBeUndefined();

    const preset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Book PDFX4 ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: "fogra39",
        spotColorPolicy: "preserve",
      },
    });
    await prisma.edition.update({
      where: { uid: editionUid },
      data: { outputPresetUid: preset.uid },
    });
    const inherited = await adminAgent.post(`/books/${bookUid}/export-pdf`).send({});
    expect(inherited.status).toBe(202);
    const inheritedJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: inherited.body.data.jobUid as string },
    });
    expect(inheritedJob.options).toEqual({
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" },
      resolvedFromPresetUid: preset.uid,
    });

    const overridden = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({
        outputPresetUid: preset.uid,
        options: { pdfx4: { outputIntent: "japan-color-2001-coated" } },
      });
    expect(overridden.status).toBe(202);
    const overriddenJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: overridden.body.data.jobUid as string },
    });
    expect(overriddenJob.options).toEqual({
      pdfx4: { outputIntent: "japan-color-2001-coated", spotColorPolicy: "preserve" },
      resolvedFromPresetUid: preset.uid,
    });

    const otherPreset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Book Override ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: "wan-ifra-newspaper26v5",
        spotColorPolicy: "convert-to-process",
      },
    });
    const switched = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ outputPresetUid: otherPreset.uid });
    expect(switched.status).toBe(202);
    const switchedJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: switched.body.data.jobUid as string },
    });
    expect(switchedJob.options).toEqual({
      pdfx4: { outputIntent: "wan-ifra-newspaper26v5", spotColorPolicy: "convert-to-process" },
      resolvedFromPresetUid: otherPreset.uid,
    });

    const brokenPreset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Book Broken PDFX4 ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: null,
        spotColorPolicy: "convert-to-process",
      },
    });
    const brokenRes = await adminAgent
      .post(`/books/${bookUid}/export-pdf`)
      .send({ outputPresetUid: brokenPreset.uid });
    expect(brokenRes.status).toBe(422);
    expect(brokenRes.body.code).toBe("PRESET_OPTION_CONFLICT");

    // No edition preset configured + explicit options.pdfx4
    const noPresetEditionUid = await createEdition("DRAFT");
    const noPresetBookUid = await createBook(noPresetEditionUid, "프리셋 없음 PDFX4 북");
    const noPresetDoc = await createSeededDoc(noPresetEditionUid, "프리셋 없음 문서");
    await addDocToBook(noPresetBookUid, noPresetDoc.uid);
    await prisma.edition.update({
      where: { uid: noPresetEditionUid },
      data: { status: "APPROVED" },
    });
    const explicitOnly = await adminAgent
      .post(`/books/${noPresetBookUid}/export-pdf`)
      .send({ options: { pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" } } });
    expect(explicitOnly.status).toBe(202);
    const explicitOnlyJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: explicitOnly.body.data.jobUid as string },
    });
    expect(explicitOnlyJob.outputPresetUid).toBeNull();
    expect(explicitOnlyJob.options).toEqual({
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" },
    });

    // Reject spoofed server-only keys inside options
    const spoofedPreset = await adminAgent
      .post(`/books/${noPresetBookUid}/export-pdf`)
      .send({ options: { resolvedFromPresetUid: preset.uid } });
    expect(spoofedPreset.status).toBe(422);
    const spoofedDocs = await adminAgent
      .post(`/books/${noPresetBookUid}/export-pdf`)
      .send({ options: { documentUids: [noPresetDoc.uid] } });
    expect(spoofedDocs.status).toBe(422);
  });
});
