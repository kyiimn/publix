/**
 * EPS (Encapsulated PostScript) utilities for print imaging.
 *
 * Provides path extraction, bounding box parsing,
 * SVG path reading, and EPS-to-vector conversion operations.
 *
 * @module eps
 */

export { extractClipPathAsSvg, extractMaskChannelAsSvg } from './extract-clip-mask.js';
export { extractSvgPathData } from './svg-path-data.js';