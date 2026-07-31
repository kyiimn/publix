import * as fs from 'node:fs';
import type { PrintPostDataRect } from 'layout-element';
import { PDFDocument } from 'pdf-lib';
import { createLogger } from '@paper-gen/core';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';

const logger = createLogger('OverlayImage');

const PX_TO_PT = 72 / 96;

type OverlayConfig = {
  mainPdfDoc: PDFDocument;
  imagePath: string;
  rect: PrintPostDataRect;
  crop: PrintPostDataRect;
};

export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.mainPdfDoc.getPages()[0];
    if (page === undefined) {
      throw new Error('PDF document has no pages');
    }
    const { height: pdfHeightPt } = page.getSize();

    const xPt = config.rect.x * PX_TO_PT;
    const wPt = config.rect.width * PX_TO_PT;
    const hPt = config.rect.height * PX_TO_PT;
    const yPt = pdfHeightPt - (config.rect.y * PX_TO_PT) - hPt;

    logger.debug('Overlay coords', {
      rectPx: { x: config.rect.x, y: config.rect.y, w: config.rect.width, h: config.rect.height },
      pdfHeightPt,
      coordsPt: { x: xPt, y: yPt, w: wPt, h: hPt },
      crop: config.crop,
    });

    snippetPath = await imageToPdfSnippet(config.imagePath, config.crop);

    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) {
      throw new Error('Failed to embed PDF page');
    }

    page.drawPage(embeddedPage, {
      x: xPt,
      y: yPt,
      width: wPt,
      height: hPt,
    });
  } catch (error) {
    throw error;
  } finally {
    //if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
};