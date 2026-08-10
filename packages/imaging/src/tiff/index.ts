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
export { trapPlates, cleanupTrappedPlates, type TrapConfig } from './trap-plates.js';