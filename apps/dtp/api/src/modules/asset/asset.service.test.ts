import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";
import { AssetService } from "./asset.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const execFileAsync = promisify(execFile);
const companyUids: string[] = [];

let companyUid = "";
let titleA = "";
let titleB = "";
let adminUid = "";
let viewerUid = "";
let adminAgent: ReturnType<typeof request.agent>;
let viewerAgent: ReturnType<typeof request.agent>;
let pngBuffer: Buffer;
let pngBuffer2: Buffer;

const password = "password-1234";

const makePng = async (size: string, color: string): Promise<Buffer> => {
  const { stdout } = await execFileAsync("magick", ["-size", size, `xc:${color}`, "png:-"], {
    encoding: "buffer",
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
};

const makeClippedEps = (): Buffer =>
  Buffer.from(
    [
      "%!PS-Adobe-3.0 EPSF-3.0",
      "%%BoundingBox: 0 0 8 8",
      "%%EndComments",
      "newpath 2 2 moveto 6 2 lineto 6 6 lineto 2 6 lineto closepath clip newpath",
      "1 0 0 setrgbcolor 0 0 8 8 rectfill",
      "showpage",
    ].join("\n"),
  );

const loginAgent = async (loginId: string): Promise<ReturnType<typeof request.agent>> => {
  const agent = request.agent(createApp());
  const response = await agent.post("/auth/login").send({ loginId, password });
  expect(response.status).toBe(200);
  return agent;
};

const countFilesRecursive = async (dir: string): Promise<number> => {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).length;
  } catch {
    return 0;
  }
};

beforeAll(async () => {
  pngBuffer = await makePng("8x8", "red");
  pngBuffer2 = await makePng("12x12", "blue");

  const company = await prisma.company.create({ data: { name: `Asset Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const ta = await prisma.title.create({ data: { companyUid, name: `Asset Title A ${randomUUID()}` } });
  const tb = await prisma.title.create({ data: { companyUid, name: `Asset Title B ${randomUUID()}` } });
  titleA = ta.uid;
  titleB = tb.uid;

  const admin = await prisma.user.create({
    data: {
      companyUid,
      loginId: `asset-admin-${randomUUID()}`,
      password: await bcrypt.hash(password, 4),
      name: "Asset Admin",
      companyRole: "OPERATOR",
    },
  });
  adminUid = admin.uid;
  const viewer = await prisma.user.create({
    data: {
      companyUid,
      loginId: `asset-viewer-${randomUUID()}`,
      password: await bcrypt.hash(password, 4),
      name: "Asset Viewer",
      companyRole: "MEMBER",
    },
  });
  viewerUid = viewer.uid;
  await prisma.roleAssignment.create({
    data: { companyUid, userUid: viewerUid, titleUid: titleA, role: "VIEWER" },
  });

  adminAgent = await loginAgent(admin.loginId);
  viewerAgent = await loginAgent(viewer.loginId);
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("asset module", () => {
  let assetUid = "";

  it("uploads an asset, stores original and proxy, and records sha256/bytes/v1", async () => {
    const response = await adminAgent
      .post("/assets")
      .field("name", "Photo One")
      .field("tags", JSON.stringify(["tag-a", "tag-b"]))
      .attach("file", pngBuffer, "photo.png");
    expect(response.status).toBe(201);
    assetUid = response.body.data.uid as string;
    expect(response.body.data.currentVersionNo).toBe(1);
    expect(response.body.data.mimeType).toBe("image/png");

    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid, versionNo: 1 } },
    });
    expect(version).not.toBeNull();
    expect(version?.skipPathExtraction).toBe(false);
    expect(version?.widthPx).toBe(8);
    expect(version?.heightPx).toBe(8);
    expect(version?.bytes).toBe(BigInt(pngBuffer.length));
    expect(version?.sha256).toBe(createHash("sha256").update(pngBuffer).digest("hex"));

    const original = await readFile(storage.getPath(version!.origStorageUid));
    expect(original.equals(pngBuffer)).toBe(true);
    const proxy = await readFile(storage.getPath(version!.proxyStorageUid));
    expect(proxy.length).toBeGreaterThan(0);

    const versionsResponse = await adminAgent.get(`/assets/${assetUid}/versions`);
    expect(versionsResponse.status).toBe(200);
    expect(versionsResponse.text).toContain('"__bigint__"');
  });

  it("renders the proxy with clipping-path alpha applied", async () => {
    const response = await adminAgent
      .post("/assets")
      .field("name", "Clipped EPS")
      .attach("file", makeClippedEps(), "clipped.eps");
    expect(response.status).toBe(201);

    const uploadedAssetUid = response.body.data.uid as string;
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid: uploadedAssetUid, versionNo: 1 } },
    });
    expect(version).not.toBeNull();
    expect(version?.skipPathExtraction).toBe(false);

    const { stdout } = await execFileAsync("magick", [
      storage.getPath(version!.proxyStorageUid),
      "-format",
      "%[fx:p{0,0}.a]|%[fx:p{4,4}.a]",
      "info:",
    ]);
    expect(stdout.trim()).toBe("0|1");
  });

  it("skips clip-path extraction when skipPathExtraction is true on upload and version add", async () => {
    const response = await adminAgent
      .post("/assets")
      .field("name", "Clipped EPS Without Path")
      .field("skipPathExtraction", "true")
      .attach("file", makeClippedEps(), "clipped-skip.eps");
    expect(response.status).toBe(201);

    const uploadedAssetUid = response.body.data.uid as string;
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid: uploadedAssetUid, versionNo: 1 } },
    });
    expect(version?.skipPathExtraction).toBe(true);
    const { stdout } = await execFileAsync("magick", [
      storage.getPath(version!.proxyStorageUid),
      "-format",
      "%[fx:p{0,0}.a]|%[fx:p{4,4}.a]",
      "info:",
    ]);
    expect(stdout.trim()).toBe("1|1");

    const addResponse = await adminAgent
      .post(`/assets/${uploadedAssetUid}/versions`)
      .field("skipPathExtraction", "true")
      .attach("file", makeClippedEps(), "clipped-skip-v2.eps");
    expect(addResponse.status).toBe(201);
    expect(addResponse.body.data.skipPathExtraction).toBe(true);
    const secondVersion = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid: uploadedAssetUid, versionNo: 2 } },
    });
    expect(secondVersion?.skipPathExtraction).toBe(true);
    const { stdout: alpha } = await execFileAsync("magick", [
      storage.getPath(secondVersion!.proxyStorageUid),
      "-format",
      "%[fx:p{0,0}.a]|%[fx:p{4,4}.a]",
      "info:",
    ]);
    expect(alpha.trim()).toBe("1|1");
  });

  it("adds version 2 without mutating the v1 original bytes", async () => {
    const response = await adminAgent
      .post(`/assets/${assetUid}/versions`)
      .attach("file", pngBuffer2, "photo.png");
    expect(response.status).toBe(201);
    expect(response.body.data.versionNo).toBe(2);
    expect(response.body.data.skipPathExtraction).toBe(false);

    const v1 = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid, versionNo: 1 } },
    });
    const v2 = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid, versionNo: 2 } },
    });
    expect(v1).not.toBeNull();
    expect(v2).not.toBeNull();
    const v1Bytes = await readFile(storage.getPath(v1!.origStorageUid));
    expect(v1Bytes.equals(pngBuffer)).toBe(true);
    const v2Bytes = await readFile(storage.getPath(v2!.origStorageUid));
    expect(v2Bytes.equals(pngBuffer2)).toBe(true);
    expect(v1!.origStorageUid).not.toBe(v2!.origStorageUid);

    const asset = await prisma.asset.findUnique({ where: { uid: assetUid } });
    expect(asset?.currentVersionNo).toBe(2);

    const auditLog = await prisma.log.findFirst({
      where: { entityType: "AssetVersion", entityUid: v2!.uid, action: "UPDATE" },
    });
    expect(auditLog).not.toBeNull();
    expect(auditLog?.after).toMatchObject({
      assetUid,
      versionNo: 2,
      bytes: { __bigint__: String(pngBuffer2.length) },
    });
  });

  it("marks v1 placements as outdated after v2 exists", async () => {
    const edition = await prisma.edition.create({
      data: { companyUid, titleUid: titleA, name: `Asset Edition ${randomUUID()}` },
    });
    const document = await prisma.document.create({
      data: {
        companyUid,
        editionUid: edition.uid,
        title: "Asset Doc",
        storageUid: "doc/placeholder.json",
      },
    });
    await prisma.assetPlacement.create({
      data: {
        companyUid,
        documentUid: document.uid,
        frameId: "frame-1",
        assetUid,
        placedVersionNo: 1,
      },
    });

    const response = await adminAgent.get(`/assets/${assetUid}/placements`);
    expect(response.status).toBe(200);
    expect(response.body.data.items).toHaveLength(1);
    expect(response.body.data.items[0].isOutdated).toBe(true);
    expect(response.body.data.items[0].currentVersionNo).toBe(2);
  });

  it("exposes title-scoped assets plus company assets and hides other titles", async () => {
    const companyAsset = await adminAgent
      .post("/assets")
      .field("name", "Company Asset")
      .attach("file", pngBuffer, "company.png");
    const titleAAsset = await adminAgent
      .post("/assets")
      .field("name", "Title A Asset")
      .field("titleUid", titleA)
      .attach("file", pngBuffer, "title-a.png");
    const titleBAsset = await adminAgent
      .post("/assets")
      .field("name", "Title B Asset")
      .field("titleUid", titleB)
      .attach("file", pngBuffer, "title-b.png");
    expect(companyAsset.status).toBe(201);
    expect(titleAAsset.status).toBe(201);
    expect(titleBAsset.status).toBe(201);

    const response = await viewerAgent.get(`/assets?titleUid=${titleA}&scope=TITLE`);
    expect(response.status).toBe(200);
    const uids = response.body.data.items.map((item: { uid: string }) => item.uid) as string[];
    expect(uids).toContain(titleAAsset.body.data.uid);
    expect(uids).toContain(companyAsset.body.data.uid);
    expect(uids).not.toContain(titleBAsset.body.data.uid);
  });

  it("defaults an unscoped GET /assets to company assets only", async () => {
    const companyAsset = await adminAgent
      .post("/assets")
      .field("name", "Default Company Asset")
      .attach("file", pngBuffer, "default-company.png");
    const titleAsset = await adminAgent
      .post("/assets")
      .field("name", "Default Title Asset")
      .field("titleUid", titleA)
      .attach("file", pngBuffer, "default-title.png");
    expect(companyAsset.status).toBe(201);
    expect(titleAsset.status).toBe(201);

    const response = await viewerAgent.get("/assets");
    expect(response.status).toBe(200);
    const uids = response.body.data.items.map((item: { uid: string }) => item.uid) as string[];
    expect(uids).toContain(companyAsset.body.data.uid);
    expect(uids).not.toContain(titleAsset.body.data.uid);
  });

  it("allows a PLANNER-only title member to list and read title assets", async () => {
    const created = await adminAgent
      .post("/assets")
      .field("name", "Planner Readable Asset")
      .field("titleUid", titleA)
      .attach("file", pngBuffer, "planner-readable.png");
    expect(created.status).toBe(201);
    const plannerAssetUid = created.body.data.uid as string;

    const planner = await prisma.user.create({
      data: {
        companyUid,
        loginId: `asset-planner-${randomUUID()}`,
        password: await bcrypt.hash(password, 4),
        name: "Asset Planner",
        companyRole: "MEMBER",
      },
    });
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: planner.uid, titleUid: titleA, role: "PLANNER" },
    });
    const plannerAgent = await loginAgent(planner.loginId);

    const list = await plannerAgent.get(`/assets?titleUid=${titleA}&scope=TITLE`);
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((item: { uid: string }) => item.uid)).toContain(
      plannerAssetUid,
    );
    const detail = await plannerAgent.get(`/assets/${plannerAssetUid}`);
    expect(detail.status).toBe(200);
  });

  it("rejects DELETE with 409 ASSET_IN_USE when placements exist", async () => {
    const response = await adminAgent.delete(`/assets/${assetUid}`);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe(ErrorCode.ASSET_IN_USE);
  });

  it("rejects uploads over storageBytes before creating files or rows", async () => {
    const company = await prisma.company.create({ data: { name: `Quota Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, storageBytes: 1n } });
    const user: AuthUserEntity = {
      uid: randomUUID(),
      loginId: "quota",
      name: "Quota",
      email: null,
      companyUid: company.uid,
      deptUid: null,
      companyName: "Quota",
      deptName: null,
      companyRole: "OPERATOR",
      mcpLimit: 0,
      isUse: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const dir = storage.getPath(`asset-orig/${company.uid}`);
    const before = await countFilesRecursive(dir);

    await expect(
      new AssetService().upload(
        company.uid,
        user,
        { name: "Too Big", tags: [], skipPathExtraction: false },
        { buffer: pngBuffer, originalName: "big.png" },
      ),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.STORAGE_QUOTA_EXCEEDED });

    expect(await prisma.asset.count({ where: { companyUid: company.uid } })).toBe(0);
    expect(await prisma.assetVersion.count({ where: { asset: { companyUid: company.uid } } })).toBe(0);
    expect(await countFilesRecursive(dir)).toBe(before);
  });

  it("treats storageBytes 0 as unlimited", async () => {
    const company = await prisma.company.create({ data: { name: `Unlimited Quota ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, storageBytes: 0n } });
    const userRow = await prisma.user.create({
      data: {
        companyUid: company.uid,
        loginId: `quota-unlimited-${randomUUID()}`,
        password: await bcrypt.hash(password, 4),
        name: "Quota Unlimited",
        companyRole: "OPERATOR",
      },
    });
    const user: AuthUserEntity = {
      uid: userRow.uid,
      loginId: userRow.loginId,
      name: userRow.name,
      email: null,
      companyUid: company.uid,
      deptUid: null,
      companyName: "Unlimited Quota",
      deptName: null,
      companyRole: "OPERATOR",
      mcpLimit: 0,
      isUse: true,
      createdAt: userRow.createdAt,
      updatedAt: userRow.updatedAt,
    };

    const asset = await new AssetService().upload(
      company.uid,
      user,
      { name: "Unlimited", tags: [], skipPathExtraction: false },
      { buffer: pngBuffer, originalName: "unlimited.png" },
    );

    expect(asset.companyUid).toBe(company.uid);
    expect(await prisma.asset.count({ where: { companyUid: company.uid } })).toBe(1);
  });
});
