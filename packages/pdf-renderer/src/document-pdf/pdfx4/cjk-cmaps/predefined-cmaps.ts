/**
 * Lazy loader and memory cache for bundled predefined CJK CMaps.
 *
 * @module pdfx4/cjk-cmaps
 */

import { gunzipSync } from 'node:zlib';
import {
  parseCmapText,
  type ParsedCmap,
} from '../cmap-parser.js';
import { PREDEFINED_CMAP_GZIP_BASE64 } from './cmap-table.js';

const IDENTITY_CMAP_NAME_H = 'Identity-H';
const IDENTITY_CMAP_NAME_V = 'Identity-V';
const IDENTITY_MAX_CODE = 0xffff;
const IDENTITY_CODE_LENGTH = 2;

const cmapCache = new Map<string, ParsedCmap | undefined>();
const loadingNames = new Set<string>();

/**
 * Builds a synthetic Identity-H or Identity-V CMap (2-byte big-endian, CID === code).
 *
 * @param vertical - True for Identity-V (`WMode 1`), false for Identity-H.
 * @returns Synthetic parsed CMap.
 * @throws This function does not throw.
 */
const createIdentityCmap = (vertical: boolean): ParsedCmap => ({
  name: vertical ? IDENTITY_CMAP_NAME_V : IDENTITY_CMAP_NAME_H,
  wMode: vertical ? 1 : 0,
  cidSystemInfo: { registry: 'Adobe', ordering: 'Identity', supplement: 0 },
  codespaces: [{
    length: IDENTITY_CODE_LENGTH,
    low: Uint8Array.from([0x00, 0x00]),
    high: Uint8Array.from([0xff, 0xff]),
  }],
  cidCharsByLength: new Map(),
  cidRangesByLength: new Map([
    [IDENTITY_CODE_LENGTH, [{ length: IDENTITY_CODE_LENGTH, low: 0, high: IDENTITY_MAX_CODE, cidStart: 0 }]],
  ]),
  notdefCharsByLength: new Map(),
  notdefRangesByLength: new Map(),
});

/**
 * Returns whether a CMap name is provided by the bundled table (including Identity-H/V).
 *
 * @param name - Predefined CMap name.
 * @returns True when the CMap can be loaded by {@link loadPredefinedCmap}.
 * @throws This function does not throw.
 */
export const isBundledPredefinedCmap = (name: string): boolean =>
  name === IDENTITY_CMAP_NAME_H
  || name === IDENTITY_CMAP_NAME_V
  || Object.prototype.hasOwnProperty.call(PREDEFINED_CMAP_GZIP_BASE64, name);

/**
 * Lazily loads and caches a bundled predefined CMap, resolving `usecmap` bases.
 *
 * @param name - Predefined CMap name (e.g. `KSCms-UHC-H`, `UniKS-UTF16-V`).
 * @returns Parsed CMap, or `undefined` when unavailable or parse failed.
 * @throws This function does not throw.
 */
export const loadPredefinedCmap = (name: string): ParsedCmap | undefined => {
  if (name === IDENTITY_CMAP_NAME_H) return createIdentityCmap(false);
  if (name === IDENTITY_CMAP_NAME_V) return createIdentityCmap(true);
  if (cmapCache.has(name)) return cmapCache.get(name);
  const encoded = PREDEFINED_CMAP_GZIP_BASE64[name];
  if (encoded === undefined) return undefined;
  if (loadingNames.has(name)) return undefined;
  loadingNames.add(name);
  try {
    const source = gunzipSync(Buffer.from(encoded, 'base64')).toString('latin1');
    const parsed = parseCmapText(source, { resolveBaseCmap: loadPredefinedCmap });
    const cmap = parsed.ok ? parsed.cmap : undefined;
    cmapCache.set(name, cmap);
    return cmap;
  } catch {
    cmapCache.set(name, undefined);
    return undefined;
  } finally {
    loadingNames.delete(name);
  }
};
