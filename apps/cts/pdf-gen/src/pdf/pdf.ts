import { createLogger, getTempDir, quietUnlinkAsync } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PrintStatus } from '@publix/cts-db';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Pdf');
const execFileAsync = promisify(execFile);

const generatePcPdf = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'PDF_GEN', target.version);

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  const inputPdfPath = storage.getPath(pressPdfPath);
  const tempDir = await getTempDir();
  const tempOutputPath = join(tempDir, `pc_${target.uid}.pdf`);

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
    await execFileAsync('gs', gsArgs);
    pdfBuffer = await readFile(tempOutputPath);
  } finally {
    await quietUnlinkAsync(tempOutputPath);
  }

  if (target.output?.enablePdf === true) {
    const parsed = parseOutputTarget(target.output.pdfTarget);
    if (parsed !== null && parsed.type === 'LOCAL') {
      const filename = `${buildFilename(target, parsed.filename)}.pdf`;
      const outputPath = join(buildStorageDir('output', target.companyUid), 'pdf', filename);
      await storage.writeRaw(outputPath, pdfBuffer);
      logger.log('PC PDF saved to output', { path: outputPath, filename });
    } else if (parsed !== null && parsed.type === 'FTP') {
      logger.log('FTP target not yet implemented, skipping', { uid: target.uid });
    }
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