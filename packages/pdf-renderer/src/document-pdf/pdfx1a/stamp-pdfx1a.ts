/**
 * PDF/X-1a:2001 final-document stamping (ISO 15930-1:2001 §6.9, §6.13).
 *
 * Rewrites a classic single-section xref PDF by streaming-copying all existing
 * objects, replacing the catalog object, appending three new objects (Info,
 * OutputIntent, embedded ICC profile) and emitting a classic xref table +
 * trailer with `/ID`. No XMP metadata stream is written (identification is via
 * the Info dictionary per ISO 15930-1).
 *
 * @module pdfx1a/stamp-pdfx1a
 */

import { open } from 'node:fs/promises';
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
  toFileStatSnapshot,
  writeAtomically,
} from '../classic-xref-reader.js';
import {
  assertValidOutputIntentIcc,
  buildStreamObject,
  buildTrailer,
  computeTrailerId,
  formatPdfDateUtc,
  isOldInfoReferenced,
  placeholderTrailer,
  readCatalogInfo,
  validateRegistryOutputConditionIdentifier,
} from '../pdfx/stamp-helpers.js';
import { encodePdfTextString } from '../pdfx4/pdf-strings.js';
import { CMYK_CHANNEL_COUNT, ICC_REGISTRY_URL, type Pdfx4OutputIntent } from '../pdfx4/types.js';
import {
  GTS_PDFX_CONFORMANCE_PDFX1A,
  GTS_PDFX_VERSION_PDFX1,
  PDFX1A_PDF_HEADER_VERSION,
} from './types.js';

const logger = createLogger('StampPdfx1a');

const PDF_HEADER = Buffer.from(`${PDFX1A_PDF_HEADER_VERSION}\n%\xE2\xE3\xCF\xD3\n`, 'latin1');
/** Number of appended indirect objects: Info, OutputIntent, ICC profile. */
const STAMPED_OBJECT_COUNT = 3;

/**
 * Validates the PDF/X-1a OutputIntent contract (ISO 15930-1 §6.3.2).
 *
 * Unlike PDF/X-4, PDF/X-1a OutputIntent dictionaries have no `/Info` key; when
 * `registryName` is absent, `outputCondition` is required instead.
 *
 * @param outputIntent - OutputIntent to validate.
 * @returns Parsed ICC profile inspection info.
 * @throws {Error} When identifiers, registry/outputCondition rules, or ICC class/colour space are invalid.
 */
export const assertValidPdfx1aOutputIntent = (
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
  } else if (outputIntent.outputCondition === undefined || outputIntent.outputCondition.trim().length === 0) {
    throw new Error('OutputIntent outputCondition is required when registryName is absent');
  }
  return assertValidOutputIntentIcc(outputIntent.iccProfile);
};

/** Options accepted by {@link stampPdfx1a}. */
export type StampPdfx1aOptions = {
  inputPath: string;
  /** Must differ from `inputPath`. */
  outputPath: string;
  outputIntent: Pdfx4OutputIntent;
  /** Info `/Title`. Must not be blank. */
  documentTitle: string;
  /** Info `/Producer`. Must not be blank. */
  producer: string;
  /** Info `/Creator`. Must not be blank. */
  creator: string;
  stampedAt: Date;
};

/**
 * Stamps a classic xref PDF with PDF/X-1a:2001 catalog, OutputIntent, ICC,
 * Info and trailer `/ID` items.
 *
 * Unlike the PDF/X-4 stamp, no XMP metadata stream or catalog `/Metadata` is
 * written (ISO 15930-1 identifies documents via the Info dictionary only), and
 * the OutputIntent never carries an `/Info` key.
 *
 * @param options - {@link StampPdfx1aOptions}.
 * @returns Nothing — writes `outputPath`.
 * @throws {Error} When paths collide (including symlinks/hardlinks), input is
 *   not a classic single-section gen-0 PDF, the catalog is invalid, required
 *   text fields are blank, or OutputIntent/ICC validation fails.
 *
 * @example
 * ```ts
 * await stampPdfx1a({
 *   inputPath: 'input.pdf',
 *   outputPath: 'output-pdfx1a.pdf',
 *   outputIntent,
 *   documentTitle: 'Document title',
 *   producer: 'publix',
 *   creator: 'publix',
 *   stampedAt: new Date(),
 * });
 * ```
 */
export const stampPdfx1a = async (options: StampPdfx1aOptions): Promise<void> => {
  const { inputPath, outputPath, outputIntent, documentTitle, producer, creator, stampedAt } = options;
  if (producer.trim().length === 0) throw new Error('stampPdfx1a: producer must not be empty');
  if (creator.trim().length === 0) throw new Error('stampPdfx1a: creator must not be empty');
  if (documentTitle.trim().length === 0) throw new Error('stampPdfx1a: documentTitle must not be empty');
  const pdfDate = formatPdfDateUtc(stampedAt);
  if (await isSameFile(inputPath, outputPath)) {
    throw new Error('stampPdfx1a: inputPath and outputPath must differ');
  }
  assertValidPdfx1aOutputIntent(outputIntent);

  const inHandle = await open(inputPath, 'r');
  try {
    const initialStat = toFileStatSnapshot(await inHandle.stat());
    const xref = await readClassicXrefStreaming(inHandle);
    const { pagesNum, outlinesNum, catalogOffset, catalogEnd } = await readCatalogInfo(inHandle, xref, {
      prefix: 'stampPdfx1a',
      label: 'PDF/X-1a:2001',
    });
    const keepOldInfo = xref.infoNum !== undefined
      && xref.infoNum !== xref.rootNum
      && (pagesNum === xref.infoNum || outlinesNum === xref.infoNum || await isOldInfoReferenced(inHandle, xref));
    if (keepOldInfo) {
      logger.warn('Keeping old trailer /Info object because it is still referenced by another object', {
        infoNum: xref.infoNum,
      });
    }
    const firstObjectOffset = xref.sortedOffsets[0];
    if (firstObjectOffset === undefined) throw new Error('stampPdfx1a: input PDF has no objects');

    const size = xref.size;
    const infoNum = size;
    const oiNum = size + 1;
    const iccNum = size + 2;
    const newSize = size + STAMPED_OBJECT_COUNT;

    // Write atomically via sibling temp file so failed stamps never truncate/delete existing outputPath.
    await writeAtomically(outputPath, async (outHandle) => {
      assertFileUnchanged('stampPdfx1a', inputPath, initialStat, toFileStatSnapshot(await inHandle.stat()));
      const { writeBuf, addPos, getPos } = createOffsetWriter(outHandle);

      // 1. New PDF 1.3 header (replaces old header bytes).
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
          throw new Error(`stampPdfx1a: object ${objNum} overlaps the catalog extent`);
        }
      }

      // 4. Append new objects: Info, OutputIntent, ICC stream, Catalog.
      const infoBody = Buffer.concat([
        Buffer.from(`${infoNum} 0 obj\n<<\n/Title `, 'latin1'),
        encodePdfTextString(documentTitle),
        Buffer.from(`\n/Creator `, 'latin1'),
        encodePdfTextString(creator),
        Buffer.from(`\n/Producer `, 'latin1'),
        encodePdfTextString(producer),
        Buffer.from(
          `\n/CreationDate (${pdfDate})\n/ModDate (${pdfDate})\n/Trapped /False\n/GTS_PDFXVersion (${GTS_PDFX_VERSION_PDFX1})\n/GTS_PDFXConformance (${GTS_PDFX_CONFORMANCE_PDFX1A})\n>>\nendobj\n`,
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
      if (outputIntent.info !== undefined) {
        logger.warn('Ignoring OutputIntent info because PDF/X-1a OutputIntent has no /Info key (ISO 15930-1)', {
          ...(outputIntent.registryName !== undefined && { registryName: outputIntent.registryName }),
          info: outputIntent.info,
        });
      }
      if (outputIntent.registryName !== undefined) {
        oiLines.push(`/RegistryName ${encodePdfTextString(outputIntent.registryName).toString('latin1')}`);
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

      const catalogLines = [
        `<<`,
        `/Type /Catalog`,
        `/Pages ${pagesNum} 0 R`,
        ...(outlinesNum !== undefined ? [`/Outlines ${outlinesNum} 0 R`] : []),
        `/OutputIntents [${oiNum} 0 R]`,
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
        if (!newOffsets.has(objNum)) throw new Error(`stampPdfx1a: new object ${objNum} was not written`);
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
        conformance: GTS_PDFX_CONFORMANCE_PDFX1A,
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
