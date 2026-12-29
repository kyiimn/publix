/**
 * Shared utilities for the @publix/imaging package.
 *
 * CLI path guards and execution limits are re-exported from the package entry
 * point for backward compatibility; SVG parsing remains internal.
 */

export * from './magick-cli.js';
export * from './gs-runtime.js';