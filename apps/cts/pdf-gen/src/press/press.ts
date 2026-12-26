import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createLogger, quietUnlinkAsync } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { isPrismaError, type PrintStatus } from '@publix/cts-db';
import { formatErrorMessage, normalizePdfStandardValue, type PdfStandard } from '@publix/dto';
import {
  loadPdfx4OutputIntent,
  resolvePdfx4IccDir,
  type Pdfx4Options,
} from '@publix/pdf-renderer';
import { fetchPrintControl, readPrintControlFile, type PrintControlTarget } from '../lib/print-control.js';
import { generateDocumentPdf } from '../document-pdf/index.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Press');

const PRESS_POLL_INTERVAL_MS = 30_000;

const isPrismaNotFoundError = (error: unknown): boolean =>
  isPrismaError(error) && error.code === 'P2025';

/**
 * Builds PDF/X-4 options for a PrintControl target when configured.
 *
 * @param target - PrintControl target snapshot.
 * @param pdfStandard - Validated PDF standard for this target.
 * @returns Options or undefined for non-PDFX4 output.
 * @throws {Error} When PDFX4 has no preset ID or the ICC cannot be loaded.
 */
const buildPressPdfx4Options = async (
  target: PrintControlTarget,
  pdfStandard: PdfStandard,
): Promise<Pdfx4Options | undefined> => {
  if (pdfStandard !== 'PDFX4' || target.output === null) return undefined;
  if (target.output.enablePressPdf !== true || target.output.enableTiff === true) {
    throw new Error(
      `PDF/X-4 output requires enablePressPdf=true and enableTiff=false (uid=${target.uid})`,
    );
  }
  const presetId = target.output.pdfx4OutputIntent;
  const trimmedPresetId = presetId?.trim() ?? '';
  if (trimmedPresetId === '') {
    throw new Error(`PDF/X-4 output requires pdfx4OutputIntent (uid=${target.uid})`);
  }
  const iccDir = process.env.PDFX4_ICC_DIR?.trim()
    || resolvePdfx4IccDir({ packageName: '@publix/cts-pdf-gen', fromUrl: import.meta.url });
  const outputIntent = await loadPdfx4OutputIntent({ presetId: trimmedPresetId, iccDir });
  return {
    outputIntent,
    documentTitle: target.uid,
    documentKey: `${target.uid}@${target.version}`,
    ...(process.env.PDFX4_QPDF_CHECK === 'true' && { qpdfCheck: true }),
  };
};

/**
 * press 렌더 임시 PDF들을 정리한다. 없는 파일(ENOENT)은 무시하고 원래 예외를
 * 가리지 않도록 정리 실패는 경고 로그만 남긴다.
 *
 * @param paths - 삭제할 임시 파일 경로 목록.
 * @returns 없음.
 * @throws This function does not throw.
 */
const cleanupTempPdfs = async (paths: readonly string[]): Promise<void> => {
  await Promise.all(paths.map((filePath) => quietUnlinkAsync(filePath)));
};

/**
 * Generates press PDF output for a single PrintControl target, copies artifacts
 * to storage (and local delivery target when configured), and transitions status.
 *
 * @param target - PrintControl target snapshot fetched from DB.
 * @returns Nothing when generation and status transition succeed.
 * @throws {Error} When reading input, rendering, copying artifacts, or updating status fails.
 */
export const generatePressPdf = async (target: PrintControlTarget): Promise<void> => {
  // Validate pdfStandard inside generatePressPdf (under runPress's per-job try/catch)
  // so a single corrupt DB row transitions to ERROR instead of crash-looping the daemon.
  const pdfStandard = target.output === null
    ? 'NONE'
    : normalizePdfStandardValue(target.output.pdfStandardRaw, `PrintControl uid=${target.uid}`);

  await updateStatus(target.uid, 'PRESS_PDF_GEN', target.version);

  const pageData = await readPrintControlFile(target);

  const cropMarks = target.output?.enableCropMarks === true;
  const bleedMarks = target.output?.enableBleedMarks === true;
  const printMarksOption = (cropMarks || bleedMarks)
    ? { printMarks: { cropMarks, bleedMarks } }
    : {};

  const pdfx = await buildPressPdfx4Options(target, pdfStandard);
  const tempPaths: string[] = [];

  try {
    let pressStorageSourcePath: string;
    let pressDeliveryPath: string;

    const rawPressTarget = target.output?.enablePressPdf === true
      ? target.output.pressPdfTarget
      : null;
    const parsedPressTarget = target.output?.enablePressPdf === true
      ? parseOutputTarget(rawPressTarget)
      : null;
    const hasLocalPressDelivery = parsedPressTarget !== null && parsedPressTarget.type === 'LOCAL';

    if (
      target.output?.enablePressPdf === true &&
      rawPressTarget !== null &&
      rawPressTarget !== undefined &&
      parsedPressTarget === null
    ) {
      throw new Error(`Invalid pressPdfTarget configuration (uid=${target.uid})`);
    }

    let resolvedDeliveryOutputPath: { outputPath: string; filename: string } | null = null;
    if (hasLocalPressDelivery) {
      const filename = `${buildFilename(target, parsedPressTarget.filename)}.pdf`;
      const baseRelativeDir = join(buildStorageDir('output', target.companyUid), 'press');
      const resolvedBaseDir = resolve(baseRelativeDir);
      const resolvedOutputPath = resolve(baseRelativeDir, filename);
      const rel = relative(resolvedBaseDir, resolvedOutputPath);
      if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new Error(`Resolved press delivery path escapes output directory (uid=${target.uid}, filename=${filename})`);
      }
      resolvedDeliveryOutputPath = { outputPath: join(baseRelativeDir, filename), filename };
    }

    if (pdfx !== undefined && target.output?.enablePdf === true) {
      if (parsedPressTarget === null) {
        throw new Error(`PDF/X-4 output requires a valid pressPdfTarget (uid=${target.uid})`);
      }
      // Independent snapshots: renderer may mutate pageData/options in place.
      const generalPageData = structuredClone(pageData);
      const general = await generateDocumentPdf({
        companyUid: target.companyUid,
        pageData: generalPageData,
        ...structuredClone(printMarksOption),
      });
      tempPaths.push(general.pdfPath);
      pressStorageSourcePath = general.pdfPath;
      // Always render & validate PDF/X-4 even for FTP targets so violations cannot bypass silently.
      const pdfxPageData = structuredClone(pageData);
      const pdfxResult = await generateDocumentPdf({
        companyUid: target.companyUid,
        pageData: pdfxPageData,
        ...structuredClone(printMarksOption),
        pdfx,
      });
      tempPaths.push(pdfxResult.pdfPath);
      pressDeliveryPath = pdfxResult.pdfPath;
    } else if (pdfx !== undefined) {
      // Storage-only press-pdf rendering path: `pressPdfTarget` may intentionally be null
      // when `enablePdf === false` (no separate delivery copy is required).
      const pdfxResult = await generateDocumentPdf({
        companyUid: target.companyUid,
        pageData,
        ...printMarksOption,
        pdfx,
      });
      tempPaths.push(pdfxResult.pdfPath);
      pressStorageSourcePath = pdfxResult.pdfPath;
      pressDeliveryPath = pdfxResult.pdfPath;
    } else {
      const general = await generateDocumentPdf({
        companyUid: target.companyUid,
        pageData,
        ...printMarksOption,
      });
      tempPaths.push(general.pdfPath);
      pressStorageSourcePath = general.pdfPath;
      pressDeliveryPath = general.pdfPath;
    }

    const savedPaths: string[] = [];
    const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
    await storage.copyRaw(pressPdfPath, pressStorageSourcePath);
    savedPaths.push(pressPdfPath);
    logger.log('Press PDF saved to storage', { path: pressPdfPath });

    if (target.output?.enablePressPdf === true) {
      if (resolvedDeliveryOutputPath !== null) {
        const { outputPath, filename } = resolvedDeliveryOutputPath;
        try {
          await storage.copyRaw(outputPath, pressDeliveryPath);
          savedPaths.push(outputPath);
        } catch (deliveryError) {
          await storage.delete(pressPdfPath).catch((deleteError: unknown) => {
            logger.warn('Failed to roll back press PDF after delivery copy failure', {
              path: pressPdfPath,
              error: formatErrorMessage(deleteError),
            });
          });
          throw deliveryError;
        }
        logger.log('Press PDF copied to output', { path: outputPath, filename });
      } else if (parsedPressTarget !== null && parsedPressTarget.type === 'FTP') {
        if (pdfx !== undefined && target.output.enablePdf === true) {
          const pdfx4ArchivePath = buildStoragePath(
            'press-pdf',
            target.companyUid,
            `${target.uid}-pdfx4`,
            'pdf',
            { pubDate: target.pubDate },
          );
          try {
            await storage.copyRaw(pdfx4ArchivePath, pressDeliveryPath);
            savedPaths.push(pdfx4ArchivePath);
          } catch (archiveError) {
            await storage.delete(pressPdfPath).catch((deleteError: unknown) => {
              logger.warn('Failed to roll back press PDF after PDF/X-4 archive failure', {
                path: pressPdfPath,
                error: formatErrorMessage(deleteError),
              });
            });
            throw archiveError;
          }
          logger.warn(
            'FTP target not yet implemented; skipping delivery copy and archiving validated PDF/X-4 artifact',
            { uid: target.uid, enablePdf: target.output.enablePdf, pdfStandard, pdfx4ArchivePath },
          );
        } else {
          logger.warn(
            'FTP target not yet implemented; skipping delivery copy',
            { uid: target.uid, enablePdf: target.output.enablePdf, pdfStandard },
          );
        }
      } else {
        logger.warn('Press PDF enabled without pressPdfTarget; skipping delivery copy', {
          uid: target.uid,
        });
      }
    }

    const nextStatus: PrintStatus =
      target.output?.enablePdf === true ? 'PDF'
        : target.output?.enableTiff === true ? 'TIFF'
          : 'COMPLETE';

    try {
      await updateStatus(target.uid, nextStatus, target.version);
    } catch (statusError) {
      // Trade-off: `press-pdf` storage paths are keyed by `(companyUid, uid)` without a
      // version suffix (unlike `print-control`). On `P2025` (version mismatch), we preserve
      // saved artifacts so we do not delete a newer version's file; on other DB errors, we
      // roll back our saved paths best-effort.
      if (isPrismaNotFoundError(statusError)) {
        logger.warn('PrintControl version mismatch during status update; keeping saved artifacts', {
          uid: target.uid,
          version: target.version,
          savedPaths,
        });
      } else {
        await Promise.all(savedPaths.map((savedPath) =>
          storage.delete(savedPath).catch((deleteError: unknown) => {
            logger.warn('Failed to roll back saved press artifact after status update failure', {
              path: savedPath,
              error: formatErrorMessage(deleteError),
            });
          }),
        ));
      }
      throw statusError;
    }
    logger.log('Press PDF generation complete', { uid: target.uid, nextStatus });
  } finally {
    await cleanupTempPdfs(tempPaths);
  }
};

/**
 * Runs the continuous press PDF worker loop polling `INIT` PrintControl rows.
 *
 * @returns Never resolves under normal operation.
 * @throws {Error} Only when polling itself throws outside per-job handling.
 */
export const runPress = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('INIT');
    if (target === null) {
      logger.log('No pending press work. Waiting 30s...');
      await sleep(PRESS_POLL_INTERVAL_MS);
      continue;
    }

    try {
      await generatePressPdf(target);
    } catch (error) {
      logger.error('Press PDF generation failed', { uid: target.uid, error });
      if (!isPrismaNotFoundError(error)) {
        await updateStatusWithError(target.uid, target.version);
      }
    }
  }
};
