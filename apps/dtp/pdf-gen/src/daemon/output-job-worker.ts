import { unlink } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createLogger, ErrorCode } from "@publix/core";
import { acquireDocumentContentLock, prisma } from "@publix/dtp-db";
import type { PrintMarksOptions } from "@publix/pdf-renderer";
import type { DocumentData } from "layout-element/engine";
import { storage } from "../lib/storage.js";
import { generateDtpDocumentPdf } from "../document-pdf/dtp-generate-document-pdf.js";

const logger = createLogger("OutputJobWorker");

const ERROR_MESSAGE_LIMIT = 2000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

type ClaimedRow = {
  uid: string;
  company_uid: string;
  edition_uid: string;
  document_uid: string | null;
  options: unknown;
  created_at: Date;
};

export type ClaimedJob = {
  uid: string;
  companyUid: string;
  editionUid: string;
  documentUid: string | null;
  options: unknown;
  createdAt: Date;
};

const toClaimedJob = (row: ClaimedRow): ClaimedJob => ({
  uid: row.uid,
  companyUid: row.company_uid,
  editionUid: row.edition_uid,
  documentUid: row.document_uid,
  options: row.options,
  createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
});

export const claimNextJob = async (workerId: string): Promise<ClaimedJob | null> => {
  return prisma.$transaction(async (tx) => {
    const candidates = await tx.$queryRaw<Array<{ company_uid: string }>>`
      SELECT o.company_uid FROM dtp_output_job o
      WHERE o.status = 'QUEUED' AND o.target_type = 'DOCUMENT'
        AND (
          SELECT count(*) FROM dtp_output_job r
          WHERE r.company_uid = o.company_uid AND r.status = 'RUNNING'
        ) < COALESCE(
          (SELECT l.max_concurrent_outputs FROM dtp_company_limit l
           WHERE l.company_uid = o.company_uid), 1)
      ORDER BY o.created_at ASC
      LIMIT 1`;
    const companyUid = candidates[0]?.company_uid;
    if (companyUid === undefined) return null;

    // Serialize the short claim transaction per company so concurrent workers
    // cannot both observe a free maxConcurrentOutputs slot.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dtp-output-claim:${companyUid}`}::text))`;

    const rows = await tx.$queryRaw<ClaimedRow[]>`
      UPDATE dtp_output_job
      SET status = 'RUNNING', worker_id = ${workerId}, started_at = now(),
          heartbeat_at = now(), updated_at = now()
      WHERE uid = (
        SELECT o.uid FROM dtp_output_job o
        WHERE o.status = 'QUEUED' AND o.target_type = 'DOCUMENT'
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
      RETURNING uid, company_uid, edition_uid, document_uid, options, created_at`;
    const first = rows[0];
    return first === undefined ? null : toClaimedJob(first);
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

const isValidDocumentData = (value: unknown): value is DocumentData => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record["pages"]) || record["pages"].length === 0) return false;
  if (typeof record["width"] !== "number" || typeof record["height"] !== "number") return false;
  if (record["columns"] === undefined || record["gap"] === undefined) return false;
  const paragraphStyle = record["paragraphStyle"];
  const textStyle = record["textStyle"];
  if (paragraphStyle === null || typeof paragraphStyle !== "object") return false;
  if (textStyle === null || typeof textStyle !== "object") return false;
  return true;
};

const extractPrintMarks = (options: unknown): PrintMarksOptions | undefined => {
  if (options === null || typeof options !== "object" || Array.isArray(options)) return undefined;
  const raw = (options as Record<string, unknown>)["printMarks"];
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Output options contain invalid printMarks");
  }
  const values = raw as Record<string, unknown>;
  if (
    (values["cropMarks"] !== undefined && typeof values["cropMarks"] !== "boolean") ||
    (values["bleedMarks"] !== undefined && typeof values["bleedMarks"] !== "boolean") ||
    Object.keys(values).some((key) => key !== "cropMarks" && key !== "bleedMarks")
  ) {
    throw new Error("Output options contain invalid printMarks");
  }
  return {
    ...(values["cropMarks"] !== undefined && { cropMarks: values["cropMarks"] as boolean }),
    ...(values["bleedMarks"] !== undefined && { bleedMarks: values["bleedMarks"] as boolean }),
  };
};

const toErrorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MESSAGE_LIMIT);

export const runClaimedJob = async (
  job: ClaimedJob,
  options: { workerId: string; heartbeatIntervalMs?: number },
): Promise<void> => {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const heartbeatTimer = setInterval(() => {
    void prisma.outputJob
      .updateMany({
        where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
        data: { heartbeatAt: new Date() },
      })
      .catch((error: unknown) => {
        logger.warn("Failed to update heartbeat", { jobUid: job.uid, error });
      });
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  let phase: "content" | "render" = "content";
  let pdfPath: string | null = null;
  let savedPdfStorageUid: string | null = null;

  try {
    const documentUid = job.documentUid;
    if (documentUid === null) {
      throw new Error("DOCUMENT output job has no documentUid");
    }
    const buffer = await prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, documentUid);
      const currentDocument = await tx.document.findUnique({ where: { uid: documentUid } });
      if (
        !currentDocument ||
        currentDocument.companyUid !== job.companyUid ||
        currentDocument.editionUid !== job.editionUid
      ) {
        throw new Error(`Document not found: ${job.documentUid}`);
      }
      return storage.read(currentDocument.storageUid);
    });
    const edition = await prisma.edition.findUnique({
      where: { uid: job.editionUid },
      select: { titleUid: true, companyUid: true },
    });
    if (!edition || edition.companyUid !== job.companyUid) {
      throw new Error(`Edition not found: ${job.editionUid}`);
    }

    const parsed = JSON.parse(buffer.toString("utf-8")) as unknown;
    if (!isValidDocumentData(parsed)) {
      throw new Error("Document content is not valid DocumentData");
    }

    phase = "render";
    const printMarks = extractPrintMarks(job.options);
    const result = await generateDtpDocumentPdf({
      companyUid: job.companyUid,
      titleUid: edition.titleUid,
      pageData: parsed,
      ...(printMarks !== undefined && { printMarks }),
    });
    pdfPath = result.pdfPath;

    const pdfBuffer = await readFile(pdfPath);
    savedPdfStorageUid = await storage.save("dtp-book-pdf", job.companyUid, job.uid, pdfBuffer, "pdf", {
      createdAt: job.createdAt,
    });
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const totalPdfPages = pdfDoc.getPageCount();

    const completed = await prisma.outputJob.updateMany({
      where: { uid: job.uid, status: "RUNNING", workerId: options.workerId },
      data: {
        status: "COMPLETED",
        progress: 100,
        pdfStorageUid: savedPdfStorageUid,
        totalPdfPages,
        bytes: BigInt(pdfBuffer.length),
        errorCode: null,
        errorMessage: null,
        heartbeatAt: new Date(),
        finishedAt: new Date(),
      },
    });
    if (completed.count === 0) {
      await storage.delete(savedPdfStorageUid);
      savedPdfStorageUid = null;
      logger.warn("OutputJob ownership was lost before completion", { jobUid: job.uid, workerId: options.workerId });
      return;
    }
    logger.log("OutputJob completed", { jobUid: job.uid, totalPdfPages });
  } catch (error) {
    const errorCode = phase === "content" ? ErrorCode.CONTENT_INVALID : ErrorCode.RENDER_FAILED;
    const errorMessage = toErrorMessage(error);
    logger.error("OutputJob failed", { jobUid: job.uid, errorCode, error: errorMessage });
    if (savedPdfStorageUid !== null) {
      await storage.delete(savedPdfStorageUid);
      savedPdfStorageUid = null;
    }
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
