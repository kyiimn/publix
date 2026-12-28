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

import { open } from 'node:fs/promises';
import { createLogger, isValidHttpUrl } from '@publix/core';
import { inspectIccProfile, isPdfx4OutputIntentProfileClass } from '@publix/imaging';
import {
  assertFileUnchanged,
  copyFileRange,
  createOffsetWriter,
  ensureTrailingPdfWhitespace,
  formatClassicXrefTable,
  isSameFile,
  readClassicXrefStreaming,
  toFileStatSnapshot,
  writeAtomically,
} from '../classic-xref-reader.js';
import {
  buildStreamObject,
  buildTrailer,
  computeTrailerId,
  formatPdfDateUtc,
  isOldInfoReferenced,
  isOldObjectReferenced,
  placeholderTrailer,
  readCatalogInfo,
  validateRegistryOutputConditionIdentifier,
} from '../pdfx/stamp-helpers.js';
import { encodePdfTextString } from './pdf-strings.js';
import {
  getOutputIntentChannelCount,
  GTS_PDFX_VERSION,
  ICC_REGISTRY_URL,
  outputIntentColorSpaceFromIcc,
  type ExternalOutputProfileRef,
  type Pdfx4ConformanceMode,
  type Pdfx4OutputIntent,
} from './types.js';

const logger = createLogger('StampPdfx4');

const PDF_HEADER = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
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
  /** PDF/X-4 conformance mode (default `'PDF/X-4'`). */
  conformance?: Pdfx4ConformanceMode;
  /** Required when `conformance === 'PDF/X-4p'`. */
  externalProfileRef?: ExternalOutputProfileRef;
};

const EXTERNAL_PROFILE_CHECKSUM_RE = /^[0-9a-fA-F]{32}$/;
const EXTERNAL_PROFILE_VERSION_RE = /^[0-9a-fA-F]{8}$/;
const EXTERNAL_PROFILE_COLOR_SPACES: ReadonlySet<string> = new Set(['GRAY', 'RGB ', 'CMYK']);

/**
 * Validates a PDF/X-4p `/DestOutputProfileRef` contract (ISO 15930-7 Annex A).
 *
 * @param ref - External profile reference to validate.
 * @param iccInfo - Actual local ICC profile facts used to cross-check declared fields.
 * @returns Nothing when valid.
 * @throws {Error} When fields are missing, malformed, or disagree with the ICC profile.
 */
const assertValidExternalOutputProfileRef = (
  ref: ExternalOutputProfileRef | undefined,
  iccInfo: ReturnType<typeof inspectIccProfile>,
): void => {
  if (ref === undefined) {
    throw new Error('externalProfileRef is required for PDF/X-4p conformance');
  }
  if (ref.profileName.trim().length === 0) {
    throw new Error('externalProfileRef profileName must not be empty');
  }
  if (!EXTERNAL_PROFILE_COLOR_SPACES.has(ref.profileCs)) {
    throw new Error(`externalProfileRef profileCs must be "GRAY", "RGB ", or "CMYK": "${ref.profileCs}"`);
  }
  if (!EXTERNAL_PROFILE_CHECKSUM_RE.test(ref.checkSumHex)) {
    throw new Error(`externalProfileRef checkSumHex must be 32 hex characters: "${ref.checkSumHex}"`);
  }
  if (!EXTERNAL_PROFILE_VERSION_RE.test(ref.iccVersionHex)) {
    throw new Error(`externalProfileRef iccVersionHex must be 8 hex characters: "${ref.iccVersionHex}"`);
  }
  if (ref.urls.length < 1) {
    throw new Error('externalProfileRef urls must contain at least one URL');
  }
  for (const url of ref.urls) {
    if (!isValidHttpUrl(url)) {
      throw new Error(`externalProfileRef URL must be a valid http:// or https:// URL with a hostname: "${url}"`);
    }
  }
  if (ref.profileCs !== iccInfo.colorSpace) {
    throw new Error(
      `externalProfileRef profileCs mismatch: declared "${ref.profileCs}", actual ICC colour space "${iccInfo.colorSpace}"`,
    );
  }
  const majorVersion = Number.parseInt(ref.iccVersionHex.slice(0, 2), 16);
  if (majorVersion < 1 || majorVersion > 4) {
    throw new Error(
      `externalProfileRef iccVersionHex major version must be 1..4: "${ref.iccVersionHex}"`,
    );
  }
  const actualVersionHex = Buffer.from(iccInfo.iccVersionBytes).toString('hex').toLowerCase();
  if (ref.iccVersionHex.toLowerCase() !== actualVersionHex) {
    throw new Error(
      `externalProfileRef ICCVersion mismatch: declared "${ref.iccVersionHex}", actual "${actualVersionHex}"`,
    );
  }
  if (ref.checkSumHex.toLowerCase() !== iccInfo.md5Hex.toLowerCase()) {
    throw new Error(
      `externalProfileRef CheckSum mismatch: declared ${ref.checkSumHex}, actual ${iccInfo.md5Hex}`,
    );
  }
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
  if (
    !isPdfx4OutputIntentProfileClass(info.deviceClass)
    || (info.deviceClass === 'mntr' && info.colorSpace === 'CMYK')
  ) {
    const expected = outputIntent.colorSpace
      ?? outputIntentColorSpaceFromIcc(info.colorSpace)
      ?? 'CMYK';
    const expectedLabel = expected === 'CMYK' ? 'prtr/CMYK' : expected;
    throw new Error(
      `OutputIntent ICC profile must be a ${expectedLabel} output profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
    );
  }
  const actualColorSpace = outputIntentColorSpaceFromIcc(info.colorSpace);
  if (actualColorSpace === undefined) {
    throw new Error(
      `OutputIntent ICC profile colour space must be CMYK, GRAY, or RGB (got ${info.colorSpace})`,
    );
  }
  if (outputIntent.colorSpace !== undefined && outputIntent.colorSpace !== actualColorSpace) {
    const expectedLabel = outputIntent.colorSpace === 'CMYK'
      ? 'prtr/CMYK'
      : outputIntent.colorSpace;
    throw new Error(
      `OutputIntent ICC profile must be a ${expectedLabel} output profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
    );
  }
  return info;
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
  const conformance = options.conformance ?? GTS_PDFX_VERSION;
  if (conformance !== 'PDF/X-4' && conformance !== 'PDF/X-4p') {
    throw new Error(`stampPdfx4: unsupported conformance "${String(conformance)}"`);
  }
  const iccInfo = assertValidPdfx4OutputIntent(outputIntent);
  if (conformance === 'PDF/X-4p') {
    assertValidExternalOutputProfileRef(options.externalProfileRef, iccInfo);
  }
  const resolvedColorSpace = outputIntent.colorSpace ?? outputIntentColorSpaceFromIcc(iccInfo.colorSpace);
  if (resolvedColorSpace === undefined) {
    throw new Error(`OutputIntent ICC profile colour space is invalid: ${iccInfo.colorSpace}`);
  }
  const channelCount = getOutputIntentChannelCount(resolvedColorSpace);

  const inHandle = await open(inputPath, 'r');
  try {
    const initialStat = toFileStatSnapshot(await inHandle.stat());
    const xref = await readClassicXrefStreaming(inHandle);
    const { pagesNum, outlinesNum, oldMetadataNum, preservedEntries, catalogOffset, catalogEnd } = await readCatalogInfo(inHandle, xref);
    const keepOldInfo = xref.infoNum !== undefined
      && xref.infoNum !== xref.rootNum
      && (pagesNum === xref.infoNum || outlinesNum === xref.infoNum || await isOldInfoReferenced(inHandle, xref));
    if (keepOldInfo) {
      logger.warn('Keeping old trailer /Info object because it is still referenced by another object', {
        infoNum: xref.infoNum,
      });
    }
    const oldMetadataRefPattern = oldMetadataNum !== undefined
      ? new RegExp(`\\b${oldMetadataNum}\\s+0\\s+R\\b`)
      : undefined;
    const keepOldMetadata = oldMetadataNum !== undefined
      && oldMetadataNum !== xref.rootNum
      && (
        pagesNum === oldMetadataNum
        || outlinesNum === oldMetadataNum
        || preservedEntries.some((entry) => oldMetadataRefPattern?.test(entry.serialized) === true)
        || await isOldObjectReferenced(
          inHandle,
          xref,
          oldMetadataNum,
          new Set([
            xref.rootNum,
            oldMetadataNum,
            ...(xref.infoNum !== undefined && !keepOldInfo ? [xref.infoNum] : []),
          ]),
        )
      );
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
        if (oldMetadataNum !== undefined && objNum === oldMetadataNum && !keepOldMetadata) continue;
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
        Buffer.from(`\n/CreationDate (${pdfDate})\n/ModDate (${pdfDate})\n/Trapped /False\n/GTS_PDFXVersion `, 'latin1'),
        encodePdfTextString(conformance),
        Buffer.from('\n>>\nendobj\n', 'latin1'),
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
      const externalProfileRef = options.externalProfileRef;
      if (conformance === 'PDF/X-4p') {
        oiLines.push(`/DestOutputProfileRef ${iccNum} 0 R`);
      } else {
        oiLines.push(`/DestOutputProfile ${iccNum} 0 R`);
      }
      const oiBody = Buffer.from(
        `${oiNum} 0 obj\n<<\n${oiLines.join('\n')}\n>>\nendobj\n`,
        'latin1',
      );
      newOffsets.set(oiNum, getPos());
      await writeBuf(oiBody);

      newOffsets.set(iccNum, getPos());
      if (conformance === 'PDF/X-4p') {
        if (externalProfileRef === undefined) {
          throw new Error('externalProfileRef is required for PDF/X-4p conformance');
        }
        const urlEntries = externalProfileRef.urls.map((url) => {
          const asciiUrl = new URL(url).href;
          return `<< /Type /Filespec /FS /URL /F ${encodePdfTextString(asciiUrl).toString('latin1')} >>`;
        });
        const profileRefBody = Buffer.from(
          `${iccNum} 0 obj\n<<\n`
          + `/ProfileName ${encodePdfTextString(externalProfileRef.profileName).toString('latin1')}\n`
          + `/ProfileCS ${encodePdfTextString(externalProfileRef.profileCs).toString('latin1')}\n`
          + `/CheckSum <${externalProfileRef.checkSumHex.toUpperCase()}>\n`
          + `/ICCVersion <${externalProfileRef.iccVersionHex.toUpperCase()}>\n`
          + `/URLs [\n${urlEntries.join('\n')}\n]\n`
          + `>>\nendobj\n`,
          'latin1',
        );
        await writeBuf(profileRefBody);
      } else {
        await writeBuf(buildStreamObject(iccNum, [`/N ${channelCount}`], outputIntent.iccProfile));
      }

      newOffsets.set(mdNum, getPos());
      await writeBuf(buildStreamObject(mdNum, ['/Type /Metadata', '/Subtype /XML'], xmpMetadata));

      const catalogLines = [
        `<<`,
        `/Type /Catalog`,
        `/Pages ${pagesNum} 0 R`,
        ...(outlinesNum !== undefined ? [`/Outlines ${outlinesNum} 0 R`] : []),
        ...preservedEntries.map((entry) => `/${entry.key} ${entry.serialized}`),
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

      const trailerParams = { newSize, rootNum: xref.rootNum, infoNum, xrefStart };
      const finalByteCount = xrefStart + xrefBytesLength + placeholderTrailer(trailerParams).length;
      const idHex = computeTrailerId({
        pdfDate,
        outputPath,
        finalByteCount,
        producer,
        conformance,
      });
      const trailerBytes = buildTrailer({ ...trailerParams, idHex });

      await writeBuf(xrefBuf);
      await writeBuf(trailerBytes);
    });
  } finally {
    await inHandle.close().catch((error: unknown) => {
      logger.warn('Failed to close stamped PDF input handle', { inputPath, error });
    });
  }
};

