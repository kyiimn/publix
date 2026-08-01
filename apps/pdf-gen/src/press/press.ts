import { createLogger, getTempDir } from '@paper-gen/core';
import { buildStoragePath, buildStorageDir } from '@paper-gen/storage';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrintStatus } from '@paper-gen/db';
import { fetchPrintControl, readPrintControlFile, type PrintControlTarget } from '../lib/print-control.js';
import { loadFonts } from '../lib/load-fonts.js';
import { loadColors } from '../lib/load-colors.js';
import { inlineImages } from '../lib/inline-images.js';
import { storage } from '../lib/storage.js';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Press');

const generatePressPdf = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'PRESS_PDF_GEN', target.version);

  const documentData = await readPrintControlFile(target);
  const fonts = await loadFonts(target.companyUid);
  const colorSet = await loadColors(target.companyUid);
  const { documentData: inlinedDoc, realImages } = await inlineImages(documentData, target.companyUid);

  const outputDir = await getTempDir();

  const { postData } = await extractPostData({
    documentData: inlinedDoc,
    fonts,
    colorSet,
  });

  const result = await renderPdf({
    widthMm: inlinedDoc.width,
    heightMm: inlinedDoc.height,
    postData,
    fonts,
    realImages,
    outputDir,
  });

  const pdfBuffer = await readFile(result.finalPdfPath);

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  await storage.writeRaw(pressPdfPath, pdfBuffer);
  logger.log('Press PDF saved to storage', { path: pressPdfPath });

  if (target.output?.enablePressPdf === true) {
    const parsed = parseOutputTarget(target.output.pressPdfTarget);
    if (parsed !== null && parsed.type === 'LOCAL') {
      const filename = `${buildFilename(target, parsed.filename)}.pdf`;
      const outputPath = join(buildStorageDir('output', target.companyUid), 'press', filename);
      await storage.writeRaw(outputPath, pdfBuffer);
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