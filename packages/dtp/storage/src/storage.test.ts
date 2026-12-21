import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildStoragePath, resolveDate } from "./path-builder.js";
import { LocalStorageProvider } from "./providers/local-storage-provider.js";

const CREATED_AT = new Date("2026-12-18T09:30:00.000Z");
const tempDirs: string[] = [];

const createTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "dtp-storage-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("buildStoragePath", () => {
  it("builds all six DTP storage type paths", () => {
    expect(buildStoragePath("dtp-doc", "c1", "u1", "json")).toBe(
      "doc/c1/u1.json",
    );
    expect(buildStoragePath("dtp-doc-template", "c1", "u1", "json")).toBe(
      "doc-template/c1/u1.json",
    );
    expect(
      buildStoragePath("dtp-book-pdf", "c1", "u1", "pdf", {
        createdAt: CREATED_AT,
      }),
    ).toBe("book-pdf/c1/2026/12/18/u1.pdf");
    expect(
      buildStoragePath("dtp-asset-orig", "c1", "u1", "jpg", {
        createdAt: CREATED_AT,
      }),
    ).toBe("asset-orig/c1/2026/12/18/u1.jpg");
    expect(
      buildStoragePath("dtp-asset-proxy", "c1", "u1", "png", {
        createdAt: CREATED_AT,
      }),
    ).toBe("asset-proxy/c1/2026/12/18/u1.png");
    expect(buildStoragePath("dtp-font", "c1", "u1", "ttf")).toBe(
      "font/c1/u1.ttf",
    );
    expect(
      buildStoragePath("dtp-book-package", "c1", "u1", "zip", {
        createdAt: CREATED_AT,
      }),
    ).toBe("dtp-book-package/c1/2026/12/18/u1.zip");
  });
});

describe("resolveDate", () => {
  it("throws when a date-partitioned type is missing dates.createdAt", () => {
    expect(() => resolveDate("dtp-book-pdf")).toThrow(
      /Storage type "dtp-book-pdf" requires dates\.createdAt/,
    );
  });

  it("returns undefined for non-partitioned types", () => {
    expect(resolveDate("dtp-doc")).toBeUndefined();
    expect(resolveDate("dtp-font")).toBeUndefined();
  });
});

describe("LocalStorageProvider", () => {
  it("round-trips save → read → delete and treats delete as idempotent", async () => {
    const baseDir = await createTempDir();
    const storage = new LocalStorageProvider(baseDir);
    const payload = Buffer.from('{"hello":"dtp"}');

    const relativePath = await storage.save(
      "dtp-doc",
      "company-1",
      "doc-1",
      payload,
      "json",
    );
    expect(relativePath).toBe("doc/company-1/doc-1.json");
    expect(await storage.read(relativePath)).toEqual(payload);

    await storage.delete(relativePath);
    await expect(storage.delete(relativePath)).resolves.toBeUndefined();
  });

  it("copies a raw local file into storage", async () => {
    const baseDir = await createTempDir();
    const sourceDir = await createTempDir();
    const sourcePath = join(sourceDir, "source.bin");
    const content = Buffer.from("raw-copy-payload");
    await writeFile(sourcePath, content);

    const storage = new LocalStorageProvider(baseDir);
    await storage.copyRaw("copied/file.bin", sourcePath);

    const copied = await readFile(storage.getPath("copied/file.bin"));
    expect(copied).toEqual(content);
  });

  it("rejects path traversal and unsafe save segments", async () => {
    const baseDir = await createTempDir();
    const storage = new LocalStorageProvider(baseDir);

    expect(() => storage.getPath("../escape.json")).toThrow(/traversal/i);
    expect(() => storage.getPath("/etc/passwd")).toThrow(/absolute path/i);
    expect(() => storage.getPath(".")).toThrow(/empty path/i);
    expect(() => storage.getPath("doc/a\0b.json")).toThrow(/null byte/i);
    expect(() => storage.getPath("doc\\escape.json")).toThrow(/backslash/i);
    expect(() => storage.getPath("C:escape.json")).toThrow(/colon/i);
    await expect(
      storage.save("dtp-doc", "../c1", "doc-1", Buffer.from("{}"), "json"),
    ).rejects.toThrow(/Unsafe storage companyUid/);
    await expect(
      storage.save("dtp-doc", "c1", "a/b", Buffer.from("{}"), "json"),
    ).rejects.toThrow(/Unsafe storage uid/);
  });

  it("formats date-partitioned paths using UTC regardless of local timezone", () => {
    const lateUtc = new Date("2026-12-31T23:30:00.000Z");
    expect(
      buildStoragePath("dtp-book-pdf", "c1", "u1", "pdf", {
        createdAt: lateUtc,
      }),
    ).toBe("book-pdf/c1/2026/12/31/u1.pdf");
  });
});

describe("validateExtension", () => {
  it("rejects pdf for dtp-doc and accepts png for dtp-asset-proxy", async () => {
    const baseDir = await createTempDir();
    const storage = new LocalStorageProvider(baseDir);

    expect(() => storage.validateExtension("dtp-doc", "pdf")).toThrow(
      /Invalid dtp-doc extension/,
    );
    expect(() => storage.validateExtension("dtp-doc-template", "pdf")).toThrow(
      /Invalid dtp-doc-template extension/,
    );
    expect(() =>
      storage.validateExtension("dtp-doc-template", "json"),
    ).not.toThrow();
    expect(() =>
      storage.validateExtension("dtp-asset-proxy", "png"),
    ).not.toThrow();
  });
});
