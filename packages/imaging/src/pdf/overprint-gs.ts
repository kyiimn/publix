/**
 * Unified PDF `/ExtGState` builder for opacity and overprint (WU-SC03-02).
 *
 * A single per-page `WeakMap` cache keyed by the normalized `ca`, `CA`, `op`,
 * `OP`, `OPM` tuple ensures repeated identical states reuse the same `/GS-*`
 * resource name and dictionary, avoiding duplicate ExtGState objects. The
 * legacy opacity path (`opacity-gs.ts`) delegates here, so both share one cache.
 *
 * @module pdf/overprint-gs
 */

import type { PDFName, PDFOperator, PDFPage } from 'pdf-lib';
import { setGraphicsState } from 'pdf-lib';

/** Tolerance below 1.0 used to treat nearly opaque alpha values as fully opaque. */
const ALPHA_EPSILON = 1e-9;

/**
 * Options describing the graphics-state parameters to emit.
 *
 * `fillOpacity`/`strokeOpacity` default to fully opaque (`1`); `overprintMode`
 * `0 | 1` maps to `/OPM`.
 *
 * **Stroke-only warning (ISO 32000-1 Table 58):** when `strokeOverprint` is set
 * and `fillOverprint` is omitted, emitting only `/OP` also changes the default
 * non-stroking `/op` (the PDF default for omitted `/op` is the value of `/OP`).
 * Callers that need to preserve the current fill overprint must provide both
 * `fillOverprint` and `strokeOverprint` explicitly.
 */
export type OverprintGraphicsStateOptions = {
  fillOpacity?: number | undefined;
  strokeOpacity?: number | undefined;
  fillOverprint?: boolean | undefined;
  strokeOverprint?: boolean | undefined;
  overprintMode?: 0 | 1 | undefined;
  /** Explicitly emits `/op false` / `/OP false` knockout flags when overprint is false. */
  explicitKnockout?: boolean | undefined;
};

/** Normalized set of `/ExtGState` entries that form the cache key. */
type NormalizedExtGState = {
  ca?: number;
  CA?: number;
  op?: boolean;
  OP?: boolean;
  OPM?: 0 | 1;
};

/** Per-page cache: page → normalized-key → resource name. */
const extGStateCache = new WeakMap<PDFPage, Map<string, PDFName>>();

/**
 * Clamps an opacity to `[0, 1]`, treating non-finite or undefined as opaque.
 *
 * @param value - Raw opacity value.
 * @returns Clamped opacity in `[0, 1]`.
 * @throws This function does not throw.
 */
const normalizeOpacity = (value: number | undefined): number => {
  const finite = value !== undefined && Number.isFinite(value) ? value : 1;
  return Math.max(0, Math.min(1, finite));
};

/**
 * Builds a canonical cache key from the normalized graphics-state entries.
 *
 * @param state - Normalized `/ExtGState` entries.
 * @returns Deterministic string key.
 * @throws This function does not throw.
 */
const buildCacheKey = (state: NormalizedExtGState): string => {
  const parts: string[] = [];
  if (state.ca !== undefined) parts.push(`ca=${state.ca}`);
  if (state.CA !== undefined) parts.push(`CA=${state.CA}`);
  if (state.op !== undefined) parts.push(`op=${state.op}`);
  if (state.OP !== undefined) parts.push(`OP=${state.OP}`);
  if (state.OPM !== undefined) parts.push(`OPM=${state.OPM}`);
  return parts.join('|');
};

/**
 * Builds a `gs` operator activating a `/ExtGState` that combines fill/stroke
 * opacity (`ca`/`CA`) with overprint flags (`op`/`OP`/`OPM`), reusing an
 * existing resource when the same normalized state was already emitted on the
 * page. Returns `null` when no state needs emitting.
 *
 * @param page - Target PDF page.
 * @param options - Graphics-state parameters.
 * @returns `gs` operator or `null`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 }); // → '/GS0 gs'
 * Note (ISO 32000-1 Table 58): Setting `/OP` without specifying `/op` causes
 * `/op` to implicitly inherit the `/OP` value. Callers that need independent
 * fill/stroke overprint control must explicitly pass `fillOverprint` (e.g. `false`).
 *
 * buildOverprintGraphicsStateOperator(page, {}); // → null
 * ```
 */
export const buildOverprintGraphicsStateOperator = (
  page: PDFPage,
  options: OverprintGraphicsStateOptions = {},
): PDFOperator | null => {
  const ca = normalizeOpacity(options.fillOpacity);
  const CA = normalizeOpacity(options.strokeOpacity ?? options.fillOpacity);

  const state: NormalizedExtGState = {};
  if (ca < 1 - ALPHA_EPSILON) state.ca = ca;
  if (CA < 1 - ALPHA_EPSILON) state.CA = CA;
  if (options.fillOverprint === true) {
    state.op = true;
  } else if (options.explicitKnockout === true && options.fillOverprint === false) {
    state.op = false;
  }
  if (options.strokeOverprint === true) {
    state.OP = true;
  } else if (options.explicitKnockout === true && options.strokeOverprint === false) {
    state.OP = false;
  }
  // Explicit knockout with overprintMode 0 resets a previously inherited
  // /OPM 1 state even though both /op and /OP are false. Otherwise `/OPM`
  // remains unchanged in the PDF graphics state (ISO 32000-1 Table 58).
  if ((state.op === true || state.OP === true
      || (options.explicitKnockout === true && options.overprintMode === 0))
    && (options.overprintMode === 0 || options.overprintMode === 1)) {
    state.OPM = options.overprintMode;
  }

  if (Object.keys(state).length === 0) return null;

  const cacheKey = buildCacheKey(state);
  let pageCache = extGStateCache.get(page);
  if (pageCache === undefined) {
    pageCache = new Map();
    extGStateCache.set(page, pageCache);
  }
  const existing = pageCache.get(cacheKey);
  if (existing !== undefined) return setGraphicsState(existing);

  const dict = page.doc.context.obj({
    Type: 'ExtGState',
    ...(state.ca !== undefined && { ca: state.ca }),
    ...(state.CA !== undefined && { CA: state.CA }),
    ...(state.op !== undefined && { op: state.op }),
    ...(state.OP !== undefined && { OP: state.OP }),
    ...(state.OPM !== undefined && { OPM: state.OPM }),
  });
  const key = page.node.newExtGState('GS', dict);
  pageCache.set(cacheKey, key);
  return setGraphicsState(key);
};
