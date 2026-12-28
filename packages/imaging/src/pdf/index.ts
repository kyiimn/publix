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
  toPdfTargetColor,
  emitFillColorOps,
  emitStrokeColorOps,
  type PdfColorTargetSpace,
  type PdfColorEmitOptions,
} from './pdf-units.js';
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
export {
  buildRoundedRectPdfPathOps,
  BEZIER_ARC_KAPPA,
  swapTopBottomRadii,
  cornerRadiiMmToPt,
  type PdfCornerRadiiPt,
  type CornerRadiiMm,
} from './rounded-rect-path.js';
export { buildEllipsePdfPathOps } from './ellipse-path.js';
export {
  drawTableBorderEdges,
  type DrawTableBorderEdgesConfig,
  type TableBorderEdge,
} from './draw-table-border.js';
export {
  drawDiagonals,
  type DrawDiagonalsConfig,
  type TableDiagonal,
} from './draw-diagonal.js';
export {
  drawTextDecorations,
  type DrawTextDecorationsConfig,
  type TextDecoration,
} from './draw-text-decoration.js';
export {
  drawLine,
  type DrawLineConfig,
  type PdfLineStrokeStyle,
  type PdfLineCap,
  type PdfLineArrowhead,
} from './draw-line.js';
export { buildOpacityGraphicsStateOperator } from './opacity-gs.js';
export {
  buildOverprintGraphicsStateOperator,
  type OverprintGraphicsStateOptions,
} from './overprint-gs.js';
export {
  encodePdfSpotName,
  buildDeviceNTintTransformPs,
  createPdfColorSpaceFactory,
  createPdfColorSpaceRegistry,
  type ResolvedPdfColor,
  type PdfSeparationDefinition,
  type PdfDeviceNColorantDefinition,
  type PdfDeviceNDefinition,
  type PdfColorSpaceRegistryOptions,
  type PdfColorSpaceFactory,
  type PdfColorSpaceRegistry,
} from './spot-color-space.js';
export {
  drawColumnRules,
  type DrawColumnRulesConfig,
  type ColumnRulePdfSegment,
} from './draw-column-rules.js';
