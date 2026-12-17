import { promises as fs } from 'node:fs';
import { PDFDocument, pushGraphicsState, popGraphicsState, translate, rotateDegrees, scale, clip, endPath } from 'pdf-lib';
import { createLogger, getTempDir } from '@publix/core';
import { join } from 'node:path';
import {
  extractClipPathAsSvg,
  extractMaskChannelAsSvg,
  extractSvgPathData,
  extractSvgPathDataEx,
  getImageMeta,
  convertImageToPdf,
  transformSvgPathToPdfOps,
  type SvgPathDataEx,
} from '@publix/imaging';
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
  flipX?: boolean;
  flipY?: boolean;
  rotation?: number;
};

type SnippetOptions = {
  /**
   * When `true`, skip clip-path and mask-channel extraction entirely.
   * The image is embedded in the PDF without any clipping path applied.
   *
   * @default false
   */
  skipPathExtraction?: boolean;
};

/**
 * Convert an image (EPS/PDF/TIFF/JPG) to a PDF snippet that replicates the
 * canvas clip-as-crop model.
 *
 * Snippet page size = frame size (mm). Source image is drawn at (imageX, imageY)
 * with (imageWidth, imageHeight) — both in mm — and clipped to the page
 * boundary, mirroring `LayoutImageElement._drawImage`.
 *
 * If a vector clipping path or alpha mask is found in the source image,
 * it is applied as an additional clip region inside the snippet PDF.
 * When `options.skipPathExtraction` is `true`, path extraction is skipped
 * and the image is embedded without any clipping path.
 *
 * @param inputPath - Absolute path to the source image.
 * @param input - {@link SnippetInput} (page size + image display rect, mm).
 * @param options - Rendering options.
 * @returns Absolute path to the generated snippet PDF.
 * @throws {Error} If PDF generation fails.
 */
export const imageToPdfSnippet = async (inputPath: string, input: SnippetInput, options: SnippetOptions = {}): Promise<string> => {
  const { skipPathExtraction = false } = options;
  const uniqueId = randomUUID();
  const tempDir = await getTempDir();
  const finalPdfPath = join(tempDir, `snippet_${uniqueId}.pdf`);
  const tempSrcPdf = join(tempDir, `temp_src_${uniqueId}.pdf`);
  let svgPathFile: string | null = null;

  try {
    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);

    logger.debug('Image meta', { inputPath, pixelWidth, pixelHeight, dpi });

    await convertImageToPdf(inputPath, tempSrcPdf, dpi);

    if (skipPathExtraction) {
      // Path extraction explicitly skipped — embed image without clipping path
      logger.debug('Path extraction skipped for image', { inputPath });
    } else {
      svgPathFile = await extractClipPathAsSvg(inputPath);
      if (!svgPathFile) {
        svgPathFile = await extractMaskChannelAsSvg(inputPath);
      }
    }

    // Strategy A/E: SVG 가 Potrace 나 단일 path 클립이면 viewBox 메타데이터로
    // 좌표계를 정규화한다. 실패 시 레거시 extractSvgPathData 로 폴백.
    let svgDataEx: SvgPathDataEx | null = null;
    let dValue: string | null = null;

    if (svgPathFile) {
      svgDataEx = await extractSvgPathDataEx(svgPathFile);
      if (!svgDataEx) {
        dValue = await extractSvgPathData(svgPathFile);
      } else {
        dValue = svgDataEx.d;
      }
    }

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

    const hasFlipX = input.flipX === true;
    const hasFlipY = input.flipY === true;
    const rotDeg = input.rotation ?? 0;
    const hasRot = Math.abs(rotDeg) > 1e-9;
    if (hasFlipX || hasFlipY || hasRot) {
      const cxPt = imageXPt + imageWidthPt / 2;
      const cyPt = pageHeightPt - (imageYPt + imageHeightPt / 2);
      page.pushOperators(
        translate(cxPt, cyPt),
        ...(hasRot ? [rotateDegrees(-rotDeg)] : []),
        ...(hasFlipX || hasFlipY ? [scale(hasFlipX ? -1 : 1, hasFlipY ? -1 : 1)] : []),
        translate(-cxPt, -cyPt),
      );
    }

    if (dValue) {
      // 좌표계 정규화: SVG 의 viewBox 단위를 페이지 pt 단위로 변환.
      // svgDataEx 가 있으면 viewBox 기반 스케일링 (Layer 1),
      // 없으면 픽셀 기반 스케일링 (레거시) 을 사용한다.
      const refWidth = svgDataEx?.viewBoxWidth && svgDataEx.viewBoxWidth > 0
        ? svgDataEx.viewBoxWidth
        : pixelWidth;
      const refHeight = svgDataEx?.viewBoxHeight && svgDataEx.viewBoxHeight > 0
        ? svgDataEx.viewBoxHeight
        : pixelHeight;

      const displayScaleX = imageWidthPt / refWidth;
      const displayScaleY = imageHeightPt / refHeight;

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