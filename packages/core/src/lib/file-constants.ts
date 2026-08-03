/**
 * Shared file-related constants for the @paper-gen/core package.
 *
 * Centralises the allowed image file extensions so that every upload surface
 * (frontend file inputs, API validation, storage provider) stays in sync.
 *
 * @example
 * ```typescript
 * import { ALLOWED_IMAGE_EXTENSIONS, ACCEPTED_IMAGE_EXTENSIONS } from '@paper-gen/core';
 *
 * // <input type="file" accept={ACCEPTED_IMAGE_EXTENSIONS} />
 * if (!ALLOWED_IMAGE_EXTENSIONS.includes(ext)) {
 *   throw new Error('Invalid image extension');
 * }
 * ```
 */

/**
 * Allowed image file extensions with a leading dot, lowercase.
 *
 * Used by both image and ad uploads across the entire monorepo —
 * the frontend `<input accept>` attribute, API-side validation, and the
 * storage provider (`FILE_TYPES.image` / `FILE_TYPES.ad`).
 *
 * Keep this list as the single source of truth; do not duplicate it.
 */
export const ALLOWED_IMAGE_EXTENSIONS: readonly string[] = [
  '.jpg',
  '.jpeg',
  '.svg',
  '.eps',
  '.pdf',
  '.ai',
  '.tif',
  '.tiff',
];

/**
 * Comma-joined accept string for `<input type="file" accept="...">`.
 *
 * Derived from {@link ALLOWED_IMAGE_EXTENSIONS} so the two never drift.
 *
 * @example
 * ```tsx
 * <input type="file" accept={ACCEPTED_IMAGE_EXTENSIONS} onChange={...} />
 * ```
 */
export const ACCEPTED_IMAGE_EXTENSIONS: string = ALLOWED_IMAGE_EXTENSIONS.join(',');