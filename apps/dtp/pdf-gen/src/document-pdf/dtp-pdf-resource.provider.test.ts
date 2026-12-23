import { stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { buildStoragePath } from "@publix/dtp-storage";
import { storage } from "../lib/storage.js";
import { DtpPdfResourceProvider } from "./dtp-pdf-resource.provider.js";

const companyUids: string[] = [];
const storagePaths: string[] = [];
let companyUid = "";
let titleUid = "";
let font1Uid = "";
let font2Uid = "";
let assetUid = "";
let proxyStorageUid = "";
let origStorageUid = "";

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Pdf Provider ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  const title = await prisma.title.create({ data: { companyUid, name: `Pdf Title ${randomUUID()}` } });
  titleUid = title.uid;

  const font1Buffer = Buffer.from("font-one-binary-data");
  const font1 = await prisma.font.create({
    data: {
      companyUid,
      name: "FontOne",
      fileName: "font-one.ttf",
      fileSize: font1Buffer.length,
      extension: "ttf",
      sort: 1,
    },
  });
  font1Uid = font1.uid;
  const font1Path = await storage.save("dtp-font", companyUid, font1.uid, font1Buffer, "ttf");
  storagePaths.push(font1Path);

  const font2Buffer = Buffer.from("font-two-binary-data");
  const font2 = await prisma.font.create({
    data: {
      companyUid,
      name: "FontTwo",
      fileName: "font-two.ttf",
      fileSize: font2Buffer.length,
      extension: "ttf",
      sort: 2,
    },
  });
  font2Uid = font2.uid;
  const font2Path = await storage.save("dtp-font", companyUid, font2.uid, font2Buffer, "ttf");
  storagePaths.push(font2Path);

  const titleFont = await prisma.font.create({
    data: {
      companyUid,
      titleUid,
      name: "TitleOnlyFont",
      fileName: "title-only.ttf",
      fileSize: 3,
      extension: "ttf",
      sort: 3,
    },
  });
  const titleFontPath = await storage.save("dtp-font", companyUid, titleFont.uid, Buffer.from("abc"), "ttf");
  storagePaths.push(titleFontPath);

  await prisma.titleFontPolicy.create({
    data: {
      titleUid,
      policyMode: "ALLOWLIST",
      items: { create: [{ fontUid: font1.uid, sort: 0 }] },
    },
  });

  await prisma.color.create({
    data: { companyUid, name: "Brand", c: 10, m: 20, y: 30, k: 40, sort: 1 },
  });

  const asset = await prisma.asset.create({
    data: { companyUid, name: "Provider Asset", mimeType: "image/png" },
  });
  assetUid = asset.uid;
  const now = new Date();
  const versionUid = randomUUID();
  const proxyBuffer = Buffer.from("proxy-png-bytes");
  const origBuffer = Buffer.from("original-image-bytes");
  proxyStorageUid = await storage.save("dtp-asset-proxy", companyUid, versionUid, proxyBuffer, "png", {
    createdAt: now,
  });
  origStorageUid = await storage.save("dtp-asset-orig", companyUid, versionUid, origBuffer, "png", {
    createdAt: now,
  });
  storagePaths.push(proxyStorageUid, origStorageUid);
  await prisma.assetVersion.create({
    data: {
      uid: versionUid,
      assetUid,
      versionNo: 1,
      origStorageUid,
      proxyStorageUid,
      widthPx: 4,
      heightPx: 4,
      bytes: BigInt(origBuffer.length),
      sha256: "a".repeat(64),
      createdAt: now,
    },
  });
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(storagePaths.map((path) => storage.delete(path)));
});

describe("DtpPdfResourceProvider", () => {
  it("loads company fonts and applies a title ALLOWLIST", async () => {
    const companyFonts = await new DtpPdfResourceProvider(companyUid).loadFonts();
    expect(companyFonts.map((font) => font.family).sort()).toEqual(["FontOne", "FontTwo"]);
    expect(companyFonts.every((font) => font.base64Data.length > 0)).toBe(true);

    const titleFonts = await new DtpPdfResourceProvider(companyUid, titleUid).loadFonts();
    expect(titleFonts.map((font) => font.family)).toEqual(["FontOne"]);
    expect(titleFonts[0]?.base64Data.length).toBeGreaterThan(0);
    expect(font1Uid.length).toBeGreaterThan(0);
    expect(font2Uid.length).toBeGreaterThan(0);
  });

  it("loads colors from resolveEffectiveResources on the renderer 0-255 byte scale", async () => {
    const colors = await new DtpPdfResourceProvider(companyUid).loadColors();
    expect(colors["Brand"]).toEqual({ c: 26, m: 51, y: 77, k: 102 });
  });

  it("resolves contract asset URLs to proxy base64 and returns null for invalid or cross-company URLs", async () => {
    const provider = new DtpPdfResourceProvider(companyUid);
    const base64 = await provider.resolveWorkImage(`dtp-asset/${assetUid}/1`);
    expect(base64).toBe(Buffer.from("proxy-png-bytes").toString("base64"));
    await expect(provider.resolveWorkImage(`dtp-asset/${assetUid}/99`)).resolves.toBeNull();
    await expect(provider.resolveWorkImage("IMAGE/legacy")).resolves.toBeNull();

    const otherCompanyProvider = new DtpPdfResourceProvider(randomUUID());
    await expect(otherCompanyProvider.resolveWorkImage(`dtp-asset/${assetUid}/1`)).resolves.toBeNull();
    await expect(otherCompanyProvider.resolveOriginalImage(`dtp-asset/${assetUid}/1`)).resolves.toBeNull();
  });

  it("resolves original images to an existing absolute path", async () => {
    const provider = new DtpPdfResourceProvider(companyUid);
    const info = await provider.resolveOriginalImage(`dtp-asset/${assetUid}/1`);
    expect(info).not.toBeNull();
    expect(info?.absolutePath).toBe(storage.getPath(origStorageUid));
    expect(info?.skipPathExtraction).toBe(false);
    if (info === null) throw new Error("Expected resolved original image info");
    const fileStat = await stat(info.absolutePath);
    expect(fileStat.isFile()).toBe(true);
    const versionRow = await prisma.assetVersion.findUniqueOrThrow({
      where: { assetUid_versionNo: { assetUid, versionNo: 1 } },
    });
    expect(origStorageUid).toBe(
      buildStoragePath("dtp-asset-orig", companyUid, versionRow.uid, "png", {
        createdAt: versionRow.createdAt,
      }),
    );
    expect(proxyStorageUid.length).toBeGreaterThan(0);
  });

  it("propagates AssetVersion.skipPathExtraction to resolveOriginalImage", async () => {
    await prisma.assetVersion.create({
      data: {
        uid: randomUUID(),
        assetUid,
        versionNo: 2,
        origStorageUid,
        proxyStorageUid,
        skipPathExtraction: true,
        widthPx: 4,
        heightPx: 4,
        bytes: BigInt(1),
        sha256: "b".repeat(64),
      },
    });
    const provider = new DtpPdfResourceProvider(companyUid);
    const info = await provider.resolveOriginalImage(`dtp-asset/${assetUid}/2`);
    expect(info?.absolutePath).toBe(storage.getPath(origStorageUid));
    expect(info?.skipPathExtraction).toBe(true);
  });
});
