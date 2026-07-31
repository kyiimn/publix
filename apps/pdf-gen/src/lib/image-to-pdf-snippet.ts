import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import { PDFDocument, pushGraphicsState, popGraphicsState, clip, endPath } from 'pdf-lib';
import { createLogger } from '@paper-gen/core';
import { extractAlphaMaskToSvg, extractClippingPathToSvg } from './extract-svg.js';
import path from 'node:path';
import { isFileValid, quietUnlink } from './utils.js';
import { transformSvgPathToPdfOps } from './path-utils.js';
import { randomUUID } from 'node:crypto';

const logger = createLogger('ImageToPdfSnippet');

const execAsync = promisify(exec);

const mmToPt = (mm: number): number => (mm / 25.4) * 72;

type CropMm = {
  x: number;
  y: number;
  width: number;
  height: number;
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
 * Convert an image (EPS/PDF/TIFF/JPG) to a clipped PDF snippet sized to the
 * given crop region (in mm).
 *
 * If a vector clipping path or alpha mask is found in the source image,
 * it is applied as a clip region inside the snippet PDF.
 */
export const imageToPdfSnippet = async (inputPath: string, crop: CropMm): Promise<string> => {
  const uniqueId = randomUUID();
  const finalPdfPath = `snippet_${uniqueId}.pdf`;
  const tempSrcPdf = `temp_src_${uniqueId}.pdf`;
  let svgPathFile: string | null = null;

  try {
    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);

    logger.debug('Image meta', { inputPath, pixelWidth, pixelHeight, dpi });

    await convertToSourcePdf(inputPath, tempSrcPdf, dpi);

    svgPathFile = await extractClippingPathToSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractAlphaMaskToSvg(inputPath);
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
    const hasCrop = crop.width > 0 && crop.height > 0;

    const srcWidthPt = srcSize.width;
    const srcHeightPt = srcSize.height;

    logger.debug('Size info', {
      inputPath,
      srcPdfSize: { width: srcWidthPt, height: srcHeightPt },
      imageMeta: { pixelWidth, pixelHeight, dpi },
      hasCrop,
    });

    const ptWidth = hasCrop ? mmToPt(crop.width) : srcWidthPt;
    const ptHeight = hasCrop ? mmToPt(crop.height) : srcHeightPt;
    const page = pdfDoc.addPage([ptWidth, ptHeight]);

    page.pushOperators(pushGraphicsState());

    if (dValue) {
      const scaleX = srcWidthPt / pixelWidth;
      const scaleY = srcHeightPt / pixelHeight;

      const transX = (x: number): number => (x * scaleX) - (hasCrop ? mmToPt(crop.x) : 0);
      const transY = (y: number): number => (ptHeight + (hasCrop ? mmToPt(crop.y) : 0)) - (y * scaleY);

      const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);

      if (pathOps.length > 0) {
        page.pushOperators(...pathOps);
        page.pushOperators(clip(), endPath());
      }
    }

    page.drawPage(embeddedLayout, {
      x: hasCrop ? -mmToPt(crop.x) : 0,
      y: hasCrop ? ptHeight - srcHeightPt + mmToPt(crop.y) : 0,
      width: srcWidthPt,
      height: srcHeightPt,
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