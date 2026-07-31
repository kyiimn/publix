import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import { PDFDocument, pushGraphicsState, popGraphicsState, clip, endPath } from 'pdf-lib';
import { createLogger } from '@paper-gen/core';
import { extractClipPathAsSvg, extractMaskChannelAsSvg } from '@paper-gen/imaging';
import path from 'node:path';
import { isFileValid, quietUnlink } from './utils.js';
import { transformSvgPathToPdfOps } from './path-utils.js';
import { randomUUID } from 'node:crypto';

const logger = createLogger('ImageToPdfSnippet');

const execAsync = promisify(exec);

const mmToPt = (mm: number): number => (mm / 25.4) * 72;

type SnippetInput = {
  pageWidthMm: number;
  pageHeightMm: number;
  imageX: number;
  imageY: number;
  imageWidth: number;
  imageHeight: number;
};

type ImageMeta = {
  width: number;
  height: number;
  dpi: number;
};

async function getDFromSvgFile(svgFilePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    let match = content.match(/<path[^>]*\bd\s*=\s*["']([^"']+)["']/i);

    if (!match) {
      match = content.match(/\bd\s*=\s*["']([^"']+)["']/);
    }

    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

async function convertToSourcePdf(inputPath: string, outputPath: string, originalDpi: number): Promise<void> {
  const ext = path.extname(inputPath).toLowerCase();

  if (ext === '.eps' || ext === '.pdf') {
    const gsCmd = [
      `gs`,
      `-dEPSCrop`,
      `-sDEVICE=pdfwrite`,
      `-dNOPAUSE -dBATCH`,
      `-dPDFSETTINGS=/prepress`,
      `-sOutputFile="${outputPath}"`,
      `"${inputPath}"`,
    ].join(' ');

    await execAsync(gsCmd);
  } else {
    const magickCmd = [
      `magick`,
      `-density ${originalDpi}`,
      `"${inputPath}[0]"`,
      `-colorspace CMYK`,
      `-compress zip`,
      `-define pdf:use-trimbox=true`,
      `"${outputPath}"`,
    ].join(' ');

    await execAsync(magickCmd);
  }
}

async function getImageMeta(inputPath: string): Promise<ImageMeta> {
  try {
    const { stdout } = await execAsync(
      `magick identify -format "%w|%h|%x" "${inputPath}[0]"`,
    );

    const [wStr, hStr, dpiStr] = stdout.trim().split('|');

    const width = parseInt(wStr ?? '0', 10);
    const height = parseInt(hStr ?? '0', 10);
    let dpi = parseFloat(dpiStr ?? '72');

    if (dpiStr?.toLowerCase().includes('centimeter')) {
      dpi = Math.round(dpi * 2.54);
    }

    if (!dpi || dpi <= 0) dpi = 72;

    return { width, height, dpi };
  } catch {
    return { width: 0, height: 0, dpi: 72 };
  }
}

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
  const finalPdfPath = `snippet_${uniqueId}.pdf`;
  const tempSrcPdf = `temp_src_${uniqueId}.pdf`;
  let svgPathFile: string | null = null;

  try {
    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);

    logger.debug('Image meta', { inputPath, pixelWidth, pixelHeight, dpi });

    await convertToSourcePdf(inputPath, tempSrcPdf, dpi);

    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }
    const dValue = svgPathFile ? await getDFromSvgFile(svgPathFile) : null;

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