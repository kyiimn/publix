/**
 * @publix/imaging — Image processing utilities for print workflows.
 *
 * Provides ICC profile inspection helpers, EPS path extraction,
 * PDF color manipulation, and image composition for prepress pipelines.
 *
 * @example
 * ```typescript
 * import { renderMaskedPng } from '@publix/imaging';
 *
 * const result = await renderMaskedPng('/data/product-photo.eps', '/out/photo.png');
 * ```
 */

export * from './color/index.js';
export * from './lib/index.js';
export * from './acb/index.js';
export * from './icc/index.js';
export * from './eps/index.js';
export * from './image/index.js';
export * from './pdf/index.js';
export * from './tiff/index.js';
