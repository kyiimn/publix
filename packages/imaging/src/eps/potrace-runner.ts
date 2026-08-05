/**
 * Potrace backend abstraction — chooses between native CLI and WASM.
 *
 * The backend is selected at runtime via the `POTRACE_BACKEND` environment
 * variable:
 * - `wasm` (default) — uses the `potrace-wasm` package (no external binary)
 * - `cli`              — shells out to the system-installed `potrace` binary
 *
 * Both backends produce CLI-compatible SVG output (`potrace input.pbm -s -o
 * output.svg`).
 *
 * @module eps/potrace-runner
 */

import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { createLogger } from '@paper-gen/core';
import { promisify } from 'node:util';
import { tracePbm as tracePbmWasm } from 'potrace-wasm';

const execAsync = promisify(exec);

const logger = createLogger('potrace-runner');

/** Environment variable name controlling the potrace backend. */
export const POTRACE_BACKEND_ENV = 'POTRACE_BACKEND';

/** Valid backend identifiers. */
export type PotraceBackend = 'cli' | 'wasm';

/**
 * Resolve the active potrace backend from the environment.
 *
 * Reads `process.env.POTRACE_BACKEND` and falls back to `'wasm'` when unset or
 * empty. Unknown values are treated as `'wasm'` with a warning.
 *
 * @returns The active backend (`'cli'` or `'wasm'`).
 */
export const resolvePotraceBackend = (): PotraceBackend => {
  const raw = process.env[POTRACE_BACKEND_ENV];
  if (raw === undefined || raw === '') {
    return 'wasm';
  }
  if (raw === 'cli' || raw === 'wasm') {
    return raw;
  }
  logger.warn('Unknown POTRACE_BACKEND value, falling back to wasm', { value: raw });
  return 'wasm';
};

/**
 * Trace a PBM file to an SVG file using the configured potrace backend.
 *
 * Both backends produce the same CLI-compatible SVG output. The caller owns
 * `destSvgPath` and must delete it after use.
 *
 * @param pbmPath - Absolute path to the input PBM file (P1/P4 format).
 * @param destSvgPath - Absolute path where the SVG output will be written.
 * @throws When the underlying backend (exec or WASM) fails.
 *
 * @example
 * ```typescript
 * await tracePbmToSvg('/tmp/mask.pbm', '/tmp/mask.svg');
 * // → /tmp/mask.svg now contains the traced SVG
 * ```
 */
export const tracePbmToSvg = async (
  pbmPath: string,
  destSvgPath: string,
): Promise<void> => {
  const backend = resolvePotraceBackend();

  if (backend === 'cli') {
    const command = `potrace "${pbmPath}" -s -o "${destSvgPath}"`;
    logger.debug('Running potrace CLI', { command });
    await execAsync(command);
    return;
  }

  // WASM backend — read the PBM file, trace in-process, write SVG out.
  logger.debug('Running potrace WASM', { pbmPath, destSvgPath });
  const pbmBuffer = await fs.readFile(pbmPath);
  const svg = await tracePbmWasm(pbmBuffer);
  await fs.writeFile(destSvgPath, svg, 'utf-8');
};