/**
 * Canonical process colorant order and channel index mapping (SSOT).
 *
 * Shared by `resolve-ink-plan` and `artwork-spot-rewriter` so `/PrintingOrder`,
 * NChannel and DeviceN process channel ordering cannot drift.
 *
 * @module document-pdf/ink-plan/process-colorants
 */

/** Canonical process colourant order used for `/PrintingOrder` and DeviceN process channels. */
export const PROCESS_COLORANT_ORDER: readonly string[] = Object.freeze([
  'Cyan',
  'Magenta',
  'Yellow',
  'Black',
]);

/** Maps a process colourant name to its CMYK channel index (0..3). */
export const PROCESS_COLORANT_CHANNELS: Readonly<Record<string, 0 | 1 | 2 | 3>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 0 | 1 | 2 | 3>, {
    Cyan: 0,
    Magenta: 1,
    Yellow: 2,
    Black: 3,
  }),
);
