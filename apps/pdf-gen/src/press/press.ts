import { createLogger } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { join } from 'node:path';
import type { PrintStatus } from '@publix/cts-db';
import { fetchPrintControl, readPrintControlFile, type PrintControlTarget } from '../lib/print-control.js';
import { generateDocumentPdf } from '../document-pdf/index.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Press');

export const generatePressPdf = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'PRESS_PDF_GEN', target.version);

  const pageData = await readPrintControlFile(target);

  const cropMarks = target.output?.enableCropMarks === true;
  const bleedMarks = target.output?.enableBleedMarks === true;

  const { pdfPath } = await generateDocumentPdf({
    companyUid: target.companyUid,
    pageData,
    ...((cropMarks || bleedMarks) && {
      printMarks: {
        cropMarks,
        bleedMarks,
      },
    }),
  });

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  await storage.copyRaw(pressPdfPath, pdfPath);
  logger.log('Press PDF saved to storage', { path: pressPdfPath });

  if (target.output?.enablePressPdf === true) {
    const parsed = parseOutputTarget(target.output.pressPdfTarget);
    if (parsed !== null && parsed.type === 'LOCAL') {
      const filename = `${buildFilename(target, parsed.filename)}.pdf`;
      const outputPath = join(buildStorageDir('output', target.companyUid), 'press', filename);
      await storage.copyRaw(outputPath, pdfPath);
      logger.log('Press PDF copied to output', { path: outputPath, filename });
    } else if (parsed !== null && parsed.type === 'FTP') {
      logger.log('FTP target not yet implemented, skipping', { uid: target.uid });
    }
  }

  const nextStatus: PrintStatus =
    target.output?.enablePdf === true ? 'PDF'
      : target.output?.enableTiff === true ? 'TIFF'
        : 'COMPLETE';

  await updateStatus(target.uid, nextStatus, target.version);
  logger.log('Press PDF generation complete', { uid: target.uid, nextStatus });
};

export const runPress = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('INIT');
    if (target === null) {
      logger.log('No pending press work. Waiting 30s...');
      await sleep(30_000);
      continue;
    }

    try {
      await generatePressPdf(target);
    } catch (error) {
      logger.error('Press PDF generation failed', { uid: target.uid, error });
      await updateStatusWithError(target.uid, target.version);
    }
  }
};