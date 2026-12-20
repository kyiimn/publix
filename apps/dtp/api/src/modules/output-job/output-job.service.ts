import { prisma, type OutputJob } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError, resolveSafeRelativePath } from "@publix/core";
import {
  assertEditionAction,
  listViewableEditionUids,
  loadEditionOwned,
  resolveEditionRoles,
} from "@/lib/edition-guard";
import { storage } from "@/lib/storage";
import { isAdmin } from "@/lib/request-guards";
import {
  DEFAULT_LIMIT,
  type OutputJobListQuery,
  type OutputJobResponse,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("OutputJobService");

const isJsonRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Read the `filename` field from a stored output target JSON value.
 *
 * @param target - Stored target JSON value.
 * @returns The filename string when present and valid.
 * @throws This function does not throw.
 */
const extractTargetFilename = (target: unknown): string | null => {
  if (!isJsonRecord(target)) return null;
  const filename = target["filename"];
  return typeof filename === "string" ? filename : null;
};

/**
 * Reduce an untrusted preset filename to a safe single-segment download name.
 *
 * @param raw - Untrusted filename from a preset target.
 * @returns Safe basename, or `null` when nothing usable remains.
 * @throws This function does not throw; unsafe values yield `null`.
 */
const sanitizeDownloadFilename = (raw: string): string | null => {
  const normalized = raw.replace(/\\/g, "/");
  const base = (normalized.split("/").pop() ?? "").replace(/;/g, "_");
  if (base === "" || base === "." || base === "..") return null;
  if (/[\u0000-\u001f\u007f"]/.test(base)) return null;
  try {
    return resolveSafeRelativePath(base, "download filename");
  } catch {
    return null;
  }
};

const UNSAFE_SEGMENT_CHARS = /[\\/:*?"<>|;\u0000-\u001f\u007f]/g;

/**
 * Reduce a book display name to a safe zip download basename, matching the
 * worker's inner `.pubxbook` segment sanitizer.
 */
const sanitizePackageBaseName = (raw: string): string | null => {
  const cleaned = raw.replace(UNSAFE_SEGMENT_CHARS, "_").trim();
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") return null;
  return cleaned;
};

/**
 * Resolve a preset target filename for the Content-Disposition header.
 *
 * @param companyUid - Caller company UID.
 * @param outputPresetUid - Preset referenced by the job, if any.
 * @returns Sanitized filename from pressPdfTarget or pdfTarget, or `null`.
 * @throws This function does not throw.
 */
const resolvePresetDownloadFilename = async (
  companyUid: string,
  outputPresetUid: string | null,
): Promise<string | null> => {
  if (outputPresetUid === null) return null;
  const preset = await prisma.outputPreset.findUnique({ where: { uid: outputPresetUid } });
  if (preset === null || preset.companyUid !== companyUid) return null;
  const raw =
    extractTargetFilename(preset.pressPdfTarget) ??
    extractTargetFilename(preset.pdfTarget);
  return raw === null ? null : sanitizeDownloadFilename(raw);
};

export const formatOutputJob = (job: OutputJob): OutputJobResponse => ({
  uid: job.uid,
  companyUid: job.companyUid,
  editionUid: job.editionUid,
  targetType: job.targetType,
  bookUid: job.bookUid,
  documentUid: job.documentUid,
  outputPresetUid: job.outputPresetUid,
  options: job.options,
  status: job.status,
  progress: job.progress,
  workerId: job.workerId,
  heartbeatAt: job.heartbeatAt ? job.heartbeatAt.toISOString() : null,
  pdfStorageUid: job.pdfStorageUid,
  totalPdfPages: job.totalPdfPages,
  bytes: job.bytes,
  errorCode: job.errorCode,
  errorMessage: job.errorMessage,
  createdUserUid: job.createdUserUid,
  startedAt: job.startedAt ? job.startedAt.toISOString() : null,
  finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
  createdAt: job.createdAt.toISOString(),
  updatedAt: job.updatedAt.toISOString(),
});

export class OutputJobService {
  private loadJobOwned = async (companyUid: string, uid: string): Promise<OutputJob> => {
    const job = await prisma.outputJob.findUnique({ where: { uid } });
    if (!job || job.companyUid !== companyUid) {
      throw new HttpError(404, "OutputJob not found", ErrorCode.NOT_FOUND);
    }
    return job;
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: OutputJobListQuery,
  ): Promise<{ items: OutputJobResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, editionUid, status } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    let editionUids: string[] | undefined;
    if (editionUid !== undefined) {
      await assertEditionAction(user, editionUid, "VIEW");
      editionUids = [editionUid];
    } else if (!isAdmin(user)) {
      editionUids = await listViewableEditionUids(companyUid, user);
    }

    const where = {
      companyUid,
      ...(editionUids !== undefined && { editionUid: { in: editionUids } }),
      ...(status !== undefined && { status }),
    };
    const rows = effectiveLimit
      ? await prisma.outputJob.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.outputJob.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.outputJob.count({ where });
    return { items: rows.map(formatOutputJob), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<OutputJobResponse> => {
    const job = await this.loadJobOwned(companyUid, uid);
    await assertEditionAction(user, job.editionUid, "VIEW");
    return formatOutputJob(job);
  };

  download = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<{ filePath: string; filename: string; contentType: string }> => {
    const job = await this.loadJobOwned(companyUid, uid);
    const edition = await loadEditionOwned(companyUid, job.editionUid);
    const roles = await resolveEditionRoles(user, edition);
    if (!roles.has("OUTPUT")) {
      throw new HttpError(403, "OUTPUT role required", ErrorCode.ROLE_DENIED);
    }
    if (job.status !== "COMPLETED" || job.pdfStorageUid === null) {
      throw new HttpError(409, "Output job is not completed", ErrorCode.EDITION_STATUS_CONFLICT);
    }
    const filePath = storage.getPath(job.pdfStorageUid);
    if (job.targetType === "BOOK_PACKAGE") {
      const book = job.bookUid !== null
        ? await prisma.book.findUnique({ where: { uid: job.bookUid }, select: { name: true } })
        : null;
      const baseName = book !== null ? sanitizePackageBaseName(book.name) : null;
      return {
        filePath,
        filename: `${baseName ?? job.uid}.zip`,
        contentType: "application/zip",
      };
    }
    const presetFilename = await resolvePresetDownloadFilename(companyUid, job.outputPresetUid);
    return {
      filePath,
      filename: presetFilename ?? `${job.uid}.pdf`,
      contentType: "application/pdf",
    };
  };

  cancel = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<OutputJobResponse> => {
    const job = await this.loadJobOwned(companyUid, uid);
    if (job.createdUserUid !== user.uid && !isAdmin(user)) {
      throw new HttpError(403, "Only the creator or an admin can cancel", ErrorCode.ROLE_DENIED);
    }
    if (job.status !== "QUEUED") {
      throw new HttpError(409, "OutputJob is not cancelable", ErrorCode.OUTPUT_JOB_NOT_CANCELABLE);
    }
    const cancelled = await prisma.outputJob.updateMany({
      where: { uid, companyUid, status: "QUEUED" },
      data: { status: "CANCELLED", finishedAt: new Date() },
    });
    if (cancelled.count === 0) {
      throw new HttpError(409, "OutputJob is not cancelable", ErrorCode.OUTPUT_JOB_NOT_CANCELABLE);
    }
    const updated = await prisma.outputJob.findUniqueOrThrow({ where: { uid } });
    logger.log("OutputJob cancelled", { uid });
    return formatOutputJob(updated);
  };
}
