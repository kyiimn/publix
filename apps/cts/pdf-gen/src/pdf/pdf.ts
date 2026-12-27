import { createLogger, getTempDir, quietUnlinkAsync } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PrintStatus } from '@publix/cts-db';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Pdf');
const execFileAsync = promisify(execFile);

/** Default Ghostscript execution timeout (ms). */
const DEFAULT_GS_TIMEOUT_MS = 5 * 60 * 1000;
/** Default Ghostscript stdout/stderr buffer limit (bytes). */
const DEFAULT_GS_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
/** Environment variable overriding the Ghostscript timeout (ms). */
const GS_TIMEOUT_ENV = 'PDF_GS_TIMEOUT_MS';
/** Environment variable overriding the Ghostscript output buffer limit (bytes). */
const GS_MAX_BUFFER_ENV = 'PDF_GS_MAX_BUFFER_BYTES';

/**
 * Reads a positive integer environment override, falling back to a default
 * when the variable is unset, non-numeric, or non-positive.
 *
 * @param name - Environment variable name.
 * @param defaultValue - Fallback value when the override is absent or invalid.
 * @returns Positive integer setting value.
 * @throws This function does not throw.
 */
const parsePositiveIntegerEnv = (name: string, defaultValue: number): number => {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === '' || !/^\d+$/.test(raw)) return defaultValue;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultValue;
};

/**
 * Generates a PC RGB PDF from the stored press PDF via Ghostscript, optionally
 * copies it to a LOCAL delivery target, and transitions the job status.
 *
 * FTP delivery is rejected before Ghostscript runs because FTP delivery is not
 * implemented for PDF output.
 *
 * @param target - PrintControl target snapshot fetched from the database.
 * @returns Nothing after generation, optional delivery, and status update.
 * @throws {Error} When FTP delivery is configured, Ghostscript fails, or output/status handling fails.
 */
export const generatePcPdf = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'PDF_GEN', target.version);

  const parsedPdfTarget = target.output?.enablePdf === true
    ? parseOutputTarget(target.output.pdfTarget)
    : null;
  if (parsedPdfTarget !== null && parsedPdfTarget.type === 'FTP') {
    throw new Error(`FTP delivery target is not implemented for PDF output (uid=${target.uid})`);
  }

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  const inputPdfPath = storage.getPath(pressPdfPath);
  const tempDir = await getTempDir();
  const tempOutputPath = join(tempDir, `pc_${target.uid}_${randomUUID()}.pdf`);

  const gsArgs = [
    '-dSAFER',
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    '-dPDFSETTINGS=/ebook',
    '-sProcessColorModel=DeviceRGB',
    '-sColorConversionStrategy=sRGB',
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    `-sOutputFile=${tempOutputPath}`,
    '-f',
    inputPdfPath,
  ];

  logger.log('Generating PC PDF via Ghostscript', { uid: target.uid });
  let pdfBuffer: Buffer;
  try {
    await execFileAsync('gs', gsArgs, {
      timeout: parsePositiveIntegerEnv(GS_TIMEOUT_ENV, DEFAULT_GS_TIMEOUT_MS),
      maxBuffer: parsePositiveIntegerEnv(GS_MAX_BUFFER_ENV, DEFAULT_GS_MAX_BUFFER_BYTES),
    });
    pdfBuffer = await readFile(tempOutputPath);
  } finally {
    await quietUnlinkAsync(tempOutputPath);
  }

  if (parsedPdfTarget !== null && parsedPdfTarget.type === 'LOCAL') {
    const filename = `${buildFilename(target, parsedPdfTarget.filename)}.pdf`;
    const outputPath = join(buildStorageDir('output', target.companyUid), 'pdf', filename);
    await storage.writeRaw(outputPath, pdfBuffer);
    logger.log('PC PDF saved to output', { path: outputPath, filename });
  }

  const nextStatus: PrintStatus = target.output?.enableTiff === true ? 'TIFF' : 'COMPLETE';
  await updateStatus(target.uid, nextStatus, target.version, { pdfAt: new Date() });
  logger.log('PDF generation complete', { uid: target.uid, nextStatus });
};

export const runPdf = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('PDF');
    if (target === null) {
      logger.log('No pending PDF work. Waiting 30s...');
      await sleep(30_000);
      continue;
    }

    try {
      await generatePcPdf(target);
    } catch (error) {
      logger.error('PDF generation failed', { uid: target.uid, error });
      await updateStatusWithError(target.uid, target.version);
    }
  }
};