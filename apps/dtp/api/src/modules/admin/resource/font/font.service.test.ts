import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { buildStoragePath } from "@publix/dtp-storage";
import { storage } from "@/lib/storage";
import { FontService } from "./font.service";

const companyUids: string[] = [];
const fontPaths: string[] = [];
const service = new FontService();

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(fontPaths.map((path) => storage.delete(path)));
});

describe("FontService upload", () => {
  it("saves the font file at the buildStoragePath-derived location", async () => {
    const company = await prisma.company.create({ data: { name: `Font Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    const buffer = Buffer.from("dummy-font-bytes");

    const font = await service.upload(
      company.uid,
      { name: "TestFont", sort: 0, isUse: true },
      { buffer, originalName: "TestFont.ttf" },
    );

    const relativePath = buildStoragePath("dtp-font", company.uid, font.uid, "ttf");
    fontPaths.push(relativePath);
    expect(await readFile(storage.getPath(relativePath))).toEqual(buffer);
    expect(font.fileName).toBe("TestFont.ttf");
    expect(font.fileSize).toBe(buffer.length);
    expect(font.extension).toBe("ttf");
  });

  it("rejects an unsupported extension with 400", async () => {
    const company = await prisma.company.create({ data: { name: `Font Test ${randomUUID()}` } });
    companyUids.push(company.uid);

    await expect(
      service.upload(
        company.uid,
        { name: "BadFont", sort: 0, isUse: true },
        { buffer: Buffer.from("x"), originalName: "BadFont.exe" },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("updates fileName along with metadata", async () => {
    const company = await prisma.company.create({ data: { name: `Font Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    const font = await service.upload(
      company.uid,
      { name: "RenameFont", sort: 0, isUse: true },
      { buffer: Buffer.from("x"), originalName: "RenameFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    const updated = await service.update(company.uid, font.uid, { fileName: "Renamed.ttf" });

    expect(updated.fileName).toBe("Renamed.ttf");
    expect(updated.name).toBe("RenameFont");
  });
});
