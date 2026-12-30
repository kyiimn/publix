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
  isResolvedOverprint,
  getResolvedOverprintMode,
  isResolvedExplicitKnockout,
  isTransparencyGroupDict,
  type PdfColorTargetSpace,
  type PdfColorEmitOptions,
} from './pdf-units.js';
export {
  PROCESS_COLORANT_ORDER,
  PROCESS_COLORANT_CHANNELS,
  PROCESS_COLORANT_VECTORS,
  isProcessColorantName,
} from './process-colorants.js';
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
  REGISTRATION_CMYK,
  type ResolvedPdfColor,
  type PdfSeparationDefinition,
  type PdfDeviceNColorantDefinition,
  type PdfDeviceNDefinition,
  type PdfColorSpaceRegistryOptions,
  type PdfColorSpaceFactory,
  type PdfColorSpaceRegistry,
  type PdfSpotProfile,
  type PdfMixingHintOptions,
} from './spot-color-space.js';
export {
  drawColumnRules,
  type DrawColumnRulesConfig,
  type ColumnRulePdfSegment,
} from './draw-column-rules.js';
