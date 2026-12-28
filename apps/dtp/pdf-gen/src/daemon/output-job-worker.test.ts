import { randomUUID } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import JSZip from "jszip";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from "pdf-lib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma, type Prisma } from "@publix/dtp-db";
import { PDFX4_OUTPUT_INTENT_PRESETS, validatePdfx4, type SpotColorPolicy } from "@publix/pdf-renderer";
import { storage } from "../lib/storage.js";

const workerLoggerWarnSpy = vi.hoisted(() => vi.fn());
vi.mock("@publix/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@publix/core")>();
  return {
    ...actual,
    createLogger: (context: string) => {
      const instance = actual.createLogger(context);
      if (context === "OutputJobWorker") {
        return {
          ...instance,
          warn: (...args: Parameters<typeof instance.warn>) => {
            workerLoggerWarnSpy(...args);
            instance.warn(...args);
          },
        };
      }
      return instance;
    },
  };
});

const generateDtpDocumentPdfSpy = vi.hoisted(() => vi.fn());
vi.mock("../document-pdf/dtp-generate-document-pdf.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../document-pdf/dtp-generate-document-pdf.js")>();
  generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
  return {
    ...actual,
    generateDtpDocumentPdf: generateDtpDocumentPdfSpy,
  };
});

const generateBookPdfSpy = vi.hoisted(() => vi.fn());
vi.mock("@publix/pdf-renderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@publix/pdf-renderer")>();
  generateBookPdfSpy.mockImplementation(actual.generateBookPdf);
  return {
    ...actual,
    generateBookPdf: generateBookPdfSpy,
  };
});

import { claimNextJob, reapStaleJobs, runClaimedJob, runOnce } from "./output-job-worker.js";

const WORKER_TEST_DIR = dirname(fileURLToPath(import.meta.url));
const WORKER_ICC_DIR = resolve(WORKER_TEST_DIR, "../../icc");

const companyUids: string[] = [];
const savedStorageUids: string[] = [];

const decodePdfStringValue = (value: unknown): string | null => {
  if (value instanceof PDFString) return value.decodeText();
  if (value instanceof PDFHexString) return value.decodeText();
  return null;
};

const assertPdfx4Artifact = async (
  storageUid: string,
  presetId: "wan-ifra-newspaper26v5" | "fogra39" | "japan-color-2001-coated",
  spotColorPolicy?: SpotColorPolicy,
): Promise<void> => {
  const pdfPath = storage.getPath(storageUid);
  const report = await validatePdfx4(
    pdfPath,
    spotColorPolicy !== undefined ? { spotColorPolicy } : undefined,
  );
  expect(report.violations).toEqual([]);
  expect(report.passed).toBe(true);

  const bytes = await readFile(pdfPath);
  const doc = await PDFDocument.load(bytes);
  const outputIntents = doc.catalog.lookupMaybe(PDFName.of("OutputIntents"), PDFArray);
  expect(outputIntents).toBeDefined();
  const intentDict = outputIntents?.lookupMaybe(0, PDFDict);
  expect(intentDict).toBeDefined();

  const expected = PDFX4_OUTPUT_INTENT_PRESETS[presetId];
  const actualIdentifier = decodePdfStringValue(intentDict?.lookup(PDFName.of("OutputConditionIdentifier")));
  expect(actualIdentifier).toBe(expected.outputConditionIdentifier);

  const profileObj = intentDict?.lookup(PDFName.of("DestOutputProfile"));
  expect(profileObj).toBeInstanceOf(PDFRawStream);
  if (!(profileObj instanceof PDFRawStream)) return;
  const filter = profileObj.dict.get(PDFName.of("Filter"));
  const rawContents = profileObj.getContents();
  const decodedIcc =
    filter instanceof PDFName && filter.asString() === "/FlateDecode"
      ? inflateSync(rawContents)
      : rawContents;
  const expectedIcc = await readFile(resolve(WORKER_ICC_DIR, expected.fileName));
  expect(Buffer.compare(Buffer.from(decodedIcc), expectedIcc)).toBe(0);
};

type SeedOptions = {
  content: unknown;
  status?: "QUEUED" | "RUNNING";
  heartbeatAt?: Date;
  maxConcurrentOutputs?: number;
};

const seedJob = async (options: SeedOptions): Promise<{ companyUid: string; jobUid: string; documentUid: string }> => {
  const company = await prisma.company.create({ data: { name: `Worker Test ${randomUUID()}` } });
  companyUids.push(company.uid);
  await prisma.companyLimit.create({
    data: {
      companyUid: company.uid,
      maxConcurrentOutputs: options.maxConcurrentOutputs ?? 1,
    },
  });
  const title = await prisma.title.create({
    data: { companyUid: company.uid, name: `Worker Title ${randomUUID()}` },
  });
  const edition = await prisma.edition.create({
    data: { companyUid: company.uid, titleUid: title.uid, name: `Worker Edition ${randomUUID()}` },
  });
  const documentUid = randomUUID();
  const storageUid = await storage.save(
    "dtp-doc",
    company.uid,
    documentUid,
    Buffer.from(JSON.stringify(options.content)),
    "json",
  );
  savedStorageUids.push(storageUid);
  await prisma.document.create({
    data: {
      uid: documentUid,
      companyUid: company.uid,
      editionUid: edition.uid,
      title: "Worker Doc",
      storageUid,
    },
  });
  const job = await prisma.outputJob.create({
    data: {
      companyUid: company.uid,
      editionUid: edition.uid,
      targetType: "DOCUMENT",
      documentUid,
      status: options.status ?? "QUEUED",
      ...(options.heartbeatAt !== undefined && { heartbeatAt: options.heartbeatAt }),
    },
  });
  return { companyUid: company.uid, jobUid: job.uid, documentUid };
};

const documentFixture = () => {
  const width = 100;
  const height = 100;
  return {
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: { fontSize: 4, fontFamily: "Unused" },
    pages: [
      {
        width,
        height,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: { fontSize: 4, fontFamily: "Unused" },
        children: [],
      },
    ],
  };
};

const writePlaceholderPdf = async (): Promise<string> => {
  const path = join(tmpdir(), `dtp-worker-${randomUUID()}.pdf`);
  await writeFile(path, "%PDF-1.4\n");
  return path;
};

afterAll(async () => {
  const jobs = companyUids.length === 0
    ? []
    : await prisma.outputJob.findMany({
        where: { companyUid: { in: companyUids } },
        select: { pdfStorageUid: true },
      });
  for (const job of jobs) {
    if (job.pdfStorageUid !== null) savedStorageUids.push(job.pdfStorageUid);
  }
  await Promise.all(savedStorageUids.map((uid) => storage.delete(uid).catch(() => undefined)));
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("output-job-worker", () => {
  it("claims and completes a valid DOCUMENT job with PDF output and progress 100", async () => {
    const seeded = await seedJob({ content: documentFixture() });

    const claimedUid = await runOnce("worker-test-1");
    expect(claimedUid).toBe(seeded.jobUid);

    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("COMPLETED");
    expect(job?.progress).toBe(100);
    expect(job?.totalPdfPages).toBe(1);
    expect(job?.bytes).not.toBeNull();
    expect((job?.bytes ?? 0n) > 0n).toBe(true);
    expect(job?.finishedAt).not.toBeNull();
    expect(job?.pdfStorageUid).not.toBeNull();
    if (job === null || job.pdfStorageUid === null || job.bytes === null) {
      throw new Error("Expected completed job with pdfStorageUid and bytes");
    }
    const pdfStat = await stat(storage.getPath(job.pdfStorageUid));
    expect(pdfStat.size).toBe(Number(job.bytes));
  });

  it("fails broken content with CONTENT_INVALID and records error fields", async () => {
    const seeded = await seedJob({ content: {} });

    await expect(runOnce("worker-test-2")).resolves.toBe(seeded.jobUid);

    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("FAILED");
    expect(job?.errorCode).toBe("CONTENT_INVALID");
    expect(job?.errorMessage).toBeTruthy();
    expect(job?.finishedAt).not.toBeNull();
  });

  it("reaps RUNNING jobs whose heartbeat expired as WORKER_TIMEOUT", async () => {
    const seeded = await seedJob({
      content: documentFixture(),
      status: "RUNNING",
      heartbeatAt: new Date(Date.now() - 10 * 60 * 1000),
    });

    const reaped = await reapStaleJobs(300);
    expect(reaped).toBeGreaterThanOrEqual(1);

    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("FAILED");
    expect(job?.errorCode).toBe("WORKER_TIMEOUT");
    expect(job?.finishedAt).not.toBeNull();
  });

  it("does not claim jobs for a company with maxConcurrentOutputs 0", async () => {
    const seeded = await seedJob({ content: documentFixture(), maxConcurrentOutputs: 0 });

    await expect(claimNextJob("worker-test-4")).resolves.toBeNull();
    await expect(claimNextJob("worker-test-4")).resolves.toBeNull();

    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("QUEUED");
  });

  it("lets exactly one of two concurrent workers claim a single job", async () => {
    const seeded = await seedJob({ content: documentFixture() });

    const [first, second] = await Promise.all([
      claimNextJob("worker-a"),
      claimNextJob("worker-b"),
    ]);
    const claimed = [first, second].filter((job) => job !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.uid).toBe(seeded.jobUid);

    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("RUNNING");
  });

  it("claims and completes a valid BOOK job with PDF output and progress 100", async () => {
    const company = await prisma.company.create({ data: { name: `Book Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({
      data: { companyUid: company.uid, maxConcurrentOutputs: 1 },
    });
    const title = await prisma.title.create({
      data: { companyUid: company.uid, name: `Book Title ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Book Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Book ${randomUUID()}` },
    });
    for (const order of [0, 1]) {
      const documentUid = randomUUID();
      const storageUid = await storage.save(
        "dtp-doc",
        company.uid,
        documentUid,
        Buffer.from(JSON.stringify(documentFixture())),
        "json",
      );
      savedStorageUids.push(storageUid);
      await prisma.document.create({
        data: {
          uid: documentUid,
          companyUid: company.uid,
          editionUid: edition.uid,
          title: `Book Doc ${order}`,
          storageUid,
        },
      });
      await prisma.bookDocument.create({
        data: { bookUid: book.uid, documentUid, sortOrder: order },
      });
    }
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        status: "QUEUED",
      },
    });

    const claimedUid = await runOnce("worker-test-book");
    expect(claimedUid).toBe(job.uid);

    const done = await prisma.outputJob.findUnique({ where: { uid: job.uid } });
    expect(done?.status).toBe("COMPLETED");
    expect(done?.progress).toBe(100);
    expect(done?.totalPdfPages).toBe(2);
    expect(done?.bytes).not.toBeNull();
    expect(done?.pdfStorageUid).not.toBeNull();
    if (done === null || done.pdfStorageUid === null || done.bytes === null) {
      throw new Error("Expected completed book job with pdfStorageUid and bytes");
    }
    const pdfStat = await stat(storage.getPath(done.pdfStorageUid));
    expect(pdfStat.size).toBe(Number(done.bytes));
  });

  it("forwards options.outputMode ('spreads') to generateBookPdf and reports CONTENT_INVALID for corrupt BOOK JSON", async () => {
    const company = await prisma.company.create({ data: { name: `Book Mode Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({
      data: { companyUid: company.uid, maxConcurrentOutputs: 1 },
    });
    const title = await prisma.title.create({
      data: { companyUid: company.uid, name: `Book Mode Title ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Book Mode Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Book Mode ${randomUUID()}` },
    });
    const twoPageDoc = {
      ...documentFixture(),
      spreadPages: 2,
      pages: [
        { ...documentFixture().pages[0], id: "p1", pageNumber: 2 },
        { ...documentFixture().pages[0], id: "p2", pageNumber: 3 },
      ],
    };
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(twoPageDoc)),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Spread Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const spreadJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { outputMode: "spreads" },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-spreads")).toBe(spreadJob.uid);
    const spreadDone = await prisma.outputJob.findUnique({ where: { uid: spreadJob.uid } });
    expect(spreadDone?.status).toBe("COMPLETED");
    // Pages 2 & 3 merge into a single 2-up spread record when outputMode='spreads' is honored.
    expect(spreadDone?.totalPdfPages).toBe(1);

    // Corrupt book doc content must fail with CONTENT_INVALID, not RENDER_FAILED.
    const badBook = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Bad Book ${randomUUID()}` },
    });
    const badDocUid = randomUUID();
    const badStorage = await storage.save("dtp-doc", company.uid, badDocUid, Buffer.from("{bad json"), "json");
    savedStorageUids.push(badStorage);
    await prisma.document.create({
      data: { uid: badDocUid, companyUid: company.uid, editionUid: edition.uid, title: "Bad Doc", storageUid: badStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: badBook.uid, documentUid: badDocUid, sortOrder: 0 },
    });
    const badJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: badBook.uid,
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-bad-book")).toBe(badJob.uid);
    const badDone = await prisma.outputJob.findUnique({ where: { uid: badJob.uid } });
    expect(badDone?.status).toBe("FAILED");
    expect(badDone?.errorCode).toBe("CONTENT_INVALID");
  });

  it("honors options.documentUids subset and rejects invalid documentUids", async () => {
    const company = await prisma.company.create({ data: { name: `Book Subset Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({
      data: { companyUid: company.uid, maxConcurrentOutputs: 1 },
    });
    const title = await prisma.title.create({
      data: { companyUid: company.uid, name: `Subset Title ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Subset Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Subset Book ${randomUUID()}` },
    });
    const docUids: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      const docUid = randomUUID();
      const storageUid = await storage.save(
        "dtp-doc",
        company.uid,
        docUid,
        Buffer.from(JSON.stringify(documentFixture())),
        "json",
      );
      savedStorageUids.push(storageUid);
      await prisma.document.create({
        data: {
          uid: docUid,
          companyUid: company.uid,
          editionUid: edition.uid,
          title: `Subset Doc ${index}`,
          storageUid,
        },
      });
      await prisma.bookDocument.create({
        data: { bookUid: book.uid, documentUid: docUid, sortOrder: index },
      });
      docUids.push(docUid);
    }
    const firstDocUid = docUids[0];
    if (firstDocUid === undefined) throw new Error("expected first subset doc uid");
    const subsetJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { documentUids: [firstDocUid] },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-subset")).toBe(subsetJob.uid);
    const subsetDone = await prisma.outputJob.findUnique({ where: { uid: subsetJob.uid } });
    expect(subsetDone?.status).toBe("COMPLETED");
    expect(subsetDone?.totalPdfPages).toBe(1);

    const invalidJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { documentUids: "not-an-array" },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-subset-invalid")).toBe(invalidJob.uid);
    const invalidDone = await prisma.outputJob.findUnique({ where: { uid: invalidJob.uid } });
    expect(invalidDone?.status).toBe("FAILED");
    expect(invalidDone?.errorCode).toBe("CONTENT_INVALID");

    const nonUuidDocJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { documentUids: ["not-a-uuid"] },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-subset-non-uuid")).toBe(nonUuidDocJob.uid);
    const nonUuidDocDone = await prisma.outputJob.findUnique({ where: { uid: nonUuidDocJob.uid } });
    expect(nonUuidDocDone?.status).toBe("FAILED");
    expect(nonUuidDocDone?.errorCode).toBe("CONTENT_INVALID");

    const badPresetJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { resolvedFromPresetUid: "not-a-uuid" },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-preset-non-uuid")).toBe(badPresetJob.uid);
    const badPresetDone = await prisma.outputJob.findUnique({ where: { uid: badPresetJob.uid } });
    expect(badPresetDone?.status).toBe("FAILED");
    expect(badPresetDone?.errorCode).toBe("CONTENT_INVALID");
  });

  it("packages a book handoff zip with deduped fonts/assets, instructions and subset support", async () => {
    const company = await prisma.company.create({ data: { name: `Package Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({
      data: { companyUid: company.uid, maxConcurrentOutputs: 1 },
    });
    const title = await prisma.title.create({
      data: { companyUid: company.uid, name: `Package Title ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Package Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Package Book ${randomUUID()}` },
    });

    const font = await prisma.font.create({
      data: {
        companyUid: company.uid,
        name: "BookFont",
        fileName: "bookfont.ttf",
        fileSize: 10,
        extension: "ttf",
        sort: 0,
      },
    });
    await storage.save("dtp-font", company.uid, font.uid, Buffer.from("font-bytes"), "ttf");

    const createAsset = async (label: string): Promise<string> => {
      const asset = await prisma.asset.create({
        data: { companyUid: company.uid, name: label, mimeType: "image/png" },
      });
      const origStorageUid = await storage.save(
        "dtp-asset-orig",
        company.uid,
        randomUUID(),
        Buffer.from(`${label}-orig`),
        "png",
        { createdAt: new Date() },
      );
      const proxyStorageUid = await storage.save(
        "dtp-asset-proxy",
        company.uid,
        randomUUID(),
        Buffer.from(`${label}-proxy`),
        "png",
        { createdAt: new Date() },
      );
      await prisma.assetVersion.create({
        data: {
          assetUid: asset.uid,
          versionNo: 1,
          origStorageUid,
          proxyStorageUid,
          widthPx: 10,
          heightPx: 10,
          bytes: 10n,
          sha256: "a".repeat(64),
        },
      });
      return asset.uid;
    };
    const sharedAssetUid = await createAsset("shared");
    const unplacedAssetUid = await createAsset("unplaced");
    const sharedUrl = `dtp-asset/${sharedAssetUid}/1`;

    const packageDoc = (imageUrl?: string) => {
      const base = documentFixture();
      if (imageUrl === undefined) return base;
      return {
        ...base,
        pages: [
          {
            ...base.pages[0],
            children: [
              {
                id: "img-frame",
                type: "frame",
                position: "absolute",
                left: 0,
                top: 0,
                width: 50,
                height: 50,
                children: {
                  id: "img-1",
                  type: "image",
                  url: imageUrl,
                  x: 0,
                  y: 0,
                  width: 50,
                  height: 50,
                },
              },
            ],
          },
        ],
      };
    };

    const docUids: string[] = [];
    for (let order = 0; order < 3; order += 1) {
      const docUid = randomUUID();
      const storageUid = await storage.save(
        "dtp-doc",
        company.uid,
        docUid,
        Buffer.from(JSON.stringify(packageDoc(order < 2 ? sharedUrl : undefined))),
        "json",
      );
      savedStorageUids.push(storageUid);
      await prisma.document.create({
        data: {
          uid: docUid,
          companyUid: company.uid,
          editionUid: edition.uid,
          title: `Chapter ${order + 1}`,
          storageUid,
        },
      });
      await prisma.bookDocument.create({
        data: { bookUid: book.uid, documentUid: docUid, sortOrder: order },
      });
      docUids.push(docUid);
    }

    const fullJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-package")).toBe(fullJob.uid);
    const fullDone = await prisma.outputJob.findUniqueOrThrow({ where: { uid: fullJob.uid } });
    expect(fullDone.status).toBe("COMPLETED");
    expect(fullDone.pdfStorageUid).not.toBeNull();
    expect(fullDone.bytes).not.toBeNull();
    if (fullDone.pdfStorageUid === null) throw new Error("expected package storage path");
    expect(fullDone.pdfStorageUid.startsWith("dtp-book-package/")).toBe(true);
    const zipBuffer = await storage.read(fullDone.pdfStorageUid);
    expect(BigInt(zipBuffer.length)).toBe(fullDone.bytes);
    const zip = await JSZip.loadAsync(zipBuffer);
    const paths = Object.keys(zip.files).filter((entryPath) => !entryPath.endsWith("/"));
    const fontEntries = paths.filter((entryPath) => entryPath.startsWith("fonts/"));
    const assetEntries = paths.filter((entryPath) => entryPath.startsWith("assets/"));
    const chapterEntries = paths.filter((entryPath) => entryPath.startsWith("chapters/"));
    expect(fontEntries).toEqual(["fonts/BookFont.ttf"]);
    expect(assetEntries).toEqual([`assets/${sharedAssetUid}_v1.png`]);
    expect(paths.some((entryPath) => entryPath.includes(unplacedAssetUid))).toBe(false);
    expect(chapterEntries).toHaveLength(3);

    const manifestPath = `${book.name}.pubxbook`;
    expect(paths).toContain(manifestPath);
    const manifestRaw = await zip.file(manifestPath)?.async("string");
    expect(manifestRaw).toBeTruthy();
    const manifest = JSON.parse(manifestRaw ?? "{}") as {
      schemaVersion: number;
      book: { documents: Array<{ sourceRef: string; title: string }> };
    };
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.book.documents.map((doc) => doc.title)).toEqual([
      "Chapter 1",
      "Chapter 2",
      "Chapter 3",
    ]);
    for (const doc of manifest.book.documents) {
      expect(paths).toContain(doc.sourceRef);
      const chapterRaw = await zip.file(doc.sourceRef)?.async("string");
      expect(() => JSON.parse(chapterRaw ?? "")).not.toThrow();
    }
    const instructions = (await zip.file("Instructions.txt")?.async("string")) ?? "";
    expect(instructions).toContain(book.name);
    expect(instructions).toContain("Chapter 1");
    expect(instructions).toContain("BookFont.ttf");
    expect(instructions).toContain(`${sharedAssetUid}_v1.png`);

    const thirdDocUid = docUids[2];
    if (thirdDocUid === undefined) throw new Error("expected third doc uid");
    const subsetJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: { documentUids: [thirdDocUid] },
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-test-package-subset")).toBe(subsetJob.uid);
    const subsetDone = await prisma.outputJob.findUniqueOrThrow({ where: { uid: subsetJob.uid } });
    expect(subsetDone.status).toBe("COMPLETED");
    if (subsetDone.pdfStorageUid === null) throw new Error("expected subset package path");
    const subsetZip = await JSZip.loadAsync(await storage.read(subsetDone.pdfStorageUid));
    const subsetPaths = Object.keys(subsetZip.files).filter((entryPath) => !entryPath.endsWith("/"));
    expect(subsetPaths.filter((entryPath) => entryPath.startsWith("chapters/"))).toHaveLength(1);
    expect(subsetPaths.filter((entryPath) => entryPath.startsWith("assets/"))).toHaveLength(0);
    const subsetManifest = JSON.parse(
      (await subsetZip.file(manifestPath)?.async("string")) ?? "{}",
    ) as { book: { styleSourceDocumentId?: string; documents: Array<{ id: string; title: string }> } };
    expect(subsetManifest.book.documents.map((doc) => doc.title)).toEqual(["Chapter 3"]);
    expect(subsetManifest.book.styleSourceDocumentId).toBe(thirdDocUid);
  });

  it("enforces maxConcurrentOutputs across different queued jobs", async () => {
    const seeded = await seedJob({ content: documentFixture(), maxConcurrentOutputs: 1 });
    const source = await prisma.document.findUniqueOrThrow({ where: { uid: seeded.documentUid } });
    const secondDocumentUid = randomUUID();
    const secondStorageUid = await storage.save(
      "dtp-doc",
      seeded.companyUid,
      secondDocumentUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(secondStorageUid);
    await prisma.document.create({
      data: {
        uid: secondDocumentUid,
        companyUid: seeded.companyUid,
        editionUid: source.editionUid,
        title: "Second Worker Doc",
        storageUid: secondStorageUid,
      },
    });
    const secondJob = await prisma.outputJob.create({
      data: {
        companyUid: seeded.companyUid,
        editionUid: source.editionUid,
        targetType: "DOCUMENT",
        documentUid: secondDocumentUid,
        status: "QUEUED",
      },
    });

    const claimed = await Promise.all([
      claimNextJob("worker-cap-a"),
      claimNextJob("worker-cap-b"),
    ]);
    expect(claimed.filter((job) => job !== null)).toHaveLength(1);

    const statuses = await prisma.outputJob.findMany({
      where: { uid: { in: [seeded.jobUid, secondJob.uid] } },
      select: { status: true },
    });
    expect(statuses.filter((job) => job.status === "RUNNING")).toHaveLength(1);
    expect(statuses.filter((job) => job.status === "QUEUED")).toHaveLength(1);
  });

  it("rejects invalid pdfx4 formats and unknown preset IDs with CONTENT_INVALID", async () => {
    const invalidFormat = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: invalidFormat.jobUid },
      data: { options: { pdfx4: "not-an-object" } },
    });
    expect(await runOnce("worker-pdfx4-format")).toBe(invalidFormat.jobUid);
    const formatJob = await prisma.outputJob.findUnique({ where: { uid: invalidFormat.jobUid } });
    expect(formatJob?.status).toBe("FAILED");
    expect(formatJob?.errorCode).toBe("CONTENT_INVALID");

    const unknown = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: unknown.jobUid },
      data: { options: { pdfx4: { outputIntent: "unknown-preset" } } },
    });
    expect(await runOnce("worker-pdfx4-unknown")).toBe(unknown.jobUid);
    const unknownJob = await prisma.outputJob.findUnique({ where: { uid: unknown.jobUid } });
    expect(unknownJob?.status).toBe("FAILED");
    expect(unknownJob?.errorCode).toBe("CONTENT_INVALID");
  });

  it("fails with RENDER_FAILED when the PDF/X-4 ICC file is missing and saves no artifact", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: seeded.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39" } } },
    });
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = join(tmpdir(), "no-such-icc-dir");
    try {
      expect(await runOnce("worker-pdfx4-missing-icc")).toBe(seeded.jobUid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("FAILED");
    expect(job?.errorCode).toBe("RENDER_FAILED");
    expect(job?.pdfStorageUid).toBeNull();
    expect(job?.errorMessage).toContain("ICC file is missing");
    expect(job?.errorMessage).toContain("fogra39");
  });

  it("renders DOCUMENT with the requested PDF/X-4 OutputIntent ICC (fogra39 and wan-ifra-newspaper26v5)", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: seeded.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" } } },
    });
    const newspaper = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: newspaper.jobUid },
      data: { options: { pdfx4: { outputIntent: "wan-ifra-newspaper26v5" } } },
    });
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      const firstClaimed = await runOnce("worker-pdfx4-document");
      const secondClaimed = await runOnce("worker-pdfx4-document");
      expect(new Set([firstClaimed, secondClaimed])).toEqual(new Set([seeded.jobUid, newspaper.jobUid]));
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const job = await prisma.outputJob.findUniqueOrThrow({ where: { uid: seeded.jobUid } });
    expect(job.status).toBe("COMPLETED");
    expect(job.totalPdfPages).toBe(1);
    expect((job.bytes ?? 0n) > 0n).toBe(true);
    expect(job.pdfStorageUid).not.toBeNull();
    if (job.pdfStorageUid !== null) {
      await assertPdfx4Artifact(job.pdfStorageUid, "fogra39", "preserve");
    }
    const newspaperJob = await prisma.outputJob.findUniqueOrThrow({ where: { uid: newspaper.jobUid } });
    expect(newspaperJob.status).toBe("COMPLETED");
    expect(newspaperJob.totalPdfPages).toBe(1);
    expect((newspaperJob.bytes ?? 0n) > 0n).toBe(true);
    expect(newspaperJob.pdfStorageUid).not.toBeNull();
    if (newspaperJob.pdfStorageUid !== null) {
      await assertPdfx4Artifact(newspaperJob.pdfStorageUid, "wan-ifra-newspaper26v5");
    }
  });

  it("renders BOOK with the requested PDF/X-4 OutputIntent ICC and spotColorPolicy preserve", async () => {
    const company = await prisma.company.create({ data: { name: `Book PDFX4 Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Book PDFX4 Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Book PDFX4 Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Book PDFX4 ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Book PDFX4 Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { pdfx4: { outputIntent: "japan-color-2001-coated", spotColorPolicy: "preserve" } },
        status: "QUEUED",
      },
    });
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      expect(await runOnce("worker-pdfx4-book")).toBe(job.uid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const done = await prisma.outputJob.findUniqueOrThrow({ where: { uid: job.uid } });
    expect(done.status).toBe("COMPLETED");
    expect(done.totalPdfPages).toBe(1);
    expect((done.bytes ?? 0n) > 0n).toBe(true);
    expect(done.pdfStorageUid).not.toBeNull();
    if (done.pdfStorageUid !== null) {
      await assertPdfx4Artifact(done.pdfStorageUid, "japan-color-2001-coated", "preserve");
    }
  });

  it("does not load or validate PDF/X-4 ICC for BOOK_PACKAGE jobs", async () => {
    const company = await prisma.company.create({ data: { name: `Package PDFX4 Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Package PDFX4 Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Package PDFX4 Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Package PDFX4 ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Package Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: { pdfx4: { outputIntent: "unknown-malformed-preset" } },
        status: "QUEUED",
      },
    });
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = join(tmpdir(), "no-such-icc-dir");
    try {
      expect(await runOnce("worker-pdfx4-package")).toBe(job.uid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const done = await prisma.outputJob.findUniqueOrThrow({ where: { uid: job.uid } });
    expect(done.status).toBe("COMPLETED");
  });

  it("rejects non-object options, invalid spotColorPolicy, and unknown pdfx4 keys as CONTENT_INVALID", async () => {
    const arrayOpt = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: arrayOpt.jobUid },
      data: { options: ["not-an-object"] },
    });
    expect(await runOnce("worker-pdfx4-array-opt")).toBe(arrayOpt.jobUid);
    const arrayJob = await prisma.outputJob.findUnique({ where: { uid: arrayOpt.jobUid } });
    expect(arrayJob?.status).toBe("FAILED");
    expect(arrayJob?.errorCode).toBe("CONTENT_INVALID");

    const badPolicy = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: badPolicy.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39", spotColorPolicy: "drop-all" } } },
    });
    expect(await runOnce("worker-pdfx4-bad-policy")).toBe(badPolicy.jobUid);
    const policyJob = await prisma.outputJob.findUnique({ where: { uid: badPolicy.jobUid } });
    expect(policyJob?.status).toBe("FAILED");
    expect(policyJob?.errorCode).toBe("CONTENT_INVALID");

    const extraKey = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: extraKey.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39", unexpected: true } } },
    });
    expect(await runOnce("worker-pdfx4-extra-key")).toBe(extraKey.jobUid);
    const extraJob = await prisma.outputJob.findUnique({ where: { uid: extraKey.jobUid } });
    expect(extraJob?.status).toBe("FAILED");
    expect(extraJob?.errorCode).toBe("CONTENT_INVALID");
  });

  it("forwards pdfx.spotColorPolicy='preserve' to generateDtpDocumentPdf and rejects unknown top-level keys or explicit nulls", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: seeded.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" } } },
    });
    generateDtpDocumentPdfSpy.mockClear();
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      expect(await runOnce("worker-pdfx4-spot-policy")).toBe(seeded.jobUid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pdfx: expect.objectContaining({
          spotColorPolicy: "preserve",
          outputIntent: expect.objectContaining({ outputConditionIdentifier: "FOGRA39" }),
        }),
      }),
    );

    const unknownTopLevel = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: unknownTopLevel.jobUid },
      data: { options: { unexpectedTopLevel: true } },
    });
    expect(await runOnce("worker-options-unknown-top")).toBe(unknownTopLevel.jobUid);
    const unknownTopJob = await prisma.outputJob.findUnique({ where: { uid: unknownTopLevel.jobUid } });
    expect(unknownTopJob?.status).toBe("FAILED");
    expect(unknownTopJob?.errorCode).toBe("CONTENT_INVALID");

    const explicitNullField = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: explicitNullField.jobUid },
      data: { options: { pdfx4: null } },
    });
    expect(await runOnce("worker-options-null-field")).toBe(explicitNullField.jobUid);
    const nullFieldJob = await prisma.outputJob.findUnique({ where: { uid: explicitNullField.jobUid } });
    expect(nullFieldJob?.status).toBe("FAILED");
    expect(nullFieldJob?.errorCode).toBe("CONTENT_INVALID");
  });

  it("fails with RENDER_FAILED and leaves pdfStorageUid null when generateDtpDocumentPdf rejects with a PDF/X-4 validation error", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: seeded.jobUid },
      data: { options: { pdfx4: { outputIntent: "fogra39" } } },
    });
    const actual = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    generateDtpDocumentPdfSpy.mockRejectedValueOnce(new Error("PDF/X-4 validation failed: R-CS-RGB"));
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      expect(await runOnce("worker-pdfx4-render-fail")).toBe(seeded.jobUid);
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
    expect(job?.status).toBe("FAILED");
    expect(job?.errorCode).toBe("RENDER_FAILED");
    expect(job?.pdfStorageUid).toBeNull();
    expect(job?.errorMessage).toContain("R-CS-RGB");
  });

  it("uses attempt-unique storage paths so a stale worker cannot delete a winning worker artifact", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    const jobRow = await prisma.outputJob.findUniqueOrThrow({ where: { uid: seeded.jobUid } });
    const claimedBase = {
      uid: jobRow.uid,
      companyUid: jobRow.companyUid,
      editionUid: jobRow.editionUid,
      targetType: jobRow.targetType,
      bookUid: jobRow.bookUid,
      documentUid: jobRow.documentUid,
      options: jobRow.options,
      createdAt: jobRow.createdAt,
    };

    // Simulate winner completing the job before stale worker finishes.
    const winnerJob = await prisma.outputJob.update({
      where: { uid: jobRow.uid },
      data: { status: "RUNNING", workerId: "worker-winner", startedAt: new Date(), heartbeatAt: new Date() },
    });
    expect(winnerJob.workerId).toBe("worker-winner");
    await runClaimedJob(claimedBase, { workerId: "worker-winner" });

    const won = await prisma.outputJob.findUniqueOrThrow({ where: { uid: jobRow.uid } });
    expect(won.status).toBe("COMPLETED");
    expect(won.pdfStorageUid).not.toBeNull();
    if (won.pdfStorageUid === null) throw new Error("expected winner pdfStorageUid");
    const winnerStatBefore = await stat(storage.getPath(won.pdfStorageUid));

    // Stale worker attempts to finish the same job with a different workerId.
    await runClaimedJob(claimedBase, { workerId: "worker-stale" });

    const afterStale = await prisma.outputJob.findUniqueOrThrow({ where: { uid: jobRow.uid } });
    expect(afterStale.status).toBe("COMPLETED");
    expect(afterStale.pdfStorageUid).toBe(won.pdfStorageUid);
    const winnerStatAfter = await stat(storage.getPath(won.pdfStorageUid));
    expect(winnerStatAfter.size).toBe(winnerStatBefore.size);
  });

  it("skips fonts with unsafe extensions in BOOK_PACKAGE", async () => {
    const company = await prisma.company.create({ data: { name: `Unsafe Font Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Unsafe Font Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Unsafe Font Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Unsafe Font Book ${randomUUID()}` },
    });
    await prisma.font.create({
      data: {
        companyUid: company.uid,
        name: "BadFont",
        fileName: "badfont.ttf",
        fileSize: 10,
        extension: "../ttf",
        sort: 0,
      },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        status: "QUEUED",
      },
    });
    expect(await runOnce("worker-unsafe-font")).toBe(job.uid);
    const done = await prisma.outputJob.findUniqueOrThrow({ where: { uid: job.uid } });
    expect(done.status).toBe("COMPLETED");
    if (done.pdfStorageUid === null) throw new Error("expected package storage path");
    const zip = await JSZip.loadAsync(await storage.read(done.pdfStorageUid));
    expect(Object.keys(zip.files).filter((p) => p.startsWith("fonts/"))).toEqual([]);
  });

  it("falls back to default ICC dir for whitespace PDFX4_ICC_DIR and fails BOOK job when ICC is missing", async () => {
    const company = await prisma.company.create({ data: { name: `Book ICC Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Book ICC Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Book ICC Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Book ICC ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });

    const whitespaceJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { pdfx4: { outputIntent: "fogra39" } },
        status: "QUEUED",
      },
    });
    const missingIccJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { pdfx4: { outputIntent: "fogra39" } },
        status: "QUEUED",
      },
    });

    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = "   ";
    try {
      expect(await runOnce("worker-book-icc-default")).toBe(whitespaceJob.uid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const defaultDone = await prisma.outputJob.findUniqueOrThrow({ where: { uid: whitespaceJob.uid } });
    expect(defaultDone.status).toBe("COMPLETED");

    process.env.PDFX4_ICC_DIR = join(tmpdir(), "no-such-book-icc-dir");
    try {
      expect(await runOnce("worker-book-icc-missing")).toBe(missingIccJob.uid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const missingDone = await prisma.outputJob.findUniqueOrThrow({ where: { uid: missingIccJob.uid } });
    expect(missingDone.status).toBe("FAILED");
    expect(missingDone.errorCode).toBe("RENDER_FAILED");
    expect(missingDone.pdfStorageUid).toBeNull();
  });

  it("forwards pdfx1a with request flatten override to generateDtpDocumentPdf", async () => {
    const seeded = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: seeded.jobUid },
      data: {
        options: {
          pdfx1a: {
            outputIntent: "fogra39",
            spotColorPolicy: "preserve",
            flattenDpi: 144,
            flattenQuality: 90,
          },
        },
      },
    });
    generateDtpDocumentPdfSpy.mockClear();
    const placeholder = await writePlaceholderPdf();
    generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: placeholder, pageCount: 1 });
    const actual = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      expect(await runOnce("worker-pdfx1a-doc-override")).toBe(seeded.jobUid);
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pdfx1a: expect.objectContaining({
          outputIntent: expect.objectContaining({ outputConditionIdentifier: "FOGRA39" }),
          documentTitle: seeded.jobUid,
          documentKey: seeded.jobUid,
          spotColorPolicy: "preserve",
          flatten: { dpi: 144, quality: 90 },
        }),
      }),
    );
    const job = await prisma.outputJob.findUniqueOrThrow({ where: { uid: seeded.jobUid } });
    expect(job.status).toBe("COMPLETED");
  });

  it("forwards pdfx1a.version for DOCUMENT and BOOK jobs and omits the key when version is absent", async () => {
    const actualDoc = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    const actualBook = await vi.importActual<typeof import("@publix/pdf-renderer")>("@publix/pdf-renderer");
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      const versionDoc = await seedJob({ content: documentFixture() });
      await prisma.outputJob.update({
        where: { uid: versionDoc.jobUid },
        data: { options: { pdfx1a: { outputIntent: "fogra39", version: "2003" } } },
      });
      generateDtpDocumentPdfSpy.mockClear();
      generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: await writePlaceholderPdf(), pageCount: 1 });
      expect(await runOnce("worker-pdfx1a-version-doc")).toBe(versionDoc.jobUid);
      expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          pdfx1a: expect.objectContaining({ version: "2003" }),
        }),
      );

      const noVersionDoc = await seedJob({ content: documentFixture() });
      await prisma.outputJob.update({
        where: { uid: noVersionDoc.jobUid },
        data: { options: { pdfx1a: { outputIntent: "fogra39" } } },
      });
      generateDtpDocumentPdfSpy.mockClear();
      generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: await writePlaceholderPdf(), pageCount: 1 });
      expect(await runOnce("worker-pdfx1a-version-absent-doc")).toBe(noVersionDoc.jobUid);
      const absentDocArg = generateDtpDocumentPdfSpy.mock.calls[0]?.[0] as {
        pdfx1a?: Record<string, unknown>;
      };
      expect(absentDocArg.pdfx1a).toBeDefined();
      expect("version" in (absentDocArg.pdfx1a ?? {})).toBe(false);

      const company = await prisma.company.create({ data: { name: `Book PDFX1A Version Worker ${randomUUID()}` } });
      companyUids.push(company.uid);
      await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
      const title = await prisma.title.create({
        data: { companyUid: company.uid, name: `Book PDFX1A Version Title ${randomUUID()}` },
      });
      const edition = await prisma.edition.create({
        data: { companyUid: company.uid, titleUid: title.uid, name: `Book PDFX1A Version Edition ${randomUUID()}` },
      });
      const book = await prisma.book.create({
        data: { companyUid: company.uid, editionUid: edition.uid, name: `Book PDFX1A Version ${randomUUID()}` },
      });
      const docUid = randomUUID();
      const docStorage = await storage.save(
        "dtp-doc",
        company.uid,
        docUid,
        Buffer.from(JSON.stringify(documentFixture())),
        "json",
      );
      savedStorageUids.push(docStorage);
      await prisma.document.create({
        data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Book PDFX1A Version Doc", storageUid: docStorage },
      });
      await prisma.bookDocument.create({
        data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
      });

      const versionBookJob = await prisma.outputJob.create({
        data: {
          companyUid: company.uid,
          editionUid: edition.uid,
          targetType: "BOOK",
          bookUid: book.uid,
          options: { pdfx1a: { outputIntent: "japan-color-2001-coated", version: "2003" } },
          status: "QUEUED",
        },
      });
      generateBookPdfSpy.mockClear();
      generateBookPdfSpy.mockResolvedValue({
        pdfPath: await writePlaceholderPdf(),
        totalPdfPages: 1,
        bytes: 10,
      });
      expect(await runOnce("worker-pdfx1a-version-book")).toBe(versionBookJob.uid);
      expect(generateBookPdfSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          pdfx1a: expect.objectContaining({ version: "2003" }),
        }),
      );

      const noVersionBookJob = await prisma.outputJob.create({
        data: {
          companyUid: company.uid,
          editionUid: edition.uid,
          targetType: "BOOK",
          bookUid: book.uid,
          options: { pdfx1a: { outputIntent: "japan-color-2001-coated" } },
          status: "QUEUED",
        },
      });
      generateBookPdfSpy.mockClear();
      generateBookPdfSpy.mockResolvedValue({
        pdfPath: await writePlaceholderPdf(),
        totalPdfPages: 1,
        bytes: 10,
      });
      expect(await runOnce("worker-pdfx1a-version-absent-book")).toBe(noVersionBookJob.uid);
      const absentBookArg = generateBookPdfSpy.mock.calls[0]?.[0] as {
        pdfx1a?: Record<string, unknown>;
      };
      expect(absentBookArg.pdfx1a).toBeDefined();
      expect("version" in (absentBookArg.pdfx1a ?? {})).toBe(false);
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actualDoc.generateDtpDocumentPdf);
      generateBookPdfSpy.mockImplementation(actualBook.generateBookPdf);
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
  });

  it("resolves pdfx1a flatten from env then default when the request omits them", async () => {
    const envJob = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: envJob.jobUid },
      data: { options: { pdfx1a: { outputIntent: "fogra39" } } },
    });
    const defaultJob = await seedJob({ content: documentFixture() });
    await prisma.outputJob.update({
      where: { uid: defaultJob.jobUid },
      data: { options: { pdfx1a: { outputIntent: "fogra39" } } },
    });
    const placeholder = await writePlaceholderPdf();
    const actual = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    const previousIcc = process.env.PDFX4_ICC_DIR;
    const previousDpi = process.env.PDFX1A_FLATTEN_DPI;
    const previousQuality = process.env.PDFX1A_FLATTEN_QUALITY;

    generateDtpDocumentPdfSpy.mockClear();
    generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: placeholder, pageCount: 1 });
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    process.env.PDFX1A_FLATTEN_DPI = "200";
    delete process.env.PDFX1A_FLATTEN_QUALITY;
    try {
      expect(await runOnce("worker-pdfx1a-doc-env")).toBe(envJob.jobUid);
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
      if (previousIcc === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previousIcc;
      if (previousDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = previousDpi;
      if (previousQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = previousQuality;
    }
    expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pdfx1a: expect.objectContaining({ flatten: { dpi: 200, quality: 100 } }),
      }),
    );

    generateDtpDocumentPdfSpy.mockClear();
    generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: placeholder, pageCount: 1 });
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    delete process.env.PDFX1A_FLATTEN_DPI;
    delete process.env.PDFX1A_FLATTEN_QUALITY;
    try {
      expect(await runOnce("worker-pdfx1a-doc-default")).toBe(defaultJob.jobUid);
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
      if (previousIcc === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previousIcc;
      if (previousDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = previousDpi;
      if (previousQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = previousQuality;
    }
    expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pdfx1a: expect.objectContaining({ flatten: { dpi: 300, quality: 100 } }),
      }),
    );
  });

  it("forwards pdfx1a to generateBookPdf for BOOK jobs", async () => {
    const company = await prisma.company.create({ data: { name: `Book PDFX1A Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Book PDFX1A Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Book PDFX1A Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Book PDFX1A ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Book PDFX1A Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK",
        bookUid: book.uid,
        options: { pdfx1a: { outputIntent: "japan-color-2001-coated", flattenQuality: 85 } },
        status: "QUEUED",
      },
    });
    generateBookPdfSpy.mockClear();
    const placeholder = await writePlaceholderPdf();
    generateBookPdfSpy.mockResolvedValue({ pdfPath: placeholder, totalPdfPages: 1, bytes: 10 });
    const actual = await vi.importActual<typeof import("@publix/pdf-renderer")>("@publix/pdf-renderer");
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      expect(await runOnce("worker-pdfx1a-book")).toBe(job.uid);
    } finally {
      generateBookPdfSpy.mockImplementation(actual.generateBookPdf);
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    expect(generateBookPdfSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pdfx1a: expect.objectContaining({
          outputIntent: expect.objectContaining({ outputConditionIdentifier: "JC200103" }),
          documentTitle: job.uid,
          documentKey: job.uid,
          flatten: { dpi: 300, quality: 85 },
        }),
      }),
    );
    const done = await prisma.outputJob.findUniqueOrThrow({ where: { uid: job.uid } });
    expect(done.status).toBe("COMPLETED");
  });

  it("does not load or validate PDF/X-1a ICC for BOOK_PACKAGE jobs", async () => {
    const company = await prisma.company.create({ data: { name: `Package PDFX1A Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Package PDFX1A Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Package PDFX1A Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Package PDFX1A ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Package PDFX1A Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });
    const job = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: { pdfx1a: { outputIntent: "unknown-malformed-preset" } },
        status: "QUEUED",
      },
    });
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = join(tmpdir(), "no-such-icc-dir");
    try {
      expect(await runOnce("worker-pdfx1a-package")).toBe(job.uid);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    const done = await prisma.outputJob.findUniqueOrThrow({ where: { uid: job.uid } });
    expect(done.status).toBe("COMPLETED");
  });

  it("rejects invalid pdfx1a options (flattenDpi, flattenQuality, unknown key, both pdfx4 and pdfx1a) with CONTENT_INVALID", async () => {
    const cases: Array<{ label: string; options: Prisma.InputJsonObject }> = [
      { label: "dpi-5000", options: { pdfx1a: { outputIntent: "fogra39", flattenDpi: 5000 } } },
      { label: "quality-101", options: { pdfx1a: { outputIntent: "fogra39", flattenQuality: 101 } } },
      { label: "version-2005", options: { pdfx1a: { outputIntent: "fogra39", version: "2005" } } },
      { label: "unknown-key", options: { pdfx1a: { outputIntent: "fogra39", extra: true } } },
      {
        label: "both-profiles",
        options: {
          pdfx4: { outputIntent: "fogra39" },
          pdfx1a: { outputIntent: "fogra39" },
        },
      },
    ];

    for (const testCase of cases) {
      const seeded = await seedJob({ content: documentFixture() });
      await prisma.outputJob.update({
        where: { uid: seeded.jobUid },
        data: { options: testCase.options },
      });
      expect(await runOnce(`worker-pdfx1a-invalid-${testCase.label}`)).toBe(seeded.jobUid);
      const job = await prisma.outputJob.findUnique({ where: { uid: seeded.jobUid } });
      expect(job?.status).toBe("FAILED");
      expect(job?.errorCode).toBe("CONTENT_INVALID");
    }
  });

  it("logs a warning when BOOK_PACKAGE ignores PDF profile, inkManager, and mark options", async () => {
    const company = await prisma.company.create({ data: { name: `Package Warn Worker ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, maxConcurrentOutputs: 1 } });
    const title = await prisma.title.create({ data: { companyUid: company.uid, name: `Package Warn Title ${randomUUID()}` } });
    const edition = await prisma.edition.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `Package Warn Edition ${randomUUID()}` },
    });
    const book = await prisma.book.create({
      data: { companyUid: company.uid, editionUid: edition.uid, name: `Package Warn Book ${randomUUID()}` },
    });
    const docUid = randomUUID();
    const docStorage = await storage.save(
      "dtp-doc",
      company.uid,
      docUid,
      Buffer.from(JSON.stringify(documentFixture())),
      "json",
    );
    savedStorageUids.push(docStorage);
    await prisma.document.create({
      data: { uid: docUid, companyUid: company.uid, editionUid: edition.uid, title: "Package Warn Doc", storageUid: docStorage },
    });
    await prisma.bookDocument.create({
      data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
    });

    const x1aJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: { pdfx1a: { outputIntent: "unknown-malformed-preset" } },
        status: "QUEUED",
      },
    });
    workerLoggerWarnSpy.mockClear();
    expect(await runOnce("worker-package-warn-x1a")).toBe(x1aJob.uid);
    expect(workerLoggerWarnSpy).toHaveBeenCalledWith(
      "BOOK_PACKAGE ignores PDF profile options",
      expect.objectContaining({ jobUid: x1aJob.uid, droppedKeys: ["pdfx1a"] }),
    );

    const bothJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: {
          pdfx4: { outputIntent: "fogra39" },
          pdfx1a: { outputIntent: "fogra39" },
        },
        status: "QUEUED",
      },
    });
    workerLoggerWarnSpy.mockClear();
    expect(await runOnce("worker-package-warn-both")).toBe(bothJob.uid);
    expect(workerLoggerWarnSpy).toHaveBeenCalledWith(
      "BOOK_PACKAGE ignores PDF profile options",
      expect.objectContaining({ jobUid: bothJob.uid, droppedKeys: ["pdfx4", "pdfx1a"] }),
    );

    const inkJob = await prisma.outputJob.create({
      data: {
        companyUid: company.uid,
        editionUid: edition.uid,
        targetType: "BOOK_PACKAGE",
        bookUid: book.uid,
        options: { inkManager: { allSpotsToProcess: true } },
        status: "QUEUED",
      },
    });
    workerLoggerWarnSpy.mockClear();
    expect(await runOnce("worker-package-warn-ink")).toBe(inkJob.uid);
    expect(workerLoggerWarnSpy).toHaveBeenCalledWith(
      "BOOK_PACKAGE ignores printMarks, outputMode, and inkManager options",
      expect.objectContaining({
        jobUid: inkJob.uid,
        hasPrintMarks: false,
        hasOutputMode: false,
        hasInkManager: true,
      }),
    );
  });

  it("explicitly passes qpdfCheck based on strict PDFX1A_QPDF_CHECK matching", async () => {
    const actual = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    const previousIcc = process.env.PDFX4_ICC_DIR;
    const previousQpdf = process.env.PDFX1A_QPDF_CHECK;
    const placeholder = await writePlaceholderPdf();
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    try {
      for (const [envValue, expected] of [
        ["true", true],
        ["false", false],
      ] as const) {
        const seeded = await seedJob({ content: documentFixture() });
        await prisma.outputJob.update({
          where: { uid: seeded.jobUid },
          data: { options: { pdfx1a: { outputIntent: "fogra39" } } },
        });
        process.env.PDFX1A_QPDF_CHECK = envValue;
        generateDtpDocumentPdfSpy.mockClear();
        generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: placeholder, pageCount: 1 });
        expect(await runOnce(`worker-pdfx1a-qpdf-${envValue}`)).toBe(seeded.jobUid);
        expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            pdfx1a: expect.objectContaining({ qpdfCheck: expected }),
          }),
        );
      }
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actual.generateDtpDocumentPdf);
      if (previousIcc === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previousIcc;
      if (previousQpdf === undefined) delete process.env.PDFX1A_QPDF_CHECK;
      else process.env.PDFX1A_QPDF_CHECK = previousQpdf;
    }
  });
});

describe('WP-16: DTP PDF/X artwork flag propagation', () => {
  it('forwards assumeSrgbForUntaggedRgb and rejectLegacyAi for pdfx4 and pdfx1a jobs', async () => {
    const placeholder = await writePlaceholderPdf();
    const previousIcc = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = WORKER_ICC_DIR;
    generateDtpDocumentPdfSpy.mockClear();
    generateDtpDocumentPdfSpy.mockResolvedValue({ pdfPath: placeholder, pageCount: 1 });
    try {
      for (const [profileKey, outputKey] of [["pdfx4", "pdfx"], ["pdfx1a", "pdfx1a"]] as const) {
        const seeded = await seedJob({ content: documentFixture() });
        await prisma.outputJob.update({
          where: { uid: seeded.jobUid },
          data: {
            options: {
              [profileKey]: {
                outputIntent: "fogra39",
                assumeSrgbForUntaggedRgb: false,
                rejectLegacyAi: true,
              },
            },
          },
        });
        generateDtpDocumentPdfSpy.mockClear();
        expect(await runOnce(`worker-pdfx-flags-${profileKey}`)).toBe(seeded.jobUid);
        expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            [outputKey]: expect.objectContaining({
              assumeSrgbForUntaggedRgb: false,
              rejectLegacyAi: true,
            }),
          }),
        );
      }
    } finally {
      if (previousIcc === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previousIcc;
    }
  });
});

describe("WU-XP-18: output-job printMarks registration and inkManager forwarding", () => {
  it("forwards useRegistrationMarks and inkManager options to DOCUMENT and BOOK generators", async () => {
    const actualDoc = await vi.importActual<typeof import("../document-pdf/dtp-generate-document-pdf.js")>(
      "../document-pdf/dtp-generate-document-pdf.js",
    );
    const actualBook = await vi.importActual<typeof import("@publix/pdf-renderer")>(
      "@publix/pdf-renderer",
    );
    const inkManager = {
      allSpotsToProcess: true,
      inks: { SpotA: { aliasTo: "SpotB", solidity: 0.8 } },
    };
    const jobOptions = {
      printMarks: { cropMarks: true, useRegistrationMarks: true },
      inkManager,
    };
    try {
      const seeded = await seedJob({ content: documentFixture() });
      await prisma.outputJob.update({
        where: { uid: seeded.jobUid },
        data: { options: jobOptions },
      });
      generateDtpDocumentPdfSpy.mockClear();
      generateDtpDocumentPdfSpy.mockResolvedValue({
        pdfPath: await writePlaceholderPdf(),
        pageCount: 1,
      });
      expect(await runOnce("worker-xp18-document")).toBe(seeded.jobUid);
      expect(generateDtpDocumentPdfSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          useRegistrationMarks: true,
          inkManagerConfig: inkManager,
        }),
      );

      const company = await prisma.company.create({
        data: { name: `XP18 Book Worker ${randomUUID()}` },
      });
      companyUids.push(company.uid);
      await prisma.companyLimit.create({
        data: { companyUid: company.uid, maxConcurrentOutputs: 1 },
      });
      const title = await prisma.title.create({
        data: { companyUid: company.uid, name: `XP18 Title ${randomUUID()}` },
      });
      const edition = await prisma.edition.create({
        data: { companyUid: company.uid, titleUid: title.uid, name: `XP18 Edition ${randomUUID()}` },
      });
      const book = await prisma.book.create({
        data: { companyUid: company.uid, editionUid: edition.uid, name: `XP18 Book ${randomUUID()}` },
      });
      const docUid = randomUUID();
      const docStorage = await storage.save(
        "dtp-doc",
        company.uid,
        docUid,
        Buffer.from(JSON.stringify(documentFixture())),
        "json",
      );
      savedStorageUids.push(docStorage);
      await prisma.document.create({
        data: {
          uid: docUid,
          companyUid: company.uid,
          editionUid: edition.uid,
          title: "XP18 Doc",
          storageUid: docStorage,
        },
      });
      await prisma.bookDocument.create({
        data: { bookUid: book.uid, documentUid: docUid, sortOrder: 0 },
      });
      const bookJob = await prisma.outputJob.create({
        data: {
          companyUid: company.uid,
          editionUid: edition.uid,
          targetType: "BOOK",
          bookUid: book.uid,
          options: jobOptions,
          status: "QUEUED",
        },
      });
      generateBookPdfSpy.mockClear();
      generateBookPdfSpy.mockResolvedValue({
        pdfPath: await writePlaceholderPdf(),
        totalPdfPages: 1,
        bytes: 10,
      });
      expect(await runOnce("worker-xp18-book")).toBe(bookJob.uid);
      expect(generateBookPdfSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          printMarks: expect.objectContaining({
            cropMarks: true,
            useRegistrationColorSpace: true,
          }),
          inkManager,
        }),
      );
    } finally {
      generateDtpDocumentPdfSpy.mockImplementation(actualDoc.generateDtpDocumentPdf);
      generateBookPdfSpy.mockImplementation(actualBook.generateBookPdf);
    }
  });
});
