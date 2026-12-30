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

import { PDFDict, type PDFDocument, PDFName, type PDFOperator, type PDFPage, PDFRef, setGraphicsState } from 'pdf-lib';

/** Tolerance below 1.0 used to treat nearly opaque alpha values as fully opaque. */
const ALPHA_EPSILON = 1e-9;

const clonePdfDictShallow = (doc: PDFDocument, source: PDFDict): PDFDict => {
  const cloned = PDFDict.withContext(doc.context);
  for (const [key, value] of source.entries()) {
    cloned.set(key, value);
  }
  return cloned;
};

const getOrCreateLocalExtGStateDict = (page: PDFPage): PDFDict => {
  const extGStateName = PDFName.of('ExtGState');
  let resources: PDFDict;
  const own = page.node.get(PDFName.Resources);
  if (own !== undefined) {
    const resolved = page.doc.context.lookup(own, PDFDict);
    if (own instanceof PDFRef) {
      resources = clonePdfDictShallow(page.doc, resolved);
      const sharedGs = resolved.lookupMaybe(extGStateName, PDFDict);
      if (sharedGs !== undefined) {
        resources.set(extGStateName, clonePdfDictShallow(page.doc, sharedGs));
      }
      page.node.set(PDFName.Resources, resources);
    } else {
      resources = resolved;
    }
  } else {
    const inherited = page.node.Resources();
    resources = PDFDict.withContext(page.doc.context);
    if (inherited !== undefined) {
      for (const [k, v] of inherited.entries()) resources.set(k, v);
      const inheritedGs = inherited.lookupMaybe(extGStateName, PDFDict);
      if (inheritedGs !== undefined) {
        resources.set(extGStateName, clonePdfDictShallow(page.doc, inheritedGs));
      }
    }
    page.node.set(PDFName.Resources, resources);
  }

  const rawGs = resources.get(extGStateName);
  if (rawGs instanceof PDFDict) {
    return rawGs;
  }
  if (rawGs !== undefined) {
    const resolvedGs = page.doc.context.lookupMaybe(rawGs, PDFDict);
    if (resolvedGs !== undefined) {
      const clonedGs = clonePdfDictShallow(page.doc, resolvedGs);
      resources.set(extGStateName, clonedGs);
      return clonedGs;
    }
  }
  const freshGs = PDFDict.withContext(page.doc.context);
  resources.set(extGStateName, freshGs);
  return freshGs;
};

/**
 * Options describing the graphics-state parameters to emit.
 *
 * `fillOpacity`/`strokeOpacity` default to fully opaque (`1`); `overprintMode`
 * `0 | 1` maps to `/OPM`.
 *
 * **Stroke-only warning (ISO 32000-1 Table 58):** when `strokeOverprint` is set
 * and `fillOverprint` is omitted, emitting only `/OP` also changes the default
 * non-stroking `/op` (the PDF default for omitted `/op` is the value of `/OP`).
 * Passing `fillOverprint: false` alongside `strokeOverprint: true` automatically
 * emits `/op false` even without `explicitKnockout`.
 */
export type OverprintGraphicsStateOptions = {
  fillOpacity?: number | undefined;
  strokeOpacity?: number | undefined;
  fillOverprint?: boolean | undefined;
  strokeOverprint?: boolean | undefined;
  overprintMode?: 0 | 1 | undefined;
  /** Explicitly emits `/op false` / `/OP false` knockout flags when overprint is false. */
  explicitKnockout?: boolean | undefined;
  /** Target PDF/X profile; when `'pdfx1a'`, opacity < 1 throws `RangeError` (ISO 15930-1). */
  profile?: 'pdfx1a' | 'pdfx4' | undefined;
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
 * @throws {RangeError} When `profile` is `'pdfx1a'` and `fillOpacity`/`strokeOpacity` is `< 1` or non-finite.
 *
 * @example
 * ```ts
 * buildOverprintGraphicsStateOperator(page, { fillOverprint: true, overprintMode: 1 }); // → '/GS0 gs'
 * Note (ISO 32000-1 Table 58): Setting `/OP` without specifying `/op` causes
 * `/op` to implicitly inherit the `/OP` value. When `fillOverprint` and
 * `strokeOverprint` are passed with opposite booleans, both `/op` and `/OP`
 * are explicitly emitted so fill and stroke states stay independent.
 *
 * buildOverprintGraphicsStateOperator(page, {}); // → null
 * ```
 */
export const buildOverprintGraphicsStateOperator = (
  page: PDFPage,
  options: OverprintGraphicsStateOptions = {},
): PDFOperator | null => {
  if (options.profile === 'pdfx1a') {
    if (options.fillOpacity !== undefined && !Number.isFinite(options.fillOpacity)) {
      throw new RangeError(
        `PDF/X-1a requires finite fillOpacity, got ${String(options.fillOpacity)}`,
      );
    }
    if (options.strokeOpacity !== undefined && !Number.isFinite(options.strokeOpacity)) {
      throw new RangeError(
        `PDF/X-1a requires finite strokeOpacity, got ${String(options.strokeOpacity)}`,
      );
    }
  }

  const ca = normalizeOpacity(options.fillOpacity);
  const CA = normalizeOpacity(options.strokeOpacity ?? options.fillOpacity);

  if (options.profile === 'pdfx1a' && (ca < 1 - ALPHA_EPSILON || CA < 1 - ALPHA_EPSILON)) {
    throw new RangeError(
      'PDF/X-1a forbids transparency (ExtGState /ca or /CA < 1) per ISO 15930-1',
    );
  }

  const state: NormalizedExtGState = {};
  if (ca < 1 - ALPHA_EPSILON) state.ca = ca;
  if (CA < 1 - ALPHA_EPSILON) state.CA = CA;
  if (options.fillOverprint === true) {
    state.op = true;
  } else if (
    options.fillOverprint === false &&
    (options.explicitKnockout === true || options.strokeOverprint === true)
  ) {
    // ISO 32000-1 Table 58: omitting /op when /OP is true implicitly enables fill overprint.
    state.op = false;
  }
  if (options.strokeOverprint === true) {
    state.OP = true;
  } else if (
    options.strokeOverprint === false &&
    (options.explicitKnockout === true || options.fillOverprint === true)
  ) {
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
  const extGStateDict = getOrCreateLocalExtGStateDict(page);
  const key = extGStateDict.uniqueKey('GS');
  extGStateDict.set(key, dict);
  pageCache.set(cacheKey, key);
  return setGraphicsState(key);
};
