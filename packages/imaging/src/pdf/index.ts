/**
 * PDF manipulation utilities for print imaging.
 *
 * Provides SVG-to-PDF operator conversion, PDF border drawing,
 * and page-level operations on PDF documents.
 *
 * @module pdf
 */

export { transformSvgPathToPdfOps } from './svg-to-pdf-ops.js';
export {
  drawBorder,
  type DrawBorderConfig,
  type BorderWidth,
  type BorderStyle,
  type CMYKColor,
} from './draw-border.js';
export {
  drawBackground,
  type DrawBackgroundConfig,
} from './draw-background.js';