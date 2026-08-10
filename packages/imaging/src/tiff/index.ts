/**
 * TIFF (Tagged Image File Format) utilities for print imaging.
 *
 * Provides TIFF-to-grayscale-raw extraction and dimension querying
 * for prepress plate separation workflows.
 *
 * @module tiff
 */

export { tiffToGrayRaw } from './tiff-to-gray-raw.js';
export { getTiffDimensions } from './get-tiff-dimensions.js';
export { trapCompositeCmyk, type CompositeTrapConfig } from './composite-trap.js';