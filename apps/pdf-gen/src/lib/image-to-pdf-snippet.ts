import { promises as fs } from 'node:fs';
import { PDFDocument, pushGraphicsState, popGraphicsState, clip, endPath } from 'pdf-lib';
import { createLogger, getTempDir } from '@paper-gen/core';
import { join } from 'node:path';
import {
  extractClipPathAsSvg,
  extractMaskChannelAsSvg,
  extractSvgPathData,
  getImageMeta,
  convertImageToPdf,
  transformSvgPathToPdfOps,
} from '@paper-gen/imaging';
import { isFileValid, quietUnlink } from './utils.js';
import { randomUUID } from 'node:crypto';

const logger = createLogger('ImageToPdfSnippet');

const mmToPt = (mm: number): number => (mm / 25.4) * 72;

type SnippetInput = {
  pageWidthMm: number;
  pageHeightMm: number;
  imageX: number;
  imageY: number;
  imageWidth: number;
  imageHeight: number;
};

/**
 * Convert an image (EPS/PDF/TIFF/JPG) to a PDF snippet that replicates the
 * canvas clip-as-crop model.
 *
 * Snippet page size = box size (mm). Source image is drawn at (imageX, imageY)
 * with (imageWidth, imageHeight) — both in mm — and clipped to the page
 * boundary, mirroring `LayoutImageElement._drawImage`.
 *
 * If a vector clipping path or alpha mask is found in the source image,
 * it is applied as an additional clip region inside the snippet PDF.
 *
 * @param inputPath - Absolute path to the source image.
 * @param input - {@link SnippetInput} (page size + image display rect, mm).
 * @returns Absolute path to the generated snippet PDF.
 * @throws {Error} If PDF generation fails.
 */
export const imageToPdfSnippet = async (inputPath: string, input: SnippetInput): Promise<string> => {
  const uniqueId = randomUUID();
  const tempDir = await getTempDir();
  const finalPdfPath = join(tempDir, `snippet_${uniqueId}.pdf`);
  const tempSrcPdf = join(tempDir, `temp_src_${uniqueId}.pdf`);
  let svgPathFile: string | null = null;

  try {
    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);

    logger.debug('Image meta', { inputPath, pixelWidth, pixelHeight, dpi });

    await convertImageToPdf(inputPath, tempSrcPdf, dpi);

    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }
    const dValue = svgPathFile ? await extractSvgPathData(svgPathFile) : null;

    const srcPdfBytes = await fs.readFile(tempSrcPdf);
    const pdfDoc = await PDFDocument.create();
    const embeddedPages = await pdfDoc.embedPdf(srcPdfBytes, [0]);
    const embeddedLayout = embeddedPages[0];
    if (embeddedLayout === undefined) {
      throw new Error('Failed to embed PDF page');
    }

    const srcSize = embeddedLayout.size();
    const srcWidthPt = srcSize.width;
    const srcHeightPt = srcSize.height;

    const pageWidthPt = mmToPt(input.pageWidthMm);
    const pageHeightPt = mmToPt(input.pageHeightMm);
    const imageXPt = mmToPt(input.imageX);
    const imageYPt = mmToPt(input.imageY);
    const imageWidthPt = mmToPt(input.imageWidth);
    const imageHeightPt = mmToPt(input.imageHeight);

    logger.debug('Size info', {
      inputPath,
      srcPdfSize: { width: srcWidthPt, height: srcHeightPt },
      imageMeta: { pixelWidth, pixelHeight, dpi },
      snippetPage: { width: pageWidthPt, height: pageHeightPt },
      imageRect: { x: imageXPt, y: imageYPt, w: imageWidthPt, h: imageHeightPt },
    });

    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

    page.pushOperators(pushGraphicsState());

    if (dValue) {
      const displayScaleX = imageWidthPt / pixelWidth;
      const displayScaleY = imageHeightPt / pixelHeight;

      const transX = (x: number): number => x * displayScaleX + imageXPt;
      const transY = (y: number): number => pageHeightPt - imageYPt - (y * displayScaleY);

      const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);

      if (pathOps.length > 0) {
        page.pushOperators(...pathOps);
        page.pushOperators(clip(), endPath());
      }
    }

    page.drawPage(embeddedLayout, {
      x: imageXPt,
      y: pageHeightPt - imageYPt - imageHeightPt,
      width: imageWidthPt,
      height: imageHeightPt,
    });

    page.pushOperators(popGraphicsState());

    const finalPdfBytes = await pdfDoc.save();
    await fs.writeFile(finalPdfPath, finalPdfBytes);

    return finalPdfPath;
  } catch (error) {
    throw error;
  } finally {
    if (tempSrcPdf && isFileValid(tempSrcPdf)) quietUnlink(tempSrcPdf);
    if (svgPathFile) quietUnlink(svgPathFile);
  }
};