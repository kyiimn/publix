import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { buildStoragePath } from "@publix/dtp-storage";
import { storage } from "@/lib/storage";
import { FontService } from "@/modules/admin/resource/font/font.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { ResourceService } from "./resource.service";

const makeTestUser = (companyUid: string, companyRole: AuthUserEntity["companyRole"], uid = randomUUID()): AuthUserEntity => ({
  uid,
  loginId: `user-${uid.slice(0, 8)}`,
  name: "Test User",
  email: null,
  companyUid,
  deptUid: null,
  companyName: "Test Company",
  deptName: null,
  companyRole,
  isUse: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const companyUids: string[] = [];
const fontPaths: string[] = [];
const fontService = new FontService();
const resourceService = new ResourceService();

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(fontPaths.map((path) => storage.delete(path)));
});

describe("ResourceService.readFontFile", () => {
  it("streams the stored font bytes with a font content type", async () => {
    const company = await prisma.company.create({ data: { name: `Resource Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    const buffer = Buffer.from("resource-font-bytes");

    const font = await fontService.upload(
      company.uid,
      { name: "ResourceFont", sort: 0, isUse: true },
      { buffer, originalName: "ResourceFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    const file = await resourceService.readFontFile(company.uid, makeTestUser(company.uid, "MEMBER"), font.uid);
    expect(file.buffer).toEqual(buffer);
    expect(file.contentType).toBe("font/ttf");
    expect(file.fileName).toBe("ResourceFont.ttf");
  });

  it("rejects fonts owned by another company with 404", async () => {
    const owner = await prisma.company.create({ data: { name: `Resource Owner ${randomUUID()}` } });
    const other = await prisma.company.create({ data: { name: `Resource Other ${randomUUID()}` } });
    companyUids.push(owner.uid, other.uid);
    const font = await fontService.upload(
      owner.uid,
      { name: "PrivateFont", sort: 0, isUse: true },
      { buffer: Buffer.from("private-font"), originalName: "PrivateFont.otf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", owner.uid, font.uid, "otf"));

    await expect(
      resourceService.readFontFile(other.uid, makeTestUser(other.uid, "ADMIN"), font.uid),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects title-private font download for a member without title role", async () => {
    const company = await prisma.company.create({ data: { name: `Resource Title ${randomUUID()}` } });
    companyUids.push(company.uid);
    const title = await prisma.title.create({
      data: {
        companyUid: company.uid,
        name: `PrivateTitle-${randomUUID()}`,
        publicationType: "BOOK",
      },
    });
    const font = await fontService.upload(
      company.uid,
      { name: "TitlePrivateFont", sort: 0, isUse: true, titleUid: title.uid },
      { buffer: Buffer.from("title-font"), originalName: "TitlePrivateFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    await expect(
      resourceService.readFontFile(company.uid, makeTestUser(company.uid, "MEMBER"), font.uid),
    ).rejects.toMatchObject({ status: 403 });
  });
});
