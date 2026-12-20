import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import JSZip from "jszip";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { storage } from "../lib/storage.js";
import { claimNextJob, reapStaleJobs, runOnce } from "./output-job-worker.js";

const companyUids: string[] = [];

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

afterAll(async () => {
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
    expect(job?.totalPdfPages).toBeGreaterThanOrEqual(1);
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
});
