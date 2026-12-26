import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, type EditionStatus } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";
import { buildMinimalDocumentData } from "./placement-sync";

const companyUids: string[] = [];
const storagePaths: string[] = [];
let companyUid = "";
let titleUid = "";
let adminUid = "";
let editor2Uid = "";
let approverUid = "";
let assetUid = "";
let adminAgent: ReturnType<typeof request.agent>;
let editor2Agent: ReturnType<typeof request.agent>;
let approverAgent: ReturnType<typeof request.agent>;

const password = "password-1234";

const makeUser = async (
  role: "OPERATOR" | "MEMBER",
  label: string,
): Promise<{ uid: string; loginId: string }> => {
  const loginId = `${label}-${randomUUID()}`;
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId,
      password: await bcrypt.hash(password, 4),
      name: label,
      companyRole: role,
    },
  });
  return { uid: row.uid, loginId };
};

const loginAgent = async (loginId: string): Promise<ReturnType<typeof request.agent>> => {
  const agent = request.agent(createApp());
  const response = await agent.post("/auth/login").send({ loginId, password });
  expect(response.status).toBe(200);
  return agent;
};

const createEdition = async (status: EditionStatus = "DRAFT"): Promise<string> => {
  const row = await prisma.edition.create({
    data: { companyUid, titleUid, name: `Doc Edition ${randomUUID()}`, status },
  });
  return row.uid;
};

const createSeededDoc = async (editionUid: string, label: string, version = 1): Promise<{ uid: string; storageUid: string }> => {
  const uid = randomUUID();
  const storageUid = await storage.save("dtp-doc", companyUid, uid, Buffer.from("{}"), "json");
  await prisma.document.create({
    data: { uid, companyUid, editionUid, title: label, storageUid, version },
  });
  return { uid, storageUid };
};

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Doc Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const title = await prisma.title.create({ data: { companyUid, name: `Doc Title ${randomUUID()}` } });
  titleUid = title.uid;

  const admin = await makeUser("OPERATOR", "doc-admin");
  adminUid = admin.uid;
  const editor2 = await makeUser("MEMBER", "doc-editor");
  editor2Uid = editor2.uid;
  const approver = await makeUser("MEMBER", "doc-approver");
  approverUid = approver.uid;

  await prisma.roleAssignment.createMany({
    data: [
      { companyUid, userUid: editor2Uid, titleUid, role: "EDITOR" },
      { companyUid, userUid: approverUid, titleUid, role: "APPROVER" },
    ],
  });

  const asset = await prisma.asset.create({
    data: { companyUid, name: "Placement Asset", mimeType: "image/png" },
  });
  assetUid = asset.uid;

  adminAgent = await loginAgent(admin.loginId);
  editor2Agent = await loginAgent(editor2.loginId);
  approverAgent = await loginAgent(approver.loginId);
});

const createTemplate = async (
  content: Buffer,
  isUse = true,
): Promise<{ uid: string; storageUid: string }> => {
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
      name: `Doc Template ${uid}`,
      storageUid,
      isUse,
    },
  });
  return { uid, storageUid };
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(storagePaths.map((path) => storage.delete(path)));
});

describe("document module", () => {
  it("saves content with optimistic version increment and storage read-back", async () => {
    const editionUid = await createEdition();
    const created = await adminAgent.post("/documents").send({ editionUid, title: "Doc A" });
    expect(created.status).toBe(201);
    const docUid = created.body.data.uid as string;
    const initialStorageUid = created.body.data.storageUid as string;

    const initial = await adminAgent.get(`/documents/${docUid}/content`);
    expect(initial.status).toBe(200);
    expect(initial.body.data.version).toBe(1);
    expect(initial.body.data.data).toMatchObject({
      width: 210,
      height: 297,
      columns: 1,
      pages: [{ id: "page-1", width: 210, height: 297, children: [] }],
    });

    const data = { pages: [{ id: "p1", children: [] }] };
    // 결정적 기준선: contentSavedAt을 epoch로 되돌려, 저장 시각(new Date())이 반드시 그보다 크도록 한다.
    await prisma.document.update({
      where: { uid: docUid },
      data: { contentSavedAt: new Date(0) },
    });
    const before = (await prisma.document.findUniqueOrThrow({ where: { uid: docUid } })).contentSavedAt;
    const put = await adminAgent.put(`/documents/${docUid}/content`).send({ data, baseVersion: 1 });
    expect(put.status).toBe(200);
    expect(put.body.data.version).toBe(2);

    const content = await adminAgent.get(`/documents/${docUid}/content`);
    expect(content.body.data.version).toBe(2);
    expect(content.body.data.data).toEqual(data);
    const currentDocument = await prisma.document.findUniqueOrThrow({ where: { uid: docUid } });
    expect(currentDocument.contentSavedAt.getTime()).toBeGreaterThan(before.getTime());
    expect(currentDocument.storageUid).not.toBe(initialStorageUid);
    const stored = JSON.parse((await readFile(storage.getPath(currentDocument.storageUid))).toString("utf-8")) as unknown;
    expect(stored).toEqual(data);
  });

  it("contentSavedAt is not bumped by title PATCH or lock lifecycle", async () => {
    const editionUid = await createEdition();
    const created = await adminAgent.post("/documents").send({ editionUid, title: "Saved At Doc" });
    expect(created.status).toBe(201);
    const docUid = created.body.data.uid as string;
    // 결정적 기준선: epoch로 되돌린다. 제목·잠금 경로가 잘못 갱신하면 now(>0)로 바뀌어 감지된다.
    await prisma.document.update({
      where: { uid: docUid },
      data: { contentSavedAt: new Date(0) },
    });
    const before = (await prisma.document.findUniqueOrThrow({ where: { uid: docUid } })).contentSavedAt;

    const patched = await adminAgent.patch(`/documents/${docUid}`).send({ title: "Saved At Doc Renamed" });
    expect(patched.status).toBe(200);
    const afterPatch = await prisma.document.findUniqueOrThrow({ where: { uid: docUid } });
    expect(afterPatch.contentSavedAt.getTime()).toBe(before.getTime());

    const locked = await adminAgent
      .post(`/documents/${docUid}/lock`)
      .send({ sessionId: "test-session" });
    expect(locked.status).toBe(200);
    const afterLock = await prisma.document.findUniqueOrThrow({ where: { uid: docUid } });
    expect(afterLock.contentSavedAt.getTime()).toBe(before.getTime());

    const heartbeat = await adminAgent
      .post(`/documents/${docUid}/lock/heartbeat`)
      .send({ sessionId: "test-session" });
    expect(heartbeat.status).toBe(200);
    const afterHeartbeat = await prisma.document.findUniqueOrThrow({ where: { uid: docUid } });
    expect(afterHeartbeat.contentSavedAt.getTime()).toBe(before.getTime());

    const unlocked = await adminAgent
      .delete(`/documents/${docUid}/lock`)
      .send({ sessionId: "test-session" });
    expect(unlocked.status).toBe(204);
    const afterUnlock = await prisma.document.findUniqueOrThrow({ where: { uid: docUid } });
    expect(afterUnlock.contentSavedAt.getTime()).toBe(before.getTime());
  });

  it("clones document template content byte-for-byte and rejects inactive/missing templates", async () => {
    const editionUid = await createEdition();
    const templateBytes = Buffer.from(
      JSON.stringify({ width: 152, height: 225, pages: [{ id: "tpl-page" }] }),
    );
    const template = await createTemplate(templateBytes);

    const created = await adminAgent.post("/documents").send({
      editionUid,
      title: "Template Doc",
      documentTemplateUid: template.uid,
    });
    expect(created.status).toBe(201);
    expect(created.body.data.assignedUserUid).toBeNull();
    const docStorageUid = created.body.data.storageUid as string;
    storagePaths.push(docStorageUid);
    const stored = await readFile(storage.getPath(docStorageUid));
    expect(stored.equals(templateBytes)).toBe(true);

    const inactive = await createTemplate(Buffer.from("{}"), false);
    const rejected = await adminAgent.post("/documents").send({
      editionUid,
      title: "Inactive Template Doc",
      documentTemplateUid: inactive.uid,
    });
    expect(rejected.status).toBe(422);

    const missing = await adminAgent.post("/documents").send({
      editionUid,
      title: "Missing Template Doc",
      documentTemplateUid: randomUUID(),
    });
    expect(missing.status).toBe(404);
  });

  it("uses A4 defaults for minimal documents and does not inherit edition trim", async () => {
    const minimal = buildMinimalDocumentData();
    expect(minimal).toMatchObject({ width: 210, height: 297 });
    expect(minimal.pages).toEqual([
      expect.objectContaining({ width: 210, height: 297 }),
    ]);

    const trimmedEdition = await prisma.edition.create({
      data: {
        companyUid,
        titleUid,
        name: `Trim Edition ${randomUUID()}`,
        status: "DRAFT",
        trimWidthMm: 152,
        trimHeightMm: 225,
      },
    });
    const created = await adminAgent.post("/documents").send({
      editionUid: trimmedEdition.uid,
      title: "No Inherit Spec",
    });
    expect(created.status).toBe(201);
    const content = await adminAgent.get(`/documents/${created.body.data.uid}/content`);
    expect(content.body.data.data).toMatchObject({ width: 210, height: 297 });
  });

  it("rejects stale baseVersion with 409 VERSION_CONFLICT", async () => {
    const editionUid = await createEdition();
    const created = await adminAgent.post("/documents").send({ editionUid, title: "Doc Version" });
    const docUid = created.body.data.uid as string;
    await adminAgent.put(`/documents/${docUid}/content`).send({ data: { v: 1 }, baseVersion: 1 });

    const stale = await adminAgent.put(`/documents/${docUid}/content`).send({ data: { v: 2 }, baseVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe(ErrorCode.VERSION_CONFLICT);
  });

  it("allows only one concurrent save for the same baseVersion", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Concurrent Save Doc");
    const [first, second] = await Promise.all([
      adminAgent.put(`/documents/${doc.uid}/content`).send({
        data: { value: "first" },
        baseVersion: 1,
      }),
      adminAgent.put(`/documents/${doc.uid}/content`).send({
        data: { value: "second" },
        baseVersion: 1,
      }),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const content = await adminAgent.get(`/documents/${doc.uid}/content`);
    expect(content.status).toBe(200);
    expect(content.body.data.data).toEqual({ value: first.status === 200 ? "first" : "second" });
    expect(content.body.data.version).toBe(2);
  });

  it("rejects saves on a lock held by another user and allows saves after lock expiry", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Locked Doc");
    await prisma.document.update({
      where: { uid: doc.uid },
      data: { isLock: true, lockUserUid: editor2Uid, lockExpiresAt: new Date(Date.now() + 60_000) },
    });

    const locked = await adminAgent.put(`/documents/${doc.uid}/content`).send({ data: { v: 1 }, baseVersion: 1 });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    await prisma.document.update({
      where: { uid: doc.uid },
      data: { lockExpiresAt: new Date(Date.now() - 1_000) },
    });
    const expired = await adminAgent.put(`/documents/${doc.uid}/content`).send({ data: { v: 1 }, baseVersion: 1 });
    expect(expired.status).toBe(200);
    expect(expired.body.data.version).toBe(2);
  });

  it("synchronizes AssetPlacement rows to valid assets only and removes stale rows", async () => {
    const editionUid = await createEdition();
    const created = await adminAgent.post("/documents").send({ editionUid, title: "Placement Doc" });
    const docUid = created.body.data.uid as string;
    const unknownAssetUid = randomUUID();
    const data = {
      pages: [
        {
          id: "page-1",
          children: [
            {
              type: "frame",
              id: "frame-valid",
              children: { type: "image", url: `dtp-asset/${assetUid}/1`, dpi: 72 },
            },
            {
              type: "frame",
              id: "frame-unknown",
              children: { type: "image", url: `dtp-asset/${unknownAssetUid}/1`, dpi: 72 },
            },
          ],
        },
      ],
    };

    const put = await adminAgent.put(`/documents/${docUid}/content`).send({ data, baseVersion: 1 });
    expect(put.status).toBe(200);
    const placements = await prisma.assetPlacement.findMany({ where: { documentUid: docUid } });
    expect(placements).toHaveLength(1);
    expect(placements[0]?.assetUid).toBe(assetUid);
    expect(placements[0]?.frameId).toBe("frame-valid");
    expect(placements[0]?.placedVersionNo).toBe(1);

    const removed = await adminAgent.put(`/documents/${docUid}/content`).send({
      data: { pages: [{ id: "page-1", children: [] }] },
      baseVersion: 2,
    });
    expect(removed.status).toBe(200);
    expect(await prisma.assetPlacement.count({ where: { documentUid: docUid } })).toBe(0);
  });

  it("blocks saves in IN_REVIEW (EDITION_NOT_EDITABLE) and PUBLISHED (EDITION_IMMUTABLE)", async () => {
    const inReviewEdition = await createEdition("IN_REVIEW");
    const inReviewDoc = await createSeededDoc(inReviewEdition, "In Review Doc");
    const reviewSave = await adminAgent
      .put(`/documents/${inReviewDoc.uid}/content`)
      .send({ data: { v: 1 }, baseVersion: 1 });
    expect(reviewSave.status).toBe(409);
    expect(reviewSave.body.code).toBe(ErrorCode.EDITION_NOT_EDITABLE);

    const publishedEdition = await createEdition("PUBLISHED");
    const publishedDoc = await createSeededDoc(publishedEdition, "Published Doc");
    const publishedSave = await adminAgent
      .put(`/documents/${publishedDoc.uid}/content`)
      .send({ data: { v: 1 }, baseVersion: 1 });
    expect(publishedSave.status).toBe(409);
    expect(publishedSave.body.code).toBe(ErrorCode.EDITION_IMMUTABLE);
  });

  it("runs lock → heartbeat → expiry takeover → forced unlock with FORCE_UNLOCK audit", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Lock Flow Doc");

    const locked = await adminAgent.post(`/documents/${doc.uid}/lock`).send({ sessionId: "tab-a" });
    expect(locked.status).toBe(200);
    expect(typeof locked.body.data.lockExpiresAt).toBe("string");

    const heartbeat = await adminAgent.post(`/documents/${doc.uid}/lock/heartbeat`).send({ sessionId: "tab-a" });
    expect(heartbeat.status).toBe(200);
    expect(new Date(heartbeat.body.data.lockExpiresAt).getTime()).toBeGreaterThanOrEqual(
      new Date(locked.body.data.lockExpiresAt).getTime(),
    );

    await prisma.document.update({
      where: { uid: doc.uid },
      data: { lockExpiresAt: new Date(Date.now() - 1_000) },
    });
    const takeover = await editor2Agent.post(`/documents/${doc.uid}/lock`).send({ sessionId: "tab-b" });
    expect(takeover.status).toBe(200);
    const afterTakeover = await prisma.document.findUnique({ where: { uid: doc.uid } });
    expect(afterTakeover?.lockUserUid).toBe(editor2Uid);

    const forced = await approverAgent
      .delete(`/documents/${doc.uid}/lock?force=true&reason=stuck`)
      .send();
    expect(forced.status).toBe(204);
    const unlocked = await prisma.document.findUnique({ where: { uid: doc.uid } });
    expect(unlocked?.isLock).toBe(false);
    expect(unlocked?.lockUserUid).toBeNull();
    expect(unlocked?.lockExpiresAt).toBeNull();

    const audit = await prisma.log.findFirst({
      where: { entityUid: doc.uid, action: "FORCE_UNLOCK" },
    });
    expect(audit).not.toBeNull();
    expect((audit?.metadata as { reason?: string } | null)?.reason).toBe("stuck");
  });

  it("grants a fresh document lock to only one concurrent editor", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Concurrent Lock Doc");
    const [first, second] = await Promise.all([
      adminAgent.post(`/documents/${doc.uid}/lock`).send({ sessionId: "tab-1" }),
      editor2Agent.post(`/documents/${doc.uid}/lock`).send({ sessionId: "tab-2" }),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const persisted = await prisma.document.findUniqueOrThrow({ where: { uid: doc.uid } });
    expect(persisted.lockUserUid).toBe(first.status === 200 ? adminUid : editor2Uid);
  });

  it("keeps a second tab of the same user read-only and rejects its saves, heartbeat and unlock", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Same User Tab Lock Doc");

    const locked = await adminAgent
      .post(`/documents/${doc.uid}/lock`)
      .send({ sessionId: "tab-1" });
    expect(locked.status).toBe(200);

    const sameUserOtherTab = await adminAgent
      .post(`/documents/${doc.uid}/lock`)
      .send({ sessionId: "tab-2" });
    expect(sameUserOtherTab.status).toBe(409);
    expect(sameUserOtherTab.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    const heartbeatOtherTab = await adminAgent
      .post(`/documents/${doc.uid}/lock/heartbeat`)
      .send({ sessionId: "tab-2" });
    expect(heartbeatOtherTab.status).toBe(409);
    expect(heartbeatOtherTab.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    const saveOtherTab = await adminAgent
      .put(`/documents/${doc.uid}/content`)
      .send({ data: { v: "other-tab" }, baseVersion: 1, sessionId: "tab-2" });
    expect(saveOtherTab.status).toBe(409);
    expect(saveOtherTab.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    const saveMissingSession = await adminAgent
      .put(`/documents/${doc.uid}/content`)
      .send({ data: { v: "missing-session" }, baseVersion: 1 });
    expect(saveMissingSession.status).toBe(409);
    expect(saveMissingSession.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    const saveOwnerTab = await adminAgent
      .put(`/documents/${doc.uid}/content`)
      .send({ data: { v: "owner-tab" }, baseVersion: 1, sessionId: "tab-1" });
    expect(saveOwnerTab.status).toBe(200);
    expect(saveOwnerTab.body.data.version).toBe(2);

    const unlockOtherTab = await adminAgent
      .delete(`/documents/${doc.uid}/lock`)
      .send({ sessionId: "tab-2" });
    expect(unlockOtherTab.status).toBe(409);
    expect(unlockOtherTab.body.code).toBe(ErrorCode.DOCUMENT_LOCKED);

    const unlockOwnerTab = await adminAgent
      .delete(`/documents/${doc.uid}/lock`)
      .send({ sessionId: "tab-1" });
    expect(unlockOwnerTab.status).toBe(204);
    const unlocked = await prisma.document.findUniqueOrThrow({ where: { uid: doc.uid } });
    expect(unlocked.isLock).toBe(false);
    expect(unlocked.lockSessionId).toBeNull();
  });

  it("resolves output preset options into the OutputJob and rejects unsupported presets", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Preset Doc");
    const preset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Preset ${randomUUID()}`,
        enablePressPdf: true,
        enableCropMarks: true,
        enableBleedMarks: true,
      },
    });

    const response = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: preset.uid });
    expect(response.status).toBe(202);
    const job = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: response.body.data.jobUid as string },
    });
    expect(job.outputPresetUid).toBe(preset.uid);
    expect(job.options).toEqual({
      printMarks: { cropMarks: true, bleedMarks: true },
      resolvedFromPresetUid: preset.uid,
    });
    const audit = await prisma.log.findFirst({
      where: { entityUid: job.uid, action: "EXPORT" },
    });
    expect(audit?.after).toMatchObject({ resolvedPresetUid: preset.uid });

    const overridden = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: preset.uid, options: { printMarks: { cropMarks: false } } });
    expect(overridden.status).toBe(202);
    const overriddenJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: overridden.body.data.jobUid as string },
    });
    expect(overriddenJob.options).toEqual({
      printMarks: { cropMarks: false },
      resolvedFromPresetUid: preset.uid,
    });

    const tiffPreset = await prisma.outputPreset.create({
      data: { companyUid, name: `Tiff ${randomUUID()}`, enableTiff: true },
    });
    const unsupported = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: tiffPreset.uid });
    expect(unsupported.status).toBe(422);
    expect(unsupported.body.code).toBe(ErrorCode.PRESET_OPTION_UNSUPPORTED);
    expect(unsupported.body.message).toContain("enableTiff");

    const ftpPreset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Ftp ${randomUUID()}`,
        enablePressPdf: true,
        pdfTarget: { type: "FTP", filename: "ftp.pdf", ftp_host: "ftp.example.com", ftp_port: 21 },
      },
    });
    const ftpRejected = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: ftpPreset.uid });
    expect(ftpRejected.status).toBe(422);
    expect(ftpRejected.body.code).toBe(ErrorCode.PRESET_OPTION_UNSUPPORTED);
    expect(ftpRejected.body.message).toContain("ftpDelivery");

    await prisma.edition.update({
      where: { uid: editionUid },
      data: { outputPresetUid: preset.uid },
    });
    const defaultPreset = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({});
    expect(defaultPreset.status).toBe(202);
    const defaultJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: defaultPreset.body.data.jobUid as string },
    });
    expect(defaultJob.outputPresetUid).toBe(preset.uid);
    expect(defaultJob.options).toEqual({
      printMarks: { cropMarks: true, bleedMarks: true },
      resolvedFromPresetUid: preset.uid,
    });

    const otherCompany = await prisma.company.create({
      data: { name: `Other Preset Company ${randomUUID()}` },
    });
    companyUids.push(otherCompany.uid);
    const otherPreset = await prisma.outputPreset.create({
      data: { companyUid: otherCompany.uid, name: `Other ${randomUUID()}` },
    });
    const denied = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: otherPreset.uid });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe(ErrorCode.SCOPE_MISMATCH);
  });

  it("queues a DOCUMENT OutputJob and returns 202 without rendering", async () => {
    const editionUid = await createEdition();
    const doc = await createSeededDoc(editionUid, "Export Doc");
    await prisma.assetPlacement.deleteMany({ where: { documentUid: doc.uid } });

    const response = await adminAgent.post(`/documents/${doc.uid}/export-pdf`).send({});
    expect(response.status).toBe(202);
    expect(response.body.data.status).toBe("QUEUED");
    const jobUid = response.body.data.jobUid as string;

    const job = await prisma.outputJob.findUnique({ where: { uid: jobUid } });
    expect(job?.status).toBe("QUEUED");
    expect(job?.targetType).toBe("DOCUMENT");
    expect(job?.documentUid).toBe(doc.uid);
    expect(job?.pdfStorageUid).toBeNull();
    expect(job?.createdUserUid).toBe(adminUid);
    const audit = await prisma.log.findFirst({ where: { entityUid: jobUid, action: "EXPORT" } });
    expect(audit).not.toBeNull();
  });

  it("filters assignedToMe documents and updates/clears assignment via PATCH", async () => {
    const editionUid = await createEdition();
    const createdA = await adminAgent.post("/documents").send({ editionUid, title: "Assign A" });
    const createdB = await adminAgent.post("/documents").send({ editionUid, title: "Assign B" });
    const createdC = await adminAgent.post("/documents").send({ editionUid, title: "Assign C" });
    expect(createdA.status).toBe(201);
    expect(createdB.status).toBe(201);
    expect(createdC.status).toBe(201);
    const docA = createdA.body.data.uid as string;
    const docB = createdB.body.data.uid as string;

    const setA = await adminAgent
      .patch(`/documents/${docA}`)
      .send({ assignedUserUid: editor2Uid });
    expect(setA.status).toBe(200);
    expect(setA.body.data.assignedUserUid).toBe(editor2Uid);
    const setB = await adminAgent
      .patch(`/documents/${docB}`)
      .send({ assignedUserUid: adminUid });
    expect(setB.status).toBe(200);

    const otherCompany = await prisma.company.create({
      data: { name: `Assign Other ${randomUUID()}` },
    });
    companyUids.push(otherCompany.uid);
    const otherTitle = await prisma.title.create({
      data: { companyUid: otherCompany.uid, name: `Other Title ${randomUUID()}` },
    });
    const otherEdition = await prisma.edition.create({
      data: { companyUid: otherCompany.uid, titleUid: otherTitle.uid, name: `Other Ed ${randomUUID()}` },
    });
    await prisma.document.create({
      data: {
        companyUid: otherCompany.uid,
        editionUid: otherEdition.uid,
        title: "Foreign Assigned",
        storageUid: `other/${randomUUID()}.json`,
        assignedUserUid: editor2Uid,
      },
    });
    const otherUser = await prisma.user.create({
      data: {
        companyUid: otherCompany.uid,
        loginId: `assign-other-${randomUUID()}`,
        password: "x",
        name: "Other User",
      },
    });

    const mine = await editor2Agent
      .get("/documents")
      .query({ editionUid, assignedToMe: "true" });
    expect(mine.status).toBe(200);
    expect(mine.body.data.items.map((item: { uid: string }) => item.uid)).toEqual([docA]);

    const allOmitted = await editor2Agent.get("/documents").query({ editionUid });
    expect(allOmitted.status).toBe(200);
    expect(allOmitted.body.data.items).toHaveLength(3);
    const allFalse = await editor2Agent
      .get("/documents")
      .query({ editionUid, assignedToMe: "false" });
    expect(allFalse.status).toBe(200);
    expect(allFalse.body.data.items).toHaveLength(3);

    const cleared = await adminAgent
      .patch(`/documents/${docA}`)
      .send({ assignedUserUid: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.assignedUserUid).toBeNull();

    const foreignAssignee = await adminAgent
      .patch(`/documents/${docA}`)
      .send({ assignedUserUid: otherUser.uid });
    expect(foreignAssignee.status).toBe(403);
    expect(foreignAssignee.body.code).toBe(ErrorCode.SCOPE_MISMATCH);

    const deniedActor = await approverAgent
      .patch(`/documents/${docA}`)
      .send({ assignedUserUid: editor2Uid });
    expect(deniedActor.status).toBe(403);
    expect(deniedActor.body.code).toBe(ErrorCode.ROLE_DENIED);
  });

  it("passes preset PDF/X-4 defaults and request overrides into OutputJob.options", async () => {
    const editionUid = await createEdition("APPROVED");
    const doc = await createSeededDoc(editionUid, "PDFX4 Doc");

    const legacy = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ options: { printMarks: { bleedMarks: true } } });
    expect(legacy.status).toBe(202);
    const legacyJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: legacy.body.data.jobUid as string },
    });
    expect(legacyJob.options).toEqual({ printMarks: { bleedMarks: true } });
    expect((legacyJob.options as Record<string, unknown>).pdfx4).toBeUndefined();

    const preset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Doc PDFX4 ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: "fogra39",
        spotColorPolicy: "convert-to-process",
      },
    });
    await prisma.edition.update({
      where: { uid: editionUid },
      data: { outputPresetUid: preset.uid },
    });
    const inherited = await adminAgent.post(`/documents/${doc.uid}/export-pdf`).send({});
    expect(inherited.status).toBe(202);
    const inheritedJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: inherited.body.data.jobUid as string },
    });
    expect(inheritedJob.options).toEqual({
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "convert-to-process" },
      resolvedFromPresetUid: preset.uid,
    });

    const overridden = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({
        outputPresetUid: preset.uid,
        options: { pdfx4: { outputIntent: "wan-ifra-newspaper26v5", spotColorPolicy: "preserve" } },
      });
    expect(overridden.status).toBe(202);
    const overriddenJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: overridden.body.data.jobUid as string },
    });
    expect(overriddenJob.options).toEqual({
      pdfx4: { outputIntent: "wan-ifra-newspaper26v5", spotColorPolicy: "preserve" },
      resolvedFromPresetUid: preset.uid,
    });

    const otherPreset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Doc Override ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: "japan-color-2001-coated",
        spotColorPolicy: "preserve",
      },
    });
    const switched = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: otherPreset.uid });
    expect(switched.status).toBe(202);
    const switchedJob = await prisma.outputJob.findUniqueOrThrow({
      where: { uid: switched.body.data.jobUid as string },
    });
    expect(switchedJob.options).toEqual({
      pdfx4: { outputIntent: "japan-color-2001-coated", spotColorPolicy: "preserve" },
      resolvedFromPresetUid: otherPreset.uid,
    });

    const brokenPreset = await prisma.outputPreset.create({
      data: {
        companyUid,
        name: `Doc Broken PDFX4 ${randomUUID()}`,
        enablePressPdf: true,
        pdfStandard: "PDFX4",
        pdfx4OutputIntent: null,
        spotColorPolicy: "convert-to-process",
      },
    });
    const brokenRes = await adminAgent
      .post(`/documents/${doc.uid}/export-pdf`)
      .send({ outputPresetUid: brokenPreset.uid });
    expect(brokenRes.status).toBe(422);
    expect(brokenRes.body.code).toBe("PRESET_OPTION_CONFLICT");

    // No edition preset configured + explicit options.pdfx4
    const noPresetEditionUid = await createEdition("APPROVED");
    const noPresetDoc = await createSeededDoc(noPresetEditionUid, "프리셋 없음 문서");
    const explicitOnly = await adminAgent
      .post(`/documents/${noPresetDoc.uid}/export-pdf`)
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
      .post(`/documents/${noPresetDoc.uid}/export-pdf`)
      .send({ options: { resolvedFromPresetUid: preset.uid } });
    expect(spoofedPreset.status).toBe(422);
    const spoofedDocs = await adminAgent
      .post(`/documents/${noPresetDoc.uid}/export-pdf`)
      .send({ options: { documentUids: [noPresetDoc.uid] } });
    expect(spoofedDocs.status).toBe(422);
  });
});
