/**
 * Image processing utilities for print imaging.
 *
 * Provides image composition, resizing, format conversion,
 * metadata retrieval, and raster operations for prepress workflows.
 *
 * @module image
 */

export { renderMaskedPng } from './masked-png.js';
export { getImageMeta, type ImageMeta } from './image-meta.js';
export { convertImageToPdf } from './image-to-pdf.js';