import { readFile, stat, unlink } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createLogger, ErrorCode } from "@publix/core";
import { acquireAdvisoryLock, acquireDocumentContentLock, prisma } from "@publix/dtp-db";
import { buildStoragePath } from "@publix/dtp-storage";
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
    result.printMarks = {
      ...(values["cropMarks"] !== undefined && { cropMarks: values["cropMarks"] as boolean }),
      ...(values["bleedMarks"] !== undefined && { bleedMarks: values["bleedMarks"] as boolean }),
    };
  }

  const rawMode = record["outputMode"];
  if (rawMode !== null && rawMode !== undefined) {
    if (rawMode !== "pages" && rawMode !== "spreads") {
      throw new BookContentInvalidError("Output options contain invalid outputMode");
    }
    result.outputMode = rawMode;
  }

  return result;
};

const toErrorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MESSAGE_LIMIT);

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
    const completed = await prisma.outputJob.updateMany({
      where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
      data: {
        status: "COMPLETED",
        progress: 100,
        pdfStorageUid: savedPdfStorageUid,
        totalPdfPages,
        bytes: BigInt(size),
        errorCode: null,
        errorMessage: null,
        heartbeatAt: new Date(),
        finishedAt: new Date(),
      },
    });
    if (completed.count === 0) {
      await cleanupSavedPdf();
      logger.warn("OutputJob ownership was lost before completion", {
        jobUid: job.uid,
        workerId: options.workerId,
      });
      return;
    }
    isCompleted = true;
    clearInterval(heartbeatTimer);
    logger.log("OutputJob completed", { jobUid: job.uid, totalPdfPages });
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
