import * as fs from 'node:fs';
import type { PrintPostDataRect } from 'layout-element/engine';
import { PDFDocument } from 'pdf-lib';
import { createLogger } from '@paper-gen/core';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';

const logger = createLogger('OverlayImage');

const MM_TO_PT = 72 / 25.4;

type ImageDisplay = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type OverlayConfig = {
  mainPdfDoc: PDFDocument;
  imagePath: string;
  rect: PrintPostDataRect;
  image: ImageDisplay;
  skipPathExtraction?: boolean;
};

export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.mainPdfDoc.getPages()[0];
    if (page === undefined) {
      throw new Error('PDF document has no pages');
    }
    const { height: pdfHeightPt } = page.getSize();

    const rectXPt = config.rect.x * MM_TO_PT;
    const rectYPt = config.rect.y * MM_TO_PT;
    const rectWPt = config.rect.width * MM_TO_PT;
    const rectHPt = config.rect.height * MM_TO_PT;
    const overlayYpt = pdfHeightPt - rectYPt - rectHPt;

    logger.debug('Overlay coords', {
      rectMm: { x: config.rect.x, y: config.rect.y, w: config.rect.width, h: config.rect.height },
      pdfHeightPt,
      rectPt: { x: rectXPt, y: overlayYpt, w: rectWPt, h: rectHPt },
      imageMm: config.image,
    });

    const pageWidthMm = config.rect.width;
    const pageHeightMm = config.rect.height;

    snippetPath = await imageToPdfSnippet(config.imagePath, {
      pageWidthMm,
      pageHeightMm,
      imageX: config.image.x,
      imageY: config.image.y,
      imageWidth: config.image.width,
      imageHeight: config.image.height,
    }, { skipPathExtraction: config.skipPathExtraction ?? false });

    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) {
      throw new Error('Failed to embed PDF page');
    }

    page.drawPage(embeddedPage, {
      x: rectXPt,
      y: overlayYpt,
      width: rectWPt,
      height: rectHPt,
    });
  } catch (error) {
    throw error;
  } finally {
    if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
};