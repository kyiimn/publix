/**
 * EPS (Encapsulated PostScript) utilities for print imaging.
 *
 * Provides path extraction, bounding box parsing,
 * SVG path reading, and EPS-to-vector conversion operations.
 *
 * @module eps
 */

export {
  extractClipPathAsSvg,
  extractMaskChannelAsSvg,
  type ClipPathStrategy,
} from './extract-clip-mask.js';
export { extractSvgPathData, extractSvgPathDataEx, type SvgPathDataEx } from './svg-path-data.js';
export { tracePbmToSvg, resolvePotraceBackend } from './potrace-runner.js';
export type { PotraceBackend } from './potrace-runner.js';