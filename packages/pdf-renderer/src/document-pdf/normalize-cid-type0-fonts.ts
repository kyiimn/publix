/**
 * Post-flush normalizer for `pdf-lib@1.17.1` `CIDFontType0` (OTF/CFF) output.
 *
 * `pdf-lib@1.17.1`'s `CustomFontEmbedder` has two PDF/X-4 & PDF/X-1a defects:
 * 1. It unconditionally emits `/CIDToGIDMap /Identity` on `CIDFontType0`
 *    dictionaries, violating ISO 32000-1 Table 117 (`/CIDToGIDMap` is valid
 *    only on `CIDFontType2`).
 * 2. When embedding an OTF font with `subset: false`, it writes the full
 *    `OTTO` SFNT container into `/FontFile3` while still tagging `/Subtype`
 *    as `/CIDFontType0C` instead of a bare CFF table.
 *
 * Call this helper immediately after `await pdfDoc.flush()` and before
 * `await pdfDoc.save(...)`.
 *
 * @module document-pdf/normalize-cid-type0-fonts
 */

import { deflateSync, inflateSync } from 'node:zlib';
import {
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  type PDFDocument,
} from 'pdf-lib';
import { extractCffBytes, parseCffCidToGid } from './pdfx4/cff-parser.js';

const SFNT_OTTO_0 = 0x4f; // 'O'
const SFNT_OTTO_1 = 0x54; // 'T'
const SFNT_OTTO_2 = 0x54; // 'T'
const SFNT_OTTO_3 = 0x4f; // 'O'

/** Summary counts of normalizations applied to a flushed `PDFDocument`. */
export type CidType0NormalizationSummary = {
  /** Number of `CIDFontType0` dictionaries whose `/CIDToGIDMap` was removed. */
  strippedCidToGidMaps: number;
  /** Number of `OTTO`-wrapped `/FontFile3` (`/CIDFontType0C`) streams replaced with raw `CFF ` bytes. */
  extractedCffStreams: number;
};

const isOttoSfnt = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 4
  && bytes[0] === SFNT_OTTO_0
  && bytes[1] === SFNT_OTTO_1
  && bytes[2] === SFNT_OTTO_2
  && bytes[3] === SFNT_OTTO_3;

const decodeSupportedFontStream = (stream: PDFRawStream): Uint8Array | undefined => {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  if (filter === undefined) return stream.contents;
  if (filter === PDFName.of('FlateDecode')) {
    try {
      return inflateSync(stream.contents);
    } catch {
      return undefined;
    }
  }
  return undefined;
};

/**
 * Ensures a non-subset CID-keyed CFF table uses identity CID-to-GID mapping.
 *
 * `pdf-lib` encodes `Identity-H` text and `/W` widths by GID. Once `/CIDToGIDMap`
 * is removed from a `CIDFontType0` dictionary (ISO 32000-1 Table 117), PDF readers
 * look up those 2-byte codes directly as CFF CIDs. A non-identity CID charset on a
 * non-subset font would silently render wrong glyphs.
 *
 * @param cffBytes - Extracted raw `CFF ` table bytes.
 * @throws {Error} When the CFF table is CID-keyed and any glyph has `cid !== gid`.
 */
const assertIdentityCidCharset = (cffBytes: Uint8Array): void => {
  const cidToGid = parseCffCidToGid(cffBytes);
  if (cidToGid === undefined) return;
  for (const [cid, gid] of cidToGid) {
    if (cid !== gid) {
      throw new Error(
        `normalizeEmbeddedCidType0Fonts: non-subset CID-keyed CFF font has non-identity CID-to-GID mapping (CID ${cid} !== GID ${gid}); subsetting is required for Identity-H CIDFontType0`,
      );
    }
  }
};

/**
 * Normalizes all flushed `CIDFontType0` fonts in `pdfDoc` so they conform to
 * ISO 32000-1 Table 117, PDF/X-4, and PDF/X-1a.
 *
 * @param pdfDoc - `PDFDocument` that has already been flushed via `await pdfDoc.flush()`.
 * @returns Counts of removed `/CIDToGIDMap` entries and extracted `CFF ` streams.
 * @throws {Error} When a non-subset CID-keyed OTF uses a non-identity CID-to-GID charset.
 */
export const normalizeEmbeddedCidType0Fonts = (
  pdfDoc: PDFDocument,
): CidType0NormalizationSummary => {
  let strippedCidToGidMaps = 0;
  let extractedCffStreams = 0;
  const processedStreams = new Set<string>();

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (obj.lookup(PDFName.of('Type')) !== PDFName.of('Font')) continue;
    if (obj.lookup(PDFName.of('Subtype')) !== PDFName.of('CIDFontType0')) continue;

    const cidToGidKey = PDFName.of('CIDToGIDMap');
    if (obj.has(cidToGidKey)) {
      obj.delete(cidToGidKey);
      strippedCidToGidMaps += 1;
    }

    const descriptor = obj.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    if (descriptor === undefined) continue;
    const fontFile3Entry = descriptor.get(PDFName.of('FontFile3'));
    if (!(fontFile3Entry instanceof PDFRef)) continue;
    const refTag = fontFile3Entry.toString();
    if (processedStreams.has(refTag)) continue;
    processedStreams.add(refTag);

    const fontFile3 = pdfDoc.context.lookup(fontFile3Entry);
    if (!(fontFile3 instanceof PDFRawStream)) continue;
    if (fontFile3.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('CIDFontType0C')) continue;

    const decoded = decodeSupportedFontStream(fontFile3);
    if (decoded === undefined || !isOttoSfnt(decoded)) continue;

    const cffBytes = extractCffBytes(decoded);
    if (cffBytes === undefined) continue;
    assertIdentityCidCharset(cffBytes);

    const compressed = deflateSync(cffBytes);
    const nextDict = fontFile3.dict.clone(pdfDoc.context);
    nextDict.set(PDFName.of('Subtype'), PDFName.of('CIDFontType0C'));
    nextDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    nextDict.set(PDFName.of('Length'), PDFNumber.of(compressed.byteLength));
    pdfDoc.context.assign(fontFile3Entry, PDFRawStream.of(nextDict, compressed));
    extractedCffStreams += 1;
  }

  return { strippedCidToGidMaps, extractedCffStreams };
};
