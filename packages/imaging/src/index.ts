/**
 * @paper-gen/imaging — Image processing utilities for print workflows.
 *
 * Provides color conversion (CMYK ↔ RGB), EPS path extraction,
 * PDF color manipulation, and image composition for prepress pipelines.
 *
 * @example
 * ```typescript
 * import { renderMaskedPng } from '@paper-gen/imaging';
 *
 * const result = await renderMaskedPng('/data/product-photo.eps', '/out/photo.png');
 * ```
 */

export * from './color/index.js';
export * from './eps/index.js';
export * from './image/index.js';
export * from './pdf/index.js';
export * from './tiff/index.js';