/**
 * PDF/X-4 final-document stamping (ISO 15930-7 §6.4.2.1, §6.9–6.11, §6.18).
 *
 * Rewrites a classic single-section xref PDF by streaming-copying all existing
 * objects, replacing the catalog object, appending four new objects (Info,
 * OutputIntent, embedded ICC profile, XMP metadata) and emitting a classic
 * xref table + trailer with `/ID`.
 *
 * @module pdfx4/stamp-pdfx4
 */

import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '@publix/core';
import { inspectIccProfile } from '@publix/imaging';
import {
  assertFileUnchanged,
  copyFileRange,
  createOffsetWriter,
  ensureTrailingPdfWhitespace,
  formatClassicXrefTable,
  isSameFile,
  readClassicXrefStreaming,
  readObjectPrefix,
  toFileStatSnapshot,
  writeAtomically,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import { parseTokensToObject, getDictEntry } from '../pdf-object-tree.js';
import { assertValidUtcDateYear, encodePdfTextString } from './pdf-strings.js';
import {
  CMYK_CHANNEL_COUNT,
  GTS_PDFX_VERSION,
  ICC_REGISTRY_URL,
  type Pdfx4OutputIntent,
} from './types.js';

const logger = createLogger('StampPdfx4');

const PDF_HEADER = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
const ID_HEX_LENGTH = 32;
/** Number of appended indirect objects: Info, OutputIntent, ICC profile, XMP metadata. */
const STAMPED_OBJECT_COUNT = 4;

/** Options accepted by {@link stampPdfx4}. */
export type StampPdfx4Options = {
  inputPath: string;
  /** Must differ from `inputPath`. */
  outputPath: string;
  xmpMetadata: Uint8Array;
  outputIntent: Pdfx4OutputIntent;
  producer: string;
  stampedAt: Date;
};

/**
 * Checks whether an `OutputConditionIdentifier` is valid for a registered
 * ICC characterization condition (`http://www.color.org`).
 *
 * This is a heuristic check (no full ICC Registry characterization table is
 * bundled): it rejects identifiers containing whitespace, `.icc`/`.icm` file
 * extensions, or measurement-file suffixes such as `FOGRA39L`.
 *
 * @param identifier - OutputConditionIdentifier string.
 * @returns True when the identifier passes the heuristic registry-name check.
 * @throws This function does not throw.
 */
export const validateRegistryOutputConditionIdentifier = (identifier: string): boolean =>
  identifier.trim().length > 0
  && !(/\s/.test(identifier) || /\.(icc|icm)$/i.test(identifier) || /^FOGRA\d+L$/i.test(identifier));

/**
 * Formats a timestamp as a PDF date string (`D:YYYYMMDDHHmmSSZ`, UTC).
 *
 * @param date - Timestamp (UTC year must be in 0..9999).
 * @returns PDF date string.
 * @throws {Error} When the date is invalid or its UTC year is outside 0..9999.
 */
export const formatPdfDateUtc = (date: Date): string => {
  assertValidUtcDateYear(date, 'PDF date');
  const iso = date.toISOString();
  const digits = iso.slice(0, 19).replace(/[-:T]/g, '');
  return `D:${digits}Z`;
};

/**
 * Validates the OutputIntent contract from §3.3.
 *
 * @param outputIntent - OutputIntent to validate.
 * @returns Parsed ICC profile inspection info.
 * @throws {Error} When identifiers, registry/info rules, or ICC class/colour space are invalid.
 */
export const assertValidPdfx4OutputIntent = (
  outputIntent: Pdfx4OutputIntent,
): ReturnType<typeof inspectIccProfile> => {
  if (outputIntent.outputConditionIdentifier.trim().length === 0) {
    throw new Error('OutputIntent outputConditionIdentifier must not be empty');
  }
  if (outputIntent.registryName !== undefined) {
    if (outputIntent.registryName !== ICC_REGISTRY_URL) {
      throw new Error(`OutputIntent registryName must be ${ICC_REGISTRY_URL}: "${outputIntent.registryName}"`);
    }
    const identifier = outputIntent.outputConditionIdentifier;
    if (!validateRegistryOutputConditionIdentifier(identifier)) {
      throw new Error(
        `OutputIntent outputConditionIdentifier must be an ICC registry reference name: "${identifier}"`,
      );
    }
  } else if (outputIntent.info === undefined || outputIntent.info.trim().length === 0) {
    throw new Error('OutputIntent info is required when registryName is absent');
  }
  const info = inspectIccProfile(outputIntent.iccProfile);
  if (!info.isPdfx4CmykOutputProfile) {
    throw new Error(
      `OutputIntent ICC profile must be a prtr/CMYK output profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
    );
  }
  return info;
};

type CatalogInfo = {
  pagesNum: number;
  outlinesNum: number | undefined;
  catalogOffset: number;
  catalogEnd: number;
};

/**
 * Reads and validates the catalog object and its extent.
 *
 * @param handle - Open input file handle.
 * @param xref - Parsed classic xref info.
 * @returns Catalog Pages/Outlines object numbers and extent bounds.
 * @throws {Error} When the catalog is missing, malformed, or references are not gen 0.
 */
const readCatalogInfo = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
): Promise<CatalogInfo> => {
  if (!xref.offsets.has(xref.rootNum)) {
    throw new Error(`stampPdfx4: catalog object ${xref.rootNum} is not present in the xref table`);
  }
  const prefix = await readObjectPrefix(handle, xref, xref.rootNum);
  if (prefix.streamStart !== undefined) {
    throw new Error('stampPdfx4: catalog object must not be a stream');
  }
  const body = prefix.buf.subarray(prefix.bodyStart);
  const parsed = parseTokensToObject(prefix.tokens, body, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error('stampPdfx4: catalog object is not a dictionary');
  }
  const catalog = parsed.value;
  const type = getDictEntry(catalog, 'Type');
  if (type === undefined || type.kind !== 'name' || type.value !== 'Catalog') {
    throw new Error('stampPdfx4: trailer /Root does not reference a /Catalog object');
  }
  const pages = getDictEntry(catalog, 'Pages');
  if (pages === undefined || pages.kind !== 'ref' || pages.gen !== 0) {
    throw new Error('stampPdfx4: catalog has no gen-0 /Pages reference');
  }
  if (!xref.offsets.has(pages.target)) {
    throw new Error(`stampPdfx4: catalog /Pages target ${pages.target} is not present in the xref table`);
  }
  let outlinesNum: number | undefined;
  const outlines = getDictEntry(catalog, 'Outlines');
  if (outlines !== undefined) {
    if (outlines.kind !== 'ref' || outlines.gen !== 0) {
      throw new Error('stampPdfx4: catalog /Outlines must be a gen-0 reference');
    }
    if (!xref.offsets.has(outlines.target)) {
      throw new Error(`stampPdfx4: catalog /Outlines target ${outlines.target} is not present in the xref table`);
    }
    outlinesNum = outlines.target;
  }
  for (const key of catalog.entries.keys()) {
    if (key === 'Type' || key === 'Pages' || key === 'Outlines') continue;
    logger.warn('Discarding unsupported catalog key during PDF/X-4 stamp', { key });
  }
  return {
    pagesNum: pages.target,
    outlinesNum,
    catalogOffset: prefix.offset,
    catalogEnd: prefix.extentEnd,
  };
};

/**
 * Builds the bytes of a PDF stream object with exact `/Length`.
 *
 * @param objectNumber - Object number.
 * @param dictLines - Extra dictionary lines (without `<<`/`>>`).
 * @param data - Stream payload bytes.
 * @returns Complete object bytes including trailing newline.
 * @throws This function does not throw.
 */
const buildStreamObject = (objectNumber: number, dictLines: string[], data: Uint8Array): Buffer => {
  const dict = dictLines.join('\n');
  const prefix = Buffer.from(
    `${objectNumber} 0 obj\n<<\n${dict}\n/Length ${data.byteLength}\n>>\nstream\n`,
    'latin1',
  );
  const suffix = Buffer.from('\nendstream\nendobj\n', 'latin1');
  const view = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.concat([prefix, view, suffix]);
};

/**
 * Checks whether any kept non-catalog, non-info object still holds a gen-0
 * indirect reference to the input trailer's `/Info` object.
 *
 * @param handle - Open input file handle.
 * @param xref - Parsed classic xref info.
 * @returns True when another kept object references `xref.infoNum`.
 * @throws {Error} When reading or tokenizing an object prefix fails.
 */
const isOldInfoReferenced = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
): Promise<boolean> => {
  if (xref.infoNum === undefined || !xref.offsets.has(xref.infoNum)) return false;
  const targetInfoNum = xref.infoNum;
  for (const objNum of xref.offsets.keys()) {
    if (objNum === xref.rootNum || objNum === targetInfoNum) continue;
    const prefix = await readObjectPrefix(handle, xref, objNum);
    if (prefix.tokens.some((tok) => tok.kind === 'ref' && tok.gen === 0 && tok.target === targetInfoNum)) {
      return true;
    }
  }
  return false;
};

/**
 * Stamps a classic xref PDF with PDF/X-4 catalog, OutputIntent, ICC, XMP,
 * Info and trailer `/ID` items.
 *
 * Catalog whitelist contract: only `/Type`, `/Pages`, and `/Outlines` (gen 0)
 * are preserved from the input catalog; any other catalog keys are dropped with
 * a warning log (matching plan §3.5 step 3).
 *
 * Callers must build `xmpMetadata` using the same `producer` and `stampedAt`
 * values passed here so the ISO 15930-7 Table 3 Info/XMP crosswalk matches
 * during final validation.
 *
 * @param options - {@link StampPdfx4Options}.
 * @returns Nothing — writes `outputPath`.
 * @throws {Error} When paths collide (including symlinks/hardlinks), input is
 *   not a classic single-section gen-0 PDF, the catalog is invalid, or
 *   OutputIntent/ICC validation fails.
 *
 * @example
 * ```ts
 * await stampPdfx4({
 *   inputPath: 'input.pdf',
 *   outputPath: 'output-pdfx4.pdf',
 *   xmpMetadata: buildPdfx4XmpMetadata(input),
 *   outputIntent,
 *   producer: 'publix',
 *   stampedAt: new Date(),
 * });
 * ```
 */
export const stampPdfx4 = async (options: StampPdfx4Options): Promise<void> => {
  const { inputPath, outputPath, xmpMetadata, outputIntent, producer, stampedAt } = options;
  if (producer.trim().length === 0) throw new Error('stampPdfx4: producer must not be empty');
  if (xmpMetadata.byteLength === 0) throw new Error('stampPdfx4: xmpMetadata must not be empty');
  const pdfDate = formatPdfDateUtc(stampedAt);
  if (await isSameFile(inputPath, outputPath)) {
    throw new Error('stampPdfx4: inputPath and outputPath must differ');
  }
  assertValidPdfx4OutputIntent(outputIntent);

  const inHandle = await open(inputPath, 'r');
  try {
    const initialStat = toFileStatSnapshot(await inHandle.stat());
    const xref = await readClassicXrefStreaming(inHandle);
    const { pagesNum, outlinesNum, catalogOffset, catalogEnd } = await readCatalogInfo(inHandle, xref);
    const keepOldInfo = xref.infoNum !== undefined
      && xref.infoNum !== xref.rootNum
      && (pagesNum === xref.infoNum || outlinesNum === xref.infoNum || await isOldInfoReferenced(inHandle, xref));
    if (keepOldInfo) {
      logger.warn('Keeping old trailer /Info object because it is still referenced by another object', {
        infoNum: xref.infoNum,
      });
    }
    const firstObjectOffset = xref.sortedOffsets[0];
    if (firstObjectOffset === undefined) throw new Error('stampPdfx4: input PDF has no objects');

    const size = xref.size;
    const infoNum = size;
    const oiNum = size + 1;
    const iccNum = size + 2;
    const mdNum = size + 3;
    const newSize = size + STAMPED_OBJECT_COUNT;

    // Write atomically via sibling temp file so failed stamps never truncate/delete existing outputPath.
    await writeAtomically(outputPath, async (outHandle) => {
      assertFileUnchanged('stampPdfx4', inputPath, initialStat, toFileStatSnapshot(await inHandle.stat()));
      const { writeBuf, addPos, getPos } = createOffsetWriter(outHandle);

      // 1. New PDF 1.6 header (replaces old header bytes).
      await writeBuf(PDF_HEADER);
      const headerLen = getPos();

      // 2. Copy [firstObjOffset, catalogOffset) and [catalogEnd, xrefStart),
      // adding a newline separator whenever a copied range does not end with PDF whitespace.
      await copyFileRange(inHandle, outHandle, firstObjectOffset, catalogOffset, addPos);
      const beforeCatalogPad = await ensureTrailingPdfWhitespace(inHandle, firstObjectOffset, catalogOffset, writeBuf);
      await copyFileRange(inHandle, outHandle, catalogEnd, xref.xrefStart, addPos);
      await ensureTrailingPdfWhitespace(inHandle, catalogEnd, xref.xrefStart, writeBuf);

      // 3. Compute new offsets for copied in-use objects.
      const copiedLengthBeforeCatalog = catalogOffset - firstObjectOffset + beforeCatalogPad;
      const newOffsets = new Map<number, number>();
      for (const [objNum, oldOffset] of xref.offsets) {
        if (objNum === xref.rootNum) continue;
        if (xref.infoNum !== undefined && objNum === xref.infoNum && !keepOldInfo) continue;
        if (oldOffset < catalogOffset) {
          newOffsets.set(objNum, headerLen + (oldOffset - firstObjectOffset));
        } else if (oldOffset >= catalogEnd) {
          newOffsets.set(
            objNum,
            headerLen + copiedLengthBeforeCatalog + (oldOffset - catalogEnd),
          );
        } else {
          throw new Error(`stampPdfx4: object ${objNum} overlaps the catalog extent`);
        }
      }

      // 4. Append new objects: Info, OutputIntent, ICC stream, Metadata stream, Catalog.
      const producerString = encodePdfTextString(producer);
      const infoBody = Buffer.concat([
        Buffer.from(`${infoNum} 0 obj\n<<\n/Producer `, 'latin1'),
        producerString,
        Buffer.from(
          `\n/CreationDate (${pdfDate})\n/ModDate (${pdfDate})\n/Trapped /False\n/GTS_PDFXVersion (${GTS_PDFX_VERSION})\n>>\nendobj\n`,
          'latin1',
        ),
      ]);
      newOffsets.set(infoNum, getPos());
      await writeBuf(infoBody);

      const oiLines = [
        `/Type /OutputIntent`,
        `/S /GTS_PDFX`,
        `/OutputConditionIdentifier ${encodePdfTextString(outputIntent.outputConditionIdentifier).toString('latin1')}`,
      ];
      if (outputIntent.outputCondition !== undefined && outputIntent.outputCondition.trim().length > 0) {
        oiLines.push(`/OutputCondition ${encodePdfTextString(outputIntent.outputCondition).toString('latin1')}`);
      }
      if (outputIntent.registryName !== undefined) {
        if (outputIntent.info !== undefined) {
          logger.warn('Ignoring OutputIntent info because registryName is present (ISO 15930-7)', {
            registryName: outputIntent.registryName,
            info: outputIntent.info,
          });
        }
        oiLines.push(`/RegistryName ${encodePdfTextString(outputIntent.registryName).toString('latin1')}`);
      } else if (outputIntent.info !== undefined) {
        oiLines.push(`/Info ${encodePdfTextString(outputIntent.info).toString('latin1')}`);
      }
      oiLines.push(`/DestOutputProfile ${iccNum} 0 R`);
      const oiBody = Buffer.from(
        `${oiNum} 0 obj\n<<\n${oiLines.join('\n')}\n>>\nendobj\n`,
        'latin1',
      );
      newOffsets.set(oiNum, getPos());
      await writeBuf(oiBody);

      newOffsets.set(iccNum, getPos());
      await writeBuf(buildStreamObject(iccNum, [`/N ${CMYK_CHANNEL_COUNT}`], outputIntent.iccProfile));

      newOffsets.set(mdNum, getPos());
      await writeBuf(buildStreamObject(mdNum, ['/Type /Metadata', '/Subtype /XML'], xmpMetadata));

      const catalogLines = [
        `<<`,
        `/Type /Catalog`,
        `/Pages ${pagesNum} 0 R`,
        ...(outlinesNum !== undefined ? [`/Outlines ${outlinesNum} 0 R`] : []),
        `/OutputIntents [${oiNum} 0 R]`,
        `/Metadata ${mdNum} 0 R`,
        `>>`,
      ];
      const catalogBody = Buffer.from(
        `${xref.rootNum} 0 obj\n${catalogLines.join('\n')}\nendobj\n`,
        'latin1',
      );
      newOffsets.set(xref.rootNum, getPos());
      await writeBuf(catalogBody);

      // 5. Classic xref table + trailer (maintaining §7.5.4 free-object linked list).
      for (let objNum = size; objNum < newSize; objNum++) {
        if (!newOffsets.has(objNum)) throw new Error(`stampPdfx4: new object ${objNum} was not written`);
      }
      const xrefStart = getPos();
      const xrefBuf = formatClassicXrefTable(newSize, newOffsets);
      const xrefBytesLength = xrefBuf.length;

      const buildTrailer = (idHex: string): Buffer =>
        Buffer.from(
          `trailer\n<<\n/Size ${newSize}\n/Root ${xref.rootNum} 0 R\n/Info ${infoNum} 0 R\n/ID [<${idHex}> <${idHex}>]\n>>\nstartxref\n${xrefStart}\n%%EOF\n`,
          'latin1',
        );

      // Compute exact final size using a fixed-width placeholder ID, then derive /ID.
      const placeholderTrailer = buildTrailer('0'.repeat(ID_HEX_LENGTH));
      const finalByteCount = xrefStart + xrefBytesLength + placeholderTrailer.length;
      const idSeed = `${pdfDate}|${path.resolve(outputPath)}|${finalByteCount}|${producer}|${GTS_PDFX_VERSION}`;
      const idHex = createHash('md5').update(idSeed).digest('hex');
      const trailerBytes = buildTrailer(idHex);

      await writeBuf(xrefBuf);
      await writeBuf(trailerBytes);
    });
  } finally {
    await inHandle.close().catch((error: unknown) => {
      logger.warn('Failed to close stamped PDF input handle', { inputPath, error });
    });
  }
};

