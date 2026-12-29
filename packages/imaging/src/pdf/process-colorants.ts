/**
 * Canonical process colorant table shared by PDF colour-space builders,
 * raster emitters, and artwork rewriters.
 *
 * `@publix/core`'s `PDF_PROCESS_COLORANT_NAMES` is the authoritative set of
 * reserved process colorant names; this module adds the canonical channel
 * order, channel-index map, and CMYK tint vectors without duplicating the set.
 *
 * @module pdf/process-colorants
 */

import { PDF_PROCESS_COLORANT_NAMES } from '@publix/core';

/** Canonical process colourant order used for `/PrintingOrder` and DeviceN channels. */
export const PROCESS_COLORANT_ORDER: readonly string[] = Object.freeze([
  'Cyan',
  'Magenta',
  'Yellow',
  'Black',
]);

/** Maps a process colourant name to its CMYK channel index (0..3, null-prototype). */
export const PROCESS_COLORANT_CHANNELS: Readonly<Record<string, 0 | 1 | 2 | 3>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 0 | 1 | 2 | 3>, {
    Cyan: 0,
    Magenta: 1,
    Yellow: 2,
    Black: 3,
  }),
);

/** Unit CMYK weight vectors for process colourants (null-prototype). */
export const PROCESS_COLORANT_VECTORS: Readonly<
  Record<string, readonly [number, number, number, number]>
> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, readonly [number, number, number, number]>, {
    Cyan: [1, 0, 0, 0],
    Magenta: [0, 1, 0, 0],
    Yellow: [0, 0, 1, 0],
    Black: [0, 0, 0, 1],
  }),
);

/**
 * True when `name` is one of the reserved `@publix/core` process colourants.
 *
 * @param name - Candidate colourant name.
 * @returns True for Cyan/Magenta/Yellow/Black.
 * @throws This function does not throw.
 */
export const isProcessColorantName = (name: string): boolean =>
  PDF_PROCESS_COLORANT_NAMES.has(name);
