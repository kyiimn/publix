import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createLogger, quietUnlinkAsync } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { isPrismaError, type PrintStatus } from '@publix/cts-db';
import {
  formatErrorMessage,
  normalizePdfStandardValue,
  normalizeSpotColorPolicyValue,
  resolvePdfx1aFlattenSettings,
  type PdfStandard,
} from '@publix/dto';
import {
  loadPdfx4OutputIntent,
  resolvePdfx4IccDir,
  type Pdfx1aOptions,
  type Pdfx4Options,
} from '@publix/pdf-renderer';
import { fetchPrintControl, readPrintControlFile, type PrintControlTarget } from '../lib/print-control.js';
import { generateDocumentPdf } from '../document-pdf/index.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Press');

const PRESS_POLL_INTERVAL_MS = 30_000;

/**
 * Parses a strict boolean environment variable matching only the exact string `'true'`.
 *
 * @param value - Raw environment variable value.
 * @returns `true` only when `value === 'true'`, otherwise `false`.
 * @throws This function does not throw.
 */
const parseStrictTrueEnv = (value: string | undefined): boolean => value === 'true';

const parseBooleanOption = (
  value: string | undefined,
  defaultValue: boolean,
  envName?: string,
): boolean => {
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return defaultValue;
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  logger.warn('Invalid boolean environment variable; falling back to default', {
    ...(envName !== undefined && { envName }),
    value,
    defaultValue,
  });
  return defaultValue;
};

const resolveBooleanSetting = (
  explicit: boolean | null | undefined,
  envValue: string | undefined,
  defaultValue: boolean,
  envName?: string,
): boolean => {
  if (typeof explicit === 'boolean') return explicit;
  return parseBooleanOption(envValue, defaultValue, envName);
};

const isPrismaNotFoundError = (error: unknown): boolean =>
  isPrismaError(error) && error.code === 'P2025';

/**
 * Builds PDF/X options for a PrintControl target when configured.
 *
 * Returns a `{ pdfx }` object for `PDFX4` and a `{ pdfx1a }` object for
 * `PDFX1A`, so the caller spreads the result straight into `generateDocumentPdf`.
 * Both standards share the same press/TIFF and ICC-preset requirements.
 *
 * @param target - PrintControl target snapshot.
 * @param pdfStandard - Validated PDF standard for this target.
 * @returns `{ pdfx }`, `{ pdfx1a }`, or `undefined` for non-PDF/X output.
 * @throws {Error} When the standard has no preset ID, its flags are invalid,
 *   the ICC cannot be loaded, or a flatten setting is invalid.
 */
const buildPressPdfxOptions = async (
  target: PrintControlTarget,
  pdfStandard: PdfStandard,
): Promise<{ pdfx: Pdfx4Options } | { pdfx1a: Pdfx1aOptions } | undefined> => {
  if (pdfStandard !== 'PDFX4' && pdfStandard !== 'PDFX1A') return undefined;
  if (target.output === null) return undefined;
  const standardLabel = pdfStandard === 'PDFX4' ? 'PDF/X-4' : 'PDF/X-1a:2001';
  if (target.output.enablePressPdf !== true || target.output.enableTiff === true) {
    throw new Error(
      `${standardLabel} output requires enablePressPdf=true and enableTiff=false (uid=${target.uid})`,
    );
  }
  const presetId = target.output.pdfx4OutputIntent;
  const trimmedPresetId = presetId?.trim() ?? '';
  if (trimmedPresetId === '') {
    throw new Error(`${standardLabel} output requires pdfx4OutputIntent (uid=${target.uid})`);
  }
  const iccDir = process.env.PDFX4_ICC_DIR?.trim()
    || resolvePdfx4IccDir({ packageName: '@publix/cts-pdf-gen', fromUrl: import.meta.url });
  const outputIntent = await loadPdfx4OutputIntent({ presetId: trimmedPresetId, iccDir });
  const spotColorPolicy = normalizeSpotColorPolicyValue(
    target.output.spotColorPolicy,
    `uid=${target.uid}`,
  );
  const resolveJpxPolicy = (
    explicit: string | null | undefined,
    envValue: string | undefined,
    envName: string,
  ): 'reencode' | 'preserve' => {
    const parse = (value: string | null | undefined, source: string): 'reencode' | 'preserve' | undefined => {
      if (value === undefined || value === null) return undefined;
      const normalized = value.trim().toLowerCase();
      if (normalized === '') return undefined;
      if (normalized === 'reencode' || normalized === 'preserve') return normalized;
      logger.warn('Invalid JPX policy; falling back to default', {
        source,
        envName,
        value,
        defaultValue: 'reencode',
      });
      return undefined;
    };
    const explicitValue = parse(explicit, 'output');
    if (explicitValue !== undefined) return explicitValue;
    return parse(envValue, 'env') ?? 'reencode';
  };
  const isPdfx1a = pdfStandard === 'PDFX1A';
  const assumeSrgbEnvName = isPdfx1a
    ? 'PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB'
    : 'PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB';
  const rejectLegacyAiEnvName = isPdfx1a
    ? 'PDFX1A_REJECT_LEGACY_AI'
    : 'PDFX4_REJECT_LEGACY_AI';
  const shared = {
    outputIntent,
    documentTitle: target.uid,
    documentKey: `${target.uid}@${target.version}`,
    spotColorPolicy,
    assumeSrgbForUntaggedRgb: resolveBooleanSetting(
      target.output.assumeSrgbForUntaggedRgb,
      isPdfx1a
        ? (process.env.PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB
            ?? process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB)
        : process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB,
      true,
      assumeSrgbEnvName,
    ),
    rejectLegacyAi: resolveBooleanSetting(
      target.output.rejectLegacyAi,
      isPdfx1a
        ? (process.env.PDFX1A_REJECT_LEGACY_AI ?? process.env.PDFX4_REJECT_LEGACY_AI)
        : process.env.PDFX4_REJECT_LEGACY_AI,
      false,
      rejectLegacyAiEnvName,
    ),
  };
  if (pdfStandard === 'PDFX4') {
    return {
      pdfx: {
        ...shared,
        jpxPolicy: resolveJpxPolicy(
          target.output.jpxPolicy,
          process.env.PDFX4_JPX_POLICY,
          'PDFX4_JPX_POLICY',
        ),
        qpdfCheck: parseStrictTrueEnv(process.env.PDFX4_QPDF_CHECK),
      },
    };
  }
  return {
    pdfx1a: {
      ...shared,
      flatten: resolvePdfx1aFlattenSettings({ stored: target.output, env: process.env }),
      qpdfCheck: parseStrictTrueEnv(process.env.PDFX1A_QPDF_CHECK),
    },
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

  const pdfxOptions = await buildPressPdfxOptions(target, pdfStandard);
  const tempPaths: string[] = [];

  try {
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
    if (
      parsedPressTarget !== null
      && parsedPressTarget.type === 'FTP'
      && (pdfStandard === 'PDFX4' || pdfStandard === 'PDFX1A')
    ) {
      throw new Error(
        `FTP delivery target is not implemented for ${pdfStandard} output (uid=${target.uid})`,
      );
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

    const rendered = await generateDocumentPdf({
      companyUid: target.companyUid,
      pageData,
      ...printMarksOption,
      ...(pdfxOptions ?? {}),
    });
    tempPaths.push(rendered.pdfPath);

    const savedPaths: string[] = [];
    const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
    await storage.copyRaw(pressPdfPath, rendered.pdfPath);
    savedPaths.push(pressPdfPath);
    logger.log('Press PDF saved to storage', { path: pressPdfPath });

    if (target.output?.enablePressPdf === true) {
      if (resolvedDeliveryOutputPath !== null) {
        const { outputPath, filename } = resolvedDeliveryOutputPath;
        try {
          await storage.copyRaw(outputPath, rendered.pdfPath);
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
      } else if (
        pdfStandard === 'NONE'
        && parsedPressTarget !== null
        && parsedPressTarget.type === 'FTP'
      ) {
        logger.warn(
          'FTP target not yet implemented for non-PDF/X delivery; skipping delivery copy',
          { uid: target.uid, enablePdf: target.output.enablePdf },
        );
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
