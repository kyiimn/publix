/**
 * Canonical process colorant order and channel index mapping (SSOT).
 *
 * Reuses the `@publix/imaging` process-colorant table so `/PrintingOrder`,
 * NChannel and DeviceN process channel ordering cannot drift between the
 * PDF renderer and the imaging emitters.
 *
 * @module document-pdf/ink-plan/process-colorants
 */

import {
  PROCESS_COLORANT_CHANNELS as IMAGING_PROCESS_COLORANT_CHANNELS,
  PROCESS_COLORANT_ORDER as IMAGING_PROCESS_COLORANT_ORDER,
} from '@publix/imaging';

/** Canonical process colourant order used for `/PrintingOrder` and DeviceN process channels. */
export const PROCESS_COLORANT_ORDER: readonly string[] = IMAGING_PROCESS_COLORANT_ORDER;

/** Maps a process colourant name to its CMYK channel index (0..3). */
export const PROCESS_COLORANT_CHANNELS: Readonly<Record<string, 0 | 1 | 2 | 3>> =
  IMAGING_PROCESS_COLORANT_CHANNELS;
