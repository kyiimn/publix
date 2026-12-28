import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import JSZip from "jszip";
import { createLogger, ErrorCode, quietUnlinkAsync } from "@publix/core";
import { formatErrorMessage, resolvePdfx1aFlattenSettings, sanitizeFilenameSegment } from "@publix/dto";
import { exportPdfOptionsSchema, type ExportPdfOptionsDto } from "@publix/dtp-dto";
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
  loadPdfx4OutputIntent,
  resolvePdfx4IccDir,
  type Pdfx1aOptions,
  type Pdfx4Options,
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

/**
 * Maps a raw SQL `dtp_output_job` row into a camelCase {@link ClaimedJob}.
 *
 * @param row - Raw row returned by `claimNextJob`.
 * @returns Normalized {@link ClaimedJob}.
 * @throws This function does not throw.
 */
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

/**
 * Claims the oldest queued output job whose company has spare concurrency capacity.
 *
 * @param workerId - Identifier of the claiming worker instance.
 * @returns Claimed job descriptor, or `null` when no eligible job exists.
 * @throws {Error} Propagates database errors from the claim transaction.
 */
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

/**
 * Marks `RUNNING` output jobs whose heartbeat is older than `thresholdSeconds` as `FAILED`
 * with `WORKER_TIMEOUT`.
 *
 * @param thresholdSeconds - Heartbeat expiry age in seconds.
 * @returns Number of reaped jobs.
 * @throws {Error} Propagates database errors from the update query.
 */
export const reapStaleJobs = async (thresholdSeconds: number): Promise<number> => {
  const affected = await prisma.$executeRaw`
    UPDATE dtp_output_job
    SET status = 'FAILED', error_code = 'WORKER_TIMEOUT',
        error_message = 'worker heartbeat expired', finished_at = now(), updated_at = now()
    WHERE status = 'RUNNING' AND heartbeat_at < now() - make_interval(secs => ${thresholdSeconds})`;
  return Number(affected);
};

/**
 * Defensively parses persisted `OutputJob.options` JSON using the single-source
 * {@link exportPdfOptionsSchema} from `@publix/dtp-dto`.
 *
 * @param options - Raw JSON column value from `dtp_output_job.options`.
 * @param parseConfig - Optional flags (e.g. skip `pdfx4`/`pdfx1a` validation for `BOOK_PACKAGE`).
 * @returns Validated output options (`{}` only when `options` is `null` or `undefined`).
 * @throws {BookContentInvalidError} When `options` is non-object or violates the DTO schema.
 */
const extractOutputOptions = (
  options: unknown,
  parseConfig?: { ignorePdfx?: boolean; jobUid?: string },
): ExportPdfOptionsDto => {
  if (options === null || options === undefined) return {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new BookContentInvalidError("Output options must be a JSON object");
  }
  const droppedKeys: string[] = [];
  if (parseConfig?.ignorePdfx === true) {
    const rawOptions = options as Record<string, unknown>;
    for (const key of ["pdfx4", "pdfx1a"] as const) {
      if (key in rawOptions && rawOptions[key] !== undefined) droppedKeys.push(key);
    }
  }
  if (droppedKeys.length > 0) {
    logger.warn("BOOK_PACKAGE ignores PDF profile options", {
      ...(parseConfig?.jobUid !== undefined && { jobUid: parseConfig.jobUid }),
      droppedKeys,
    });
  }
  const candidate =
    droppedKeys.length > 0
      ? Object.fromEntries(Object.entries(options).filter(([key]) => !droppedKeys.includes(key)))
      : options;
  const parsed = exportPdfOptionsSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue !== undefined && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    const detail = issue?.message ?? parsed.error.message;
    throw new BookContentInvalidError(`Output options are invalid (${path}${detail})`);
  }
  return parsed.data;
};

/**
 * Renderer PDF profile options returned to call sites, keyed by the profile they activate.
 */
type DtpPdfxOptions =
  | { pdfx: Pdfx4Options }
  | { pdfx1a: Pdfx1aOptions }
  | undefined;

/**
 * Parses a strict boolean environment variable matching only the exact string `"true"`.
 *
 * @param value - Raw environment variable value.
 * @returns `true` only when `value === "true"`, otherwise `false`.
 * @throws This function does not throw.
 */
const parseStrictTrueEnv = (value: string | undefined): boolean => value === "true";

/**
 * Builds renderer PDF/X-4 or PDF/X-1a (2001 / 2003) options from stored OutputJob options.
 *
 * @param jobUid - OutputJob UID (documentTitle/documentKey).
 * @param parsed - Parsed job options.
 * @returns Options keyed by the active PDF profile, or undefined when not configured.
 * @throws {Error} When both profiles are present (defensive; the DTO rejects it),
 *   or when the ICC preset files cannot be loaded/validated, or when flatten
 *   settings are invalid.
 */
const buildDtpPdfxOptions = async (
  jobUid: string,
  parsed: ExportPdfOptionsDto,
): Promise<DtpPdfxOptions> => {
  if (parsed.pdfx4 !== undefined && parsed.pdfx1a !== undefined) {
    throw new Error("PDF/X-4 and PDF/X-1a:2001 cannot both be set");
  }
  if (parsed.pdfx4 === undefined && parsed.pdfx1a === undefined) {
    return undefined;
  }

  const profile = parsed.pdfx4 ?? parsed.pdfx1a;
  if (profile === undefined) return undefined;

  const iccDir = process.env.PDFX4_ICC_DIR?.trim()
    || resolvePdfx4IccDir({ packageName: "@publix/dtp-pdf-gen", fromUrl: import.meta.url });
  const outputIntent = await loadPdfx4OutputIntent({
    presetId: profile.outputIntent,
    iccDir,
  });
  const shared = {
    outputIntent,
    documentTitle: jobUid,
    documentKey: jobUid,
    ...(profile.spotColorPolicy !== undefined && {
      spotColorPolicy: profile.spotColorPolicy,
    }),
    ...(profile.assumeSrgbForUntaggedRgb !== undefined && {
      assumeSrgbForUntaggedRgb: profile.assumeSrgbForUntaggedRgb,
    }),
    ...(profile.rejectLegacyAi !== undefined && {
      rejectLegacyAi: profile.rejectLegacyAi,
    }),
  };

  if (parsed.pdfx4 !== undefined) {
    return {
      pdfx: {
        ...shared,
        ...(parsed.pdfx4.jpxPolicy !== undefined && { jpxPolicy: parsed.pdfx4.jpxPolicy }),
        ...(parsed.pdfx4.conformance !== undefined && { conformance: parsed.pdfx4.conformance }),
        ...(parsed.pdfx4.externalProfileRef !== undefined && {
          externalProfileRef: parsed.pdfx4.externalProfileRef,
        }),
        qpdfCheck: parseStrictTrueEnv(process.env.PDFX4_QPDF_CHECK),
      },
    };
  }

  const pdfx1aProfile = parsed.pdfx1a;
  if (pdfx1aProfile === undefined) return undefined;
  return {
    pdfx1a: {
      ...shared,
      ...(pdfx1aProfile.version !== undefined && { version: pdfx1aProfile.version }),
      flatten: resolvePdfx1aFlattenSettings({
        override: {
          ...(pdfx1aProfile.flattenDpi !== undefined && {
            flattenDpi: pdfx1aProfile.flattenDpi,
          }),
          ...(pdfx1aProfile.flattenQuality !== undefined && {
            flattenQuality: pdfx1aProfile.flattenQuality,
          }),
        },
        env: process.env,
      }),
      qpdfCheck: parseStrictTrueEnv(process.env.PDFX1A_QPDF_CHECK),
    },
  };
};

/**
 * Truncates an unknown error value into a bounded message string suitable for DB storage.
 *
 * @param error - Caught error value.
 * @returns Message string truncated to {@link ERROR_MESSAGE_LIMIT} characters.
 * @throws This function does not throw.
 */
const toErrorMessage = (error: unknown): string =>
  formatErrorMessage(error).slice(0, ERROR_MESSAGE_LIMIT);

const SAFE_EXTENSION_PATTERN = /^[a-z0-9]+$/i;

/**
 * Reduce a display string to a safe single zip path segment.
 *
 * @param raw - Untrusted title/name string.
 * @param fallback - Fallback when nothing usable remains.
 * @returns Safe single path segment.
 * @throws This function does not throw.
 */
const sanitizePathSegment = (raw: string, fallback: string): string => {
  const cleaned = sanitizeFilenameSegment(raw).trim();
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
  for (const [key, raw] of Object.entries(node)) {
    if ((key === "url" || key === "imageUrl") && typeof raw === "string" && raw.length > 0) {
      const parsed = parseAssetImageUrl(raw);
      if (parsed !== null) {
        out.set(`${parsed.assetUid}:${parsed.placedVersionNo}`, {
          assetUid: parsed.assetUid,
          versionNo: parsed.placedVersionNo,
        });
      }
    }
    collectAssetKeysFromValue(raw, out, visited);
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
    if (!SAFE_EXTENSION_PATTERN.test(extension)) {
      skippedItems.push(`font: ${font.name} (${font.uid})`);
      logger.warn("Skipping font with invalid extension in package", {
        name: font.name,
        fontUid: font.uid,
        extension: font.extension,
      });
      continue;
    }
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
    const rawExtension = extensionOfStoragePath(version.origStorageUid);
    const extension = SAFE_EXTENSION_PATTERN.test(rawExtension) ? rawExtension : "bin";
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

/**
 * Executes a claimed `DOCUMENT`, `BOOK`, or `BOOK_PACKAGE` output job while
 * maintaining its heartbeat, persisting artifacts, and recording final status.
 *
 * @param job - Previously claimed job record.
 * @param options - Worker ID and optional heartbeat interval override.
 * @returns Nothing; terminal job failures are persisted rather than thrown.
 * @throws This function does not throw under normal failure handling.
 */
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

  const attemptId = randomUUID().slice(0, 8);
  const attemptStorageKey = `${job.uid}-${attemptId}`;
  let pdfPath: string | null = null;
  let savedPdfStorageUid: string | null = null;
  let progressChain: Promise<void> = Promise.resolve();

  const cleanupSavedPdf = async (): Promise<void> => {
    // Only deletes this worker attempt's unique artifact path, so a stale
    // worker can never delete another winning worker's completed file.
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
    totalPdfPages: number,
  ): Promise<void> => {
    await progressChain;
    if (ownershipLost) {
      logger.warn("Skipping completion because OutputJob ownership was lost", {
        jobUid: job.uid,
        workerId: options.workerId,
      });
      return;
    }
    const relativePath = buildStoragePath("dtp-book-pdf", job.companyUid, attemptStorageKey, "pdf", {
      createdAt: job.createdAt,
    });
    savedPdfStorageUid = relativePath;
    await storage.copyRaw(relativePath, renderedPath);

    const { size } = await stat(storage.getPath(relativePath));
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
    const outputOptions = extractOutputOptions(job.options, {
      ignorePdfx: job.targetType === "BOOK_PACKAGE",
      jobUid: job.uid,
    });
    const printMarks = outputOptions.printMarks !== undefined
      ? {
          ...(outputOptions.printMarks.cropMarks !== undefined && {
            cropMarks: outputOptions.printMarks.cropMarks,
          }),
          ...(outputOptions.printMarks.bleedMarks !== undefined && {
            bleedMarks: outputOptions.printMarks.bleedMarks,
          }),
        }
      : undefined;
    const useRegistrationMarks = outputOptions.printMarks?.useRegistrationMarks;
    const bookPrintMarks = printMarks !== undefined || useRegistrationMarks !== undefined
      ? {
          ...(printMarks ?? {}),
          ...(useRegistrationMarks !== undefined && {
            useRegistrationColorSpace: useRegistrationMarks,
          }),
        }
      : undefined;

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
      const pdfx = await buildDtpPdfxOptions(job.uid, outputOptions);
      const result = await generateBookPdf({
        dataSource,
        resourceProvider,
        enableExternalArtworkSpots: true,
        ...(bookPrintMarks !== undefined && { printMarks: bookPrintMarks }),
        ...(pdfx !== undefined && pdfx),
        ...(outputOptions.inkManager !== undefined && { inkManager: outputOptions.inkManager }),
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
      if (
        outputOptions.printMarks !== undefined ||
        outputOptions.outputMode !== undefined ||
        outputOptions.inkManager !== undefined
      ) {
        logger.warn("BOOK_PACKAGE ignores printMarks, outputMode, and inkManager options", {
          jobUid: job.uid,
          hasPrintMarks: outputOptions.printMarks !== undefined,
          hasOutputMode: outputOptions.outputMode !== undefined,
          hasInkManager: outputOptions.inkManager !== undefined,
        });
      }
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
        attemptStorageKey,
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
      parsed = JSON.parse(buffer.toString("utf-8"));
    } catch (parseError) {
      throw new BookContentInvalidError(
        `Document content is not valid JSON: ${formatErrorMessage(parseError)}`,
      );
    }
    if (!isValidDocumentData(parsed, { requireNonEmptyPages: true })) {
      throw new BookContentInvalidError("Document content is not valid DocumentData");
    }

    const pageData =
      outputOptions.outputMode !== undefined
        ? { ...parsed, outputMode: outputOptions.outputMode }
        : parsed;
    const pdfx = await buildDtpPdfxOptions(job.uid, outputOptions);
    const result = await generateDtpDocumentPdf({
      companyUid: job.companyUid,
      titleUid: edition.titleUid,
      pageData,
      ...(printMarks !== undefined && { printMarks }),
      ...(useRegistrationMarks !== undefined && { useRegistrationMarks }),
      ...(outputOptions.inkManager !== undefined && { inkManagerConfig: outputOptions.inkManager }),
      ...(pdfx !== undefined && pdfx),
    });
    pdfPath = result.pdfPath;
    await saveAndComplete(pdfPath, result.pageCount);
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
      await quietUnlinkAsync(pdfPath);
    }
  }
};

/**
 * Claims and executes at most one queued output job.
 *
 * @param workerId - Identifier of the executing worker instance.
 * @returns UID of the processed job, or `null` when no job was available.
 * @throws {Error} Propagates errors thrown while claiming the next job.
 */
export const runOnce = async (workerId: string): Promise<string | null> => {
  const job = await claimNextJob(workerId);
  if (job === null) return null;
  await runClaimedJob(job, { workerId });
  return job.uid;
};
