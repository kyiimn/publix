/**
 * Image processing utilities for print imaging.
 *
 * Provides image composition, resizing, format conversion,
 * metadata retrieval, and raster operations for prepress workflows.
 *
 * @module image
 */

export { renderMaskedPng, type RenderMaskedPngOptions } from './masked-png.js';
export { getImageMeta, type ImageMeta } from './image-meta.js';
export { getImageMetaExtended, type ImageMetaExtended, type ColorType } from './image-meta-extended.js';
export { generateThumbnail } from './thumbnail.js';
export {
  convertImageToPdf,
  convertArtworkToProbePdf,
  buildGhostscriptProbeArgs,
  buildGhostscriptPdfx4Args,
  buildRasterPdfx4Steps,
  assertSafeGsInputPath,
  assertSafeGsPermitPath,
  assertSafeGsOutputPath,
  isPdfCompatibleFile,
  type Pdfx4ArtworkOptions,
  type ConvertImageToPdfOptions,
} from './image-to-pdf.js';
