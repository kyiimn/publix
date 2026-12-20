import { readFile, stat, unlink } from "node:fs/promises";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { createLogger, ErrorCode } from "@publix/core";
import {
  acquireAdvisoryLock,
  acquireDocumentContentLock,
  prisma,
  resolveEffectiveResources,
} from "@publix/dtp-db";
import { buildStoragePath, parseAssetImageUrl } from "@publix/dtp-storage";
import {
  normalizeBookData,
  resolveBookNumbering,
  type BookDocumentEntry,
  type DocumentData,
} from "layout-element/engine";
import {
  generateBookPdf,
  isValidDocumentData,
  type PrintMarksOptions,
} from "@publix/pdf-renderer";
import { storage } from "../lib/storage.js";
import { generateDtpDocumentPdf } from "../document-pdf/dtp-generate-document-pdf.js";
import { DtpPdfResourceProvider } from "../document-pdf/dtp-pdf-resource.provider.js";
import {
  BookContentInvalidError,
  createDbBookDataSourceAdapter,
} from "../adapters/db-book-data-source.adapter.js";

const logger = createLogger("OutputJobWorker");

const ERROR_MESSAGE_LIMIT = 2000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_CANDIDATE_COMPANIES = 20;

type ClaimedRow = {
  uid: string;
  company_uid: string;
  edition_uid: string;
  target_type: string;
  book_uid: string | null;
  document_uid: string | null;
  options: unknown;
  created_at: Date;
};

export type ClaimedJob = {
  uid: string;
  companyUid: string;
  editionUid: string;
  targetType: string;
  bookUid: string | null;
  documentUid: string | null;
  options: unknown;
  createdAt: Date;
};

const toClaimedJob = (row: ClaimedRow): ClaimedJob => ({
  uid: row.uid,
  companyUid: row.company_uid,
  editionUid: row.edition_uid,
  targetType: row.target_type,
  bookUid: row.book_uid,
  documentUid: row.document_uid,
  options: row.options,
  createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
});

export const claimNextJob = async (workerId: string): Promise<ClaimedJob | null> => {
  return prisma.$transaction(async (tx) => {
    const candidates = await tx.$queryRaw<Array<{ company_uid: string }>>`
      SELECT o.company_uid FROM dtp_output_job o
      WHERE o.status = 'QUEUED'
        AND (
          SELECT count(*) FROM dtp_output_job r
          WHERE r.company_uid = o.company_uid AND r.status = 'RUNNING'
        ) < COALESCE(
          (SELECT l.max_concurrent_outputs FROM dtp_company_limit l
           WHERE l.company_uid = o.company_uid), 1)
      GROUP BY o.company_uid
      ORDER BY MIN(o.created_at) ASC
      LIMIT ${MAX_CANDIDATE_COMPANIES}`;

    for (const candidate of candidates) {
      const companyUid = candidate.company_uid;
      // Serialize the short claim transaction per company so concurrent workers
      // cannot both observe a free maxConcurrentOutputs slot.
      await acquireAdvisoryLock(tx, `dtp-output-claim:${companyUid}`);

      const rows = await tx.$queryRaw<ClaimedRow[]>`
        UPDATE dtp_output_job
        SET status = 'RUNNING', worker_id = ${workerId}, started_at = now(),
            heartbeat_at = now(), updated_at = now()
        WHERE uid = (
          SELECT o.uid FROM dtp_output_job o
          WHERE o.status = 'QUEUED'
            AND o.company_uid = ${companyUid}
            AND (
              SELECT count(*) FROM dtp_output_job r
              WHERE r.company_uid = o.company_uid AND r.status = 'RUNNING'
            ) < COALESCE(
              (SELECT l.max_concurrent_outputs FROM dtp_company_limit l
               WHERE l.company_uid = o.company_uid), 1)
          ORDER BY o.created_at ASC
          LIMIT 1
          FOR UPDATE OF o SKIP LOCKED
        )
        RETURNING uid, company_uid, edition_uid, target_type, book_uid, document_uid, options, created_at`;
      const first = rows[0];
      if (first !== undefined) {
        return toClaimedJob(first);
      }
    }
    return null;
  });
};

export const reapStaleJobs = async (thresholdSeconds: number): Promise<number> => {
  const affected = await prisma.$executeRaw`
    UPDATE dtp_output_job
    SET status = 'FAILED', error_code = 'WORKER_TIMEOUT',
        error_message = 'worker heartbeat expired', finished_at = now(), updated_at = now()
    WHERE status = 'RUNNING' AND heartbeat_at < now() - make_interval(secs => ${thresholdSeconds})`;
  return Number(affected);
};

type ParsedOutputOptions = {
  printMarks?: PrintMarksOptions;
  outputMode?: "pages" | "spreads";
  documentUids?: string[];
};

const extractOutputOptions = (options: unknown): ParsedOutputOptions => {
  if (options === null || typeof options !== "object" || Array.isArray(options)) return {};
  const record = options as Record<string, unknown>;
  const result: ParsedOutputOptions = {};

  const rawMarks = record["printMarks"];
  if (rawMarks !== null && rawMarks !== undefined) {
    if (typeof rawMarks !== "object" || Array.isArray(rawMarks)) {
      throw new BookContentInvalidError("Output options contain invalid printMarks");
    }
    const values = rawMarks as Record<string, unknown>;
    if (
      (values["cropMarks"] !== undefined && typeof values["cropMarks"] !== "boolean") ||
      (values["bleedMarks"] !== undefined && typeof values["bleedMarks"] !== "boolean") ||
      Object.keys(values).some((key) => key !== "cropMarks" && key !== "bleedMarks")
    ) {
      throw new BookContentInvalidError("Output options contain invalid printMarks");
    }
    const cropMarks = values["cropMarks"];
    const bleedMarks = values["bleedMarks"];
    result.printMarks = {
      ...(typeof cropMarks === "boolean" && { cropMarks }),
      ...(typeof bleedMarks === "boolean" && { bleedMarks }),
    };
  }

  const rawMode = record["outputMode"];
  if (rawMode !== null && rawMode !== undefined) {
    if (rawMode !== "pages" && rawMode !== "spreads") {
      throw new BookContentInvalidError("Output options contain invalid outputMode");
    }
    result.outputMode = rawMode;
  }

  const rawDocumentUids = record["documentUids"];
  if (rawDocumentUids !== null && rawDocumentUids !== undefined) {
    if (
      !Array.isArray(rawDocumentUids) ||
      rawDocumentUids.length === 0 ||
      !rawDocumentUids.every((uid): uid is string => typeof uid === "string" && uid.length > 0) ||
      new Set(rawDocumentUids).size !== rawDocumentUids.length
    ) {
      throw new BookContentInvalidError("Output options contain invalid documentUids");
    }
    result.documentUids = rawDocumentUids;
  }

  return result;
};

const toErrorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MESSAGE_LIMIT);

const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

/**
 * Reduce a display string to a safe single zip path segment.
 *
 * @param raw - Untrusted title/name string.
 * @param fallback - Fallback when nothing usable remains.
 * @returns Safe single path segment.
 * @throws This function does not throw.
 */
const sanitizePathSegment = (raw: string, fallback: string): string => {
  const cleaned = raw.replace(UNSAFE_FILENAME_CHARS, "_").trim();
  return cleaned.length > 0 && cleaned !== "." && cleaned !== ".." ? cleaned : fallback;
};

/**
 * Recursively collect `dtp-asset/{assetUid}/{versionNo}` image references from a document tree.
 *
 * @param node - Document JSON node to inspect.
 * @param out - Accumulator keyed by `assetUid:versionNo`.
 * @param visited - Cycle guard set.
 * @returns Nothing; results are accumulated in `out`.
 * @throws This function does not throw.
 */
const collectAssetKeysFromValue = (
  node: unknown,
  out: Map<string, { assetUid: string; versionNo: number }>,
  visited: WeakSet<object> = new WeakSet(),
): void => {
  if (node === null || typeof node !== "object" || visited.has(node)) return;
  visited.add(node);
  if (Array.isArray(node)) {
    for (const child of node) collectAssetKeysFromValue(child, out, visited);
    return;
  }
  const record = node as Record<string, unknown>;
  for (const key of ["url", "imageUrl"]) {
    const raw = record[key];
    if (typeof raw !== "string" || raw.length === 0) continue;
    const parsed = parseAssetImageUrl(raw);
    if (parsed !== null) {
      out.set(`${parsed.assetUid}:${parsed.placedVersionNo}`, {
        assetUid: parsed.assetUid,
        versionNo: parsed.placedVersionNo,
      });
    }
  }
  for (const value of Object.values(record)) {
    collectAssetKeysFromValue(value, out, visited);
  }
};

/**
 * Extract the lowercase extension from a storage path (without the dot).
 *
 * @param storagePath - Storage-relative path.
 * @returns File extension or `bin` when absent.
 * @throws This function does not throw.
 */
const extensionOfStoragePath = (storagePath: string): string => {
  const lastSegment = storagePath.split("/").pop() ?? "";
  const dot = lastSegment.lastIndexOf(".");
  if (dot <= 0 || dot === lastSegment.length - 1) return "bin";
  return lastSegment.slice(dot + 1).toLowerCase();
};

/**
 * Build the human-readable `Instructions.txt` report for a book package.
 *
 * @param params - Book identity, generated timestamp, chapters, fonts and assets.
 * @returns Plain-text report.
 * @throws This function does not throw.
 */
const buildPackageInstructions = (params: {
  bookName: string;
  bookUid: string;
  manifestFileName: string;
  generatedAt: Date;
  chapters: readonly { title: string; folio: string; chapterPath: string }[];
  fonts: readonly string[];
  assets: readonly string[];
  skipped: readonly string[];
}): string => {
  const lines: string[] = [
    "publix Book Package",
    "===================",
    `Book: ${params.bookName}`,
    `Book UID: ${params.bookUid}`,
    `Book file: ${params.manifestFileName}`,
    `Generated: ${params.generatedAt.toISOString()}`,
    "",
    "Documents:",
    ...params.chapters.map(
      (chapter, index) =>
        `  ${index + 1}. ${chapter.title} [${chapter.folio}] -> ${chapter.chapterPath}`,
    ),
    "",
    "Fonts:",
    ...(params.fonts.length > 0
      ? params.fonts.map((font) => `  - ${font}`)
      : ["  (none)"]),
    "",
    "Assets:",
    ...(params.assets.length > 0
      ? params.assets.map((asset) => `  - ${asset}`)
      : ["  (none)"]),
    ...(params.skipped.length > 0
      ? ["", "Missing / Skipped:", ...params.skipped.map((item) => `  - ${item}`)]
      : []),
  ];
  return `${lines.join("\n")}\n`;
};

/**
 * Assemble a book handoff zip buffer (manifest, chapters, deduped fonts/assets, report).
 *
 * @param job - Claimed output job.
 * @param edition - Edition metadata providing the title UID.
 * @param documentUids - Optional document subset UIDs.
 * @returns Zip buffer bytes.
 * @throws {BookContentInvalidError} When the book or a document is missing/invalid.
 */
const buildBookPackageBuffer = async (
  job: ClaimedJob,
  edition: { titleUid: string | null },
  documentUids: readonly string[] | undefined,
): Promise<Buffer> => {
  const bookUid = job.bookUid;
  if (bookUid === null) {
    throw new BookContentInvalidError("BOOK_PACKAGE output job has no bookUid");
  }
  const dataSource = createDbBookDataSourceAdapter({ companyUid: job.companyUid, bookUid });
  const rawBook = await dataSource.loadBook();
  const book = normalizeBookData(rawBook);
  const docsById = new Map<string, DocumentData>();
  for (const entry of book.documents) {
    const doc = await dataSource.loadDocument(entry);
    if (doc !== null) docsById.set(entry.id, doc);
  }
  const subset = documentUids === undefined ? null : new Set(documentUids);
  const includedEntries = book.documents.filter(
    (entry) => subset === null || subset.has(entry.id),
  );
  if (includedEntries.length === 0) {
    throw new BookContentInvalidError("Book package has no documents");
  }

  const numbering = resolveBookNumbering(book, docsById);
  const zip = new JSZip();
  const chapters: { title: string; folio: string; chapterPath: string }[] = [];
  const manifestEntries: BookDocumentEntry[] = [];
  for (let index = 0; index < includedEntries.length; index += 1) {
    const entry = includedEntries[index];
    if (entry === undefined) continue;
    const doc = docsById.get(entry.id);
    if (doc === undefined) {
      throw new BookContentInvalidError(`Book document content is missing: ${entry.id}`);
    }
    const safeTitle = sanitizePathSegment(entry.title, `chapter-${index + 1}`);
    const chapterPath = `chapters/${String(index + 1).padStart(2, "0")}-${safeTitle}.pubx`;
    zip.file(chapterPath, JSON.stringify(doc, null, 2));
    const result = numbering.documents.find((item) => item.documentId === entry.id);
    const labels = result?.formattedPageNumbers ?? [];
    const folio =
      labels.length === 1
        ? (labels[0] ?? "—")
        : labels.length > 1
          ? `${labels[0] ?? ""}–${labels[labels.length - 1] ?? ""}`
          : "—";
    chapters.push({ title: entry.title, folio, chapterPath });
    manifestEntries.push({ ...entry, sourceRef: chapterPath });
  }

  const includedIdSet = new Set(manifestEntries.map((entry) => entry.id));
  const resolvedStyleSourceId =
    book.styleSourceDocumentId !== undefined && includedIdSet.has(book.styleSourceDocumentId)
      ? book.styleSourceDocumentId
      : manifestEntries[0]?.id;
  const manifestBook = normalizeBookData({
    ...book,
    documents: manifestEntries,
    ...(resolvedStyleSourceId !== undefined && { styleSourceDocumentId: resolvedStyleSourceId }),
  });
  const manifestFileName = `${sanitizePathSegment(book.name, "book")}.pubxbook`;
  zip.file(manifestFileName, JSON.stringify({ schemaVersion: 1, book: manifestBook }, null, 2));

  const { fonts } = await resolveEffectiveResources(job.companyUid, edition.titleUid);
  const fontFiles: string[] = [];
  const skippedItems: string[] = [];
  const seenFontUids = new Set<string>();
  const usedFontPaths = new Set<string>();
  for (const font of fonts) {
    if (seenFontUids.has(font.uid)) continue;
    const family = sanitizePathSegment(font.name, font.uid);
    const extension = font.extension.replace(/^\./, "");
    let fileName = `${family}.${extension}`;
    if (usedFontPaths.has(fileName.toLowerCase())) {
      let attempt = 0;
      const baseSlug = `${family}-${font.uid.slice(0, 8)}`;
      fileName = `${baseSlug}.${extension}`;
      while (usedFontPaths.has(fileName.toLowerCase())) {
        attempt += 1;
        fileName = `${baseSlug}-${attempt}.${extension}`;
      }
    }
    const relativePath = buildStoragePath("dtp-font", job.companyUid, font.uid, extension);
    try {
      const buffer = await storage.read(relativePath);
      zip.file(`fonts/${fileName}`, buffer);
      seenFontUids.add(font.uid);
      usedFontPaths.add(fileName.toLowerCase());
      fontFiles.push(fileName);
    } catch (error) {
      skippedItems.push(`font: ${font.name} (${font.uid})`);
      logger.warn("Failed to include font in package", { name: font.name, error });
    }
  }

  const assetKeys = new Map<string, { assetUid: string; versionNo: number }>();
  for (const entry of includedEntries) {
    const doc = docsById.get(entry.id);
    if (doc !== undefined) collectAssetKeysFromValue(doc, assetKeys);
  }
  const assetFiles: string[] = [];
  for (const { assetUid, versionNo } of assetKeys.values()) {
    const version = await prisma.assetVersion.findUnique({
      where: { assetUid_versionNo: { assetUid, versionNo } },
      include: { asset: { select: { companyUid: true } } },
    });
    if (!version || version.asset.companyUid !== job.companyUid) {
      skippedItems.push(`asset: ${assetUid}_v${versionNo} (missing or inaccessible)`);
      continue;
    }
    const extension = extensionOfStoragePath(version.origStorageUid);
    const fileName = `${assetUid}_v${versionNo}.${extension}`;
    try {
      const buffer = await storage.read(version.origStorageUid);
      zip.file(`assets/${fileName}`, buffer);
      assetFiles.push(fileName);
    } catch (error) {
      skippedItems.push(`asset: ${fileName}`);
      logger.warn("Failed to include asset in package", { assetUid, versionNo, error });
    }
  }

  zip.file(
    "Instructions.txt",
    buildPackageInstructions({
      bookName: book.name,
      bookUid: book.id,
      manifestFileName,
      generatedAt: job.createdAt,
      chapters,
      fonts: fontFiles,
      assets: assetFiles,
      skipped: skippedItems,
    }),
  );

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};

export const runClaimedJob = async (
  job: ClaimedJob,
  options: { workerId: string; heartbeatIntervalMs?: number },
): Promise<void> => {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  let ownershipLost = false;
  let isCompleted = false;
  const heartbeatTimer = setInterval(() => {
    if (isCompleted) return;
    void prisma.outputJob
      .updateMany({
        where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
        data: { heartbeatAt: new Date() },
      })
      .then((res) => {
        if (res.count === 0 && !ownershipLost && !isCompleted) {
          ownershipLost = true;
          logger.warn("OutputJob ownership lost during heartbeat", {
            jobUid: job.uid,
            workerId: options.workerId,
          });
        }
      })
      .catch((error: unknown) => {
        logger.warn("Failed to update heartbeat", { jobUid: job.uid, error });
      });
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  let pdfPath: string | null = null;
  let savedPdfStorageUid: string | null = null;
  let progressChain: Promise<void> = Promise.resolve();

  const cleanupSavedPdf = async (): Promise<void> => {
    if (savedPdfStorageUid === null) return;
    const path = savedPdfStorageUid;
    savedPdfStorageUid = null;
    await storage.delete(path).catch((deleteError: unknown) => {
      logger.warn("Failed to clean up saved PDF file", { jobUid: job.uid, path, error: deleteError });
    });
  };

  const finalizeOutputJob = async (params: {
    storageUid: string;
    totalPdfPages: number | null;
    bytes: number;
    label: string;
  }): Promise<void> => {
    const completed = await prisma.outputJob.updateMany({
      where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
      data: {
        status: "COMPLETED",
        progress: 100,
        pdfStorageUid: params.storageUid,
        totalPdfPages: params.totalPdfPages,
        bytes: BigInt(params.bytes),
        errorCode: null,
        errorMessage: null,
        heartbeatAt: new Date(),
        finishedAt: new Date(),
      },
    });
    if (completed.count === 0) {
      await cleanupSavedPdf();
      logger.warn(`OutputJob ownership was lost before ${params.label} completion`, {
        jobUid: job.uid,
        workerId: options.workerId,
      });
      return;
    }
    isCompleted = true;
    clearInterval(heartbeatTimer);
    logger.log(`OutputJob ${params.label} completed`, {
      jobUid: job.uid,
      totalPdfPages: params.totalPdfPages,
      bytes: params.bytes,
    });
  };

  const saveAndComplete = async (
    renderedPath: string,
    explicitPageCount: number | null,
  ): Promise<void> => {
    await progressChain;
    if (ownershipLost) {
      logger.warn("Skipping completion because OutputJob ownership was lost", {
        jobUid: job.uid,
        workerId: options.workerId,
      });
      return;
    }
    const relativePath = buildStoragePath("dtp-book-pdf", job.companyUid, job.uid, "pdf", {
      createdAt: job.createdAt,
    });
    await storage.copyRaw(relativePath, renderedPath);
    savedPdfStorageUid = relativePath;

    const { size } = await stat(renderedPath);
    let totalPdfPages = explicitPageCount;
    if (totalPdfPages === null) {
      const pdfBuffer = await readFile(renderedPath);
      const pdfDoc = await PDFDocument.load(pdfBuffer);
      totalPdfPages = pdfDoc.getPageCount();
    }
    await finalizeOutputJob({
      storageUid: savedPdfStorageUid,
      totalPdfPages,
      bytes: size,
      label: "pdf",
    });
  };

  try {
    const edition = await prisma.edition.findUnique({
      where: { uid: job.editionUid },
      select: { titleUid: true, companyUid: true },
    });
    if (!edition || edition.companyUid !== job.companyUid) {
      throw new BookContentInvalidError(`Edition not found: ${job.editionUid}`);
    }
    const outputOptions = extractOutputOptions(job.options);

    if (job.targetType === "BOOK") {
      const bookUid = job.bookUid;
      if (bookUid === null) {
        throw new BookContentInvalidError("BOOK output job has no bookUid");
      }
      const book = await prisma.book.findUnique({
        where: { uid: bookUid },
        select: { companyUid: true, editionUid: true },
      });
      if (!book || book.companyUid !== job.companyUid || book.editionUid !== job.editionUid) {
        throw new BookContentInvalidError(`Book not found: ${bookUid}`);
      }

      const dataSource = createDbBookDataSourceAdapter({ companyUid: job.companyUid, bookUid });
      const resourceProvider = new DtpPdfResourceProvider(job.companyUid, edition.titleUid ?? null);
      const result = await generateBookPdf({
        dataSource,
        resourceProvider,
        ...(outputOptions.printMarks !== undefined && { printMarks: outputOptions.printMarks }),
        ...(outputOptions.outputMode !== undefined && { outputMode: outputOptions.outputMode }),
        ...(outputOptions.documentUids !== undefined && { documentUids: outputOptions.documentUids }),
        onProgress: (progress) => {
          progressChain = progressChain.then(async () => {
            await prisma.outputJob
              .updateMany({
                where: {
                  uid: job.uid,
                  status: "RUNNING",
                  workerId: options.workerId,
                  progress: { lt: progress.percent },
                },
                data: { progress: progress.percent, heartbeatAt: new Date() },
              })
              .catch((error: unknown) => {
                logger.warn("Failed to update book job progress", { jobUid: job.uid, error });
              });
          });
        },
      });
      pdfPath = result.pdfPath;
      await saveAndComplete(pdfPath, result.totalPdfPages);
      return;
    }

    if (job.targetType === "BOOK_PACKAGE") {
      const bookUid = job.bookUid;
      if (bookUid === null) {
        throw new BookContentInvalidError("BOOK_PACKAGE output job has no bookUid");
      }
      const book = await prisma.book.findUnique({
        where: { uid: bookUid },
        select: { companyUid: true, editionUid: true },
      });
      if (!book || book.companyUid !== job.companyUid || book.editionUid !== job.editionUid) {
        throw new BookContentInvalidError(`Book not found: ${bookUid}`);
      }
      const packageBuffer = await buildBookPackageBuffer(
        job,
        { titleUid: edition.titleUid ?? null },
        outputOptions.documentUids,
      );
      await progressChain;
      if (ownershipLost) {
        logger.warn("Skipping package completion because OutputJob ownership was lost", {
          jobUid: job.uid,
          workerId: options.workerId,
        });
        return;
      }
      const relativePath = await storage.save(
        "dtp-book-package",
        job.companyUid,
        job.uid,
        packageBuffer,
        "zip",
        { createdAt: job.createdAt },
      );
      savedPdfStorageUid = relativePath;
      await finalizeOutputJob({
        storageUid: relativePath,
        totalPdfPages: null,
        bytes: packageBuffer.length,
        label: "package",
      });
      return;
    }

    if (job.targetType !== "DOCUMENT") {
      throw new BookContentInvalidError(`Unsupported output job targetType: ${job.targetType}`);
    }

    const documentUid = job.documentUid;
    if (documentUid === null) {
      throw new BookContentInvalidError("DOCUMENT output job has no documentUid");
    }
    const buffer = await prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, documentUid);
      const currentDocument = await tx.document.findUnique({ where: { uid: documentUid } });
      if (
        !currentDocument ||
        currentDocument.companyUid !== job.companyUid ||
        currentDocument.editionUid !== job.editionUid
      ) {
        throw new BookContentInvalidError(`Document not found: ${job.documentUid}`);
      }
      return storage.read(currentDocument.storageUid);
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(buffer.toString("utf-8")) as unknown;
    } catch (parseError) {
      throw new BookContentInvalidError(
        `Document content is not valid JSON: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
      );
    }
    if (!isValidDocumentData(parsed, { requireNonEmptyPages: true })) {
      throw new BookContentInvalidError("Document content is not valid DocumentData");
    }

    const pageData =
      outputOptions.outputMode !== undefined
        ? { ...parsed, outputMode: outputOptions.outputMode }
        : parsed;
    const result = await generateDtpDocumentPdf({
      companyUid: job.companyUid,
      titleUid: edition.titleUid,
      pageData,
      ...(outputOptions.printMarks !== undefined && { printMarks: outputOptions.printMarks }),
    });
    pdfPath = result.pdfPath;
    await saveAndComplete(pdfPath, null);
  } catch (error) {
    const errorCode =
      error instanceof BookContentInvalidError
        ? ErrorCode.CONTENT_INVALID
        : ErrorCode.RENDER_FAILED;
    const errorMessage = toErrorMessage(error);
    logger.error("OutputJob failed", { jobUid: job.uid, errorCode, error: errorMessage });
    await progressChain;
    await cleanupSavedPdf();
    await prisma.outputJob
      .updateMany({
        where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
        data: {
          status: "FAILED",
          errorCode,
          errorMessage,
          finishedAt: new Date(),
        },
      })
      .catch((updateError: unknown) => {
        logger.error("Failed to mark OutputJob as FAILED", { jobUid: job.uid, error: updateError });
      });
  } finally {
    clearInterval(heartbeatTimer);
    if (pdfPath !== null) {
      await unlink(pdfPath).catch((error: unknown) => {
        logger.warn("Failed to clean up temporary PDF", { pdfPath, error });
      });
    }
  }
};

export const runOnce = async (workerId: string): Promise<string | null> => {
  const job = await claimNextJob(workerId);
  if (job === null) return null;
  await runClaimedJob(job, { workerId });
  return job.uid;
};
