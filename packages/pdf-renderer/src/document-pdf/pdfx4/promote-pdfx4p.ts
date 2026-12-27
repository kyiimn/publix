/**
 * PDF/X-4p → embedded PDF/X-4 promotion utility (ISO 15930-7 Annex A).
 *
 * Scans a local ICC directory for a profile matching the input PDF/X-4p
 * `/DestOutputProfileRef /CheckSum`, embeds it as `/DestOutputProfile`,
 * removes `/DestOutputProfileRef`, and rewrites Info/XMP conformance to
 * `PDF/X-4` before running the final validator.
 *
 * @module pdfx4/promote-pdfx4p
 */

import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib';
import { inspectIccProfile } from '@publix/imaging';
import { createPdfBufferDocumentReader } from '../pdf-buffer-reader.js';
import { resolveGtsPdfxOutputIntent } from '../pdfx/validate-helpers.js';
import { collectOutputIntentProfileRef } from '../pdf-resource-walker.js';
import { formatPdfDateUtc } from '../pdfx/stamp-helpers.js';
import { escapeXml, formatXmpDate } from './xmp-metadata.js';
import { formatPdfx4Violations, validatePdfx4 } from './validate-pdfx4.js';

/** Options accepted by {@link promotePdfx4pToEmbedded}. */
export type PromotePdfx4pOptions = {
  inputPath: string;
  outputPath: string;
  iccDir: string;
};

const MAX_ICC_DIR_DEPTH = 8;
const PDFX4P_CHECKSUM_BYTES = 16;
const PDFX4_VERSION_LITERAL = 'PDF/X-4';
const XML_PROPERTY_PREFIX = '(?:[A-Za-z_][\\w.-]*:)?';

/**
 * Replaces an XMP property value in either element form
 * (`<ns:Name>...</ns:Name>`) with matching start/end namespace prefix, or
 * ISO 16684-1 attribute form (`ns:Name="..."` / `ns:Name='...'`).
 *
 * @param xml - XMP XML text.
 * @param localName - XMP property local name.
 * @param value - Replacement text content / attribute value.
 * @returns Updated XML and whether a property was replaced.
 * @throws This function does not throw.
 */
export const replaceXmpProperty = (
  xml: string,
  localName: string,
  value: string,
): { xml: string; replaced: boolean } => {
  const safeValue = escapeXml(value);
  const escapedLocalName = localName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const elementPattern = new RegExp(
    `(<(${XML_PROPERTY_PREFIX})${escapedLocalName}(?:\\s+(?:[^<>"'/]|"[^"]*"|'[^']*')*)?>)[\\s\\S]*?(<\\/\\2${escapedLocalName}>)`,
  );
  const attributePattern = new RegExp(
    `(\\s${XML_PROPERTY_PREFIX}${escapedLocalName}\\s*=\\s*)(?:"[^"]*"|'[^']*')`,
  );
  const segments = xml.split(/(<!--[\s\S]*?-->)/g);
  let replaced = false;
  for (let i = 0; i < segments.length; i += 1) {
    if (i % 2 === 1) continue;
    const segment = segments[i] ?? '';
    if (elementPattern.test(segment)) {
      segments[i] = segment.replace(
        elementPattern,
        (_match: string, open: string, _prefix: string, close: string) => `${open}${safeValue}${close}`,
      );
      replaced = true;
      break;
    }
    if (attributePattern.test(segment)) {
      segments[i] = segment.replace(
        attributePattern,
        (_match: string, lead: string) => {
          const quote = _match.endsWith("'") ? "'" : '"';
          return `${lead}${quote}${safeValue}${quote}`;
        },
      );
      replaced = true;
      break;
    }
  }
  return { xml: segments.join(''), replaced };
};

/**
 * Maps an ICC header colour space signature to its PDF/X-4p `/ProfileCS` value.
 *
 * @param iccColorSpace - Four-character ICC colour space signature.
 * @returns Matching `/ProfileCS` value, or `undefined` when unsupported.
 * @throws This function does not throw.
 */
const profileCsFromIccColorSpace = (iccColorSpace: string): string | undefined => {
  if (iccColorSpace === 'GRAY') return 'GRAY';
  if (iccColorSpace === 'RGB ') return 'RGB ';
  if (iccColorSpace === 'CMYK') return 'CMYK';
  return undefined;
};

/**
 * Recursively lists matching ICC/ICM files under `iccDir`.
 *
 * @param dir - Directory to scan.
 * @param depth - Current recursion depth.
 * @returns Absolute ICC file paths.
 * @throws {Error} When the directory cannot be read.
 */
const listIccFiles = async (dir: string, depth = 0): Promise<string[]> => {
  if (depth > MAX_ICC_DIR_DEPTH) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listIccFiles(fullPath, depth + 1));
    } else if (entry.isFile() && /\.(icc|icm)$/i.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
};

/**
 * Builds an MD5 → ICC file path index for all `.icc`/`.icm` files in `iccDir`.
 *
 * @param iccDir - Directory containing local ICC profiles.
 * @returns Map of lowercase MD5 hex digest to file path.
 * @throws {Error} When the ICC directory cannot be read.
 */
const buildIccMd5Index = async (iccDir: string): Promise<Map<string, string>> => {
  const index = new Map<string, string>();
  const files = await listIccFiles(iccDir);
  for (const filePath of files) {
    const bytes = await fs.readFile(filePath);
    const md5Hex = createHash('md5').update(bytes).digest('hex');
    if (!index.has(md5Hex)) index.set(md5Hex, filePath);
  }
  return index;
};

/**
 * Extracts PDF/X-4p `/DestOutputProfileRef` fields from input bytes.
 *
 * @param inputBytes - Raw PDF bytes.
 * @returns 16-byte MD5 checksum, optional `/ProfileCS`, and optional `/ICCVersion` bytes.
 * @throws {Error} When the PDF has no readable PDF/X-4p `/DestOutputProfileRef /CheckSum`.
 */
const extractInputChecksumBytes = async (
  inputBytes: Uint8Array,
): Promise<{ checkSumBytes: Buffer; profileCs?: string; iccVersionBytes?: Buffer }> => {
  const loaded = await createPdfBufferDocumentReader(inputBytes);
  const violations: Array<{ ruleId: string; message: string; objectRef?: string }> = [];
  const intent = await resolveGtsPdfxOutputIntent(loaded.reader, loaded.catalog, violations);
  if (intent === undefined) {
    throw new Error('PromotePdfx4p: input PDF has no GTS_PDFX OutputIntent');
  }
  const profileRef = await collectOutputIntentProfileRef(loaded.reader, intent);
  if (!profileRef.present || !profileRef.isDict || profileRef.checkSumBytes === undefined) {
    throw new Error('PromotePdfx4p: input PDF has no /DestOutputProfileRef /CheckSum');
  }
  if (profileRef.checkSumBytes.byteLength !== PDFX4P_CHECKSUM_BYTES) {
    throw new Error(
      `PromotePdfx4p: /DestOutputProfileRef /CheckSum must be ${PDFX4P_CHECKSUM_BYTES} bytes (got ${profileRef.checkSumBytes.byteLength})`,
    );
  }
  return {
    checkSumBytes: Buffer.from(profileRef.checkSumBytes),
    ...(profileRef.profileCs !== undefined && { profileCs: profileRef.profileCs }),
    ...(profileRef.iccVersionBytes !== undefined && {
      iccVersionBytes: Buffer.from(profileRef.iccVersionBytes),
    }),
  };
};

/**
 * Decodes a metadata stream's XML text while preserving existing content.
 *
 * @param stream - Metadata PDF stream.
 * @returns Decoded UTF-8 XML text.
 * @throws {Error} When the stream cannot be decoded.
 */
const decodeMetadataStream = (stream: PDFStream): string => {
  if (stream instanceof PDFRawStream) {
    const raw = stream.dict.lookup(PDFName.of('Filter')) !== undefined
      ? Buffer.from(decodePDFRawStream(stream).decode())
      : Buffer.from(stream.contents);
    return raw.toString('utf8');
  }
  const contents = stream.getContents();
  return Buffer.from(contents).toString('utf8');
};

/**
 * Promotes an embedded-incompatible PDF/X-4p file to an embedded PDF/X-4 file
 * using a matching local ICC profile (ISO 15930-7 Annex A).
 *
 * @param options - Input/output paths and local ICC directory.
 * @returns Nothing — writes and validates `outputPath`.
 * @throws {Error} When no matching ICC profile is found, the input lacks a
 *   readable PDF/X-4p profile reference, the PDF graph is malformed, or the
 *   promoted output fails `validatePdfx4`.
 */
export const promotePdfx4pToEmbedded = async (options: PromotePdfx4pOptions): Promise<void> => {
  const { inputPath, outputPath, iccDir } = options;
  const inputBytes = await fs.readFile(inputPath);
  const {
    checkSumBytes: checksumBytes,
    profileCs,
    iccVersionBytes,
  } = await extractInputChecksumBytes(inputBytes);
  const checksumHex = checksumBytes.toString('hex').toLowerCase();
  const iccIndex = await buildIccMd5Index(iccDir);
  const matchedIccPath = iccIndex.get(checksumHex);
  if (matchedIccPath === undefined) {
    throw new Error(`No matching local ICC profile found for PDF/X-4p CheckSum ${checksumHex}`);
  }
  const iccBytes = await fs.readFile(matchedIccPath);
  const iccInfo = inspectIccProfile(iccBytes);
  if (!iccInfo.isPdfx4OutputProfile) {
    throw new Error(
      `PromotePdfx4p: ICC profile must be a valid PDF/X-4 output profile (got profileClass=${iccInfo.profileClass}, colorSpace=${iccInfo.colorSpace})`,
    );
  }
  const expectedProfileCs = profileCsFromIccColorSpace(iccInfo.colorSpace);
  if (expectedProfileCs === undefined || profileCs !== expectedProfileCs) {
    throw new Error(
      `PromotePdfx4p: /DestOutputProfileRef /ProfileCS (${profileCs ?? 'missing'}) does not match ICC profile colorSpace=${iccInfo.colorSpace}`,
    );
  }
  if (iccVersionBytes !== undefined) {
    const declaredVersionHex = iccVersionBytes.toString('hex').toLowerCase();
    const actualVersionHex = Buffer.from(iccInfo.iccVersionBytes).toString('hex').toLowerCase();
    if (declaredVersionHex !== actualVersionHex) {
      throw new Error(
        `PromotePdfx4p: /DestOutputProfileRef /ICCVersion (${declaredVersionHex}) does not match ICC profile version (${actualVersionHex})`,
      );
    }
  }

  const promotedAt = new Date();
  const pdfModDate = formatPdfDateUtc(promotedAt);
  const xmpModDate = formatXmpDate(promotedAt);
  const doc = await PDFDocument.load(inputBytes, { updateMetadata: false });
  const catalog = doc.catalog;
  const intentsRaw = catalog.get(PDFName.of('OutputIntents'));
  const intents = intentsRaw === undefined ? undefined : doc.context.lookup(intentsRaw);
  if (!(intents instanceof PDFArray)) {
    throw new Error('PromotePdfx4p: catalog /OutputIntents is missing');
  }
  let targetIntent: PDFDict | undefined;
  for (let i = 0; i < intents.size(); i += 1) {
    const candidate = doc.context.lookup(intents.get(i));
    if (
      candidate instanceof PDFDict
      && candidate.lookup(PDFName.of('S')) === PDFName.of('GTS_PDFX')
    ) {
      targetIntent = candidate;
      break;
    }
  }
  if (targetIntent === undefined) {
    throw new Error('PromotePdfx4p: GTS_PDFX OutputIntent dictionary is missing');
  }

  const iccStream = doc.context.stream(Buffer.from(iccBytes), { N: iccInfo.channels });
  const iccRef = doc.context.register(iccStream);
  targetIntent.delete(PDFName.of('DestOutputProfileRef'));
  targetIntent.set(PDFName.of('DestOutputProfile'), iccRef);

  const infoRef = doc.context.trailerInfo.Info;
  const infoDict = infoRef === undefined ? undefined : doc.context.lookup(infoRef);
  if (!(infoDict instanceof PDFDict)) {
    throw new Error('PromotePdfx4p: trailer /Info dictionary is missing');
  }
  infoDict.set(PDFName.of('GTS_PDFXVersion'), PDFString.of(PDFX4_VERSION_LITERAL));
  infoDict.set(PDFName.of('ModDate'), PDFString.of(pdfModDate));

  const metadataRef = catalog.get(PDFName.of('Metadata'));
  const metadataStream = metadataRef === undefined ? undefined : doc.context.lookup(metadataRef);
  if (!(metadataStream instanceof PDFStream)) {
    throw new Error('PromotePdfx4p: catalog /Metadata stream is missing');
  }
  let metadataXml = decodeMetadataStream(metadataStream);
  const versionReplacement = replaceXmpProperty(metadataXml, 'GTS_PDFXVersion', PDFX4_VERSION_LITERAL);
  if (!versionReplacement.replaced) {
    throw new Error('PromotePdfx4p: XMP pdfxid:GTS_PDFXVersion element is missing');
  }
  metadataXml = versionReplacement.xml;
  for (const [localName, value] of [
    ['ModifyDate', xmpModDate],
    ['MetadataDate', xmpModDate],
    ['InstanceID', `uuid:${randomUUID()}`],
  ] as const) {
    const replacement = replaceXmpProperty(metadataXml, localName, value);
    if (!replacement.replaced) {
      throw new Error(`PromotePdfx4p: XMP ${localName} element is missing`);
    }
    metadataXml = replacement.xml;
  }
  const promotedMetadataStream = doc.context.stream(Buffer.from(metadataXml, 'utf8'), {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  catalog.set(PDFName.of('Metadata'), doc.context.register(promotedMetadataStream));
  if (metadataRef instanceof PDFRef) doc.context.delete(metadataRef);
  const normalizeTrailerIdToHex = (raw: unknown, fallbackHex: string): PDFHexString => {
    let resolved: unknown = raw;
    const seen = new Set<string>();
    for (let depth = 0; depth < 16 && resolved instanceof PDFRef; depth += 1) {
      const key = resolved.toString();
      if (seen.has(key)) return PDFHexString.of(fallbackHex);
      seen.add(key);
      resolved = doc.context.lookup(resolved);
    }
    if (resolved instanceof PDFHexString) return resolved;
    if (resolved instanceof PDFString) {
      return PDFHexString.of(Buffer.from(resolved.asBytes()).toString('hex').toUpperCase());
    }
    return PDFHexString.of(fallbackHex);
  };
  const existingId = doc.context.lookup(doc.context.trailerInfo.ID);
  const newId1 = createHash('md5')
    .update(`${promotedAt.toISOString()}:${randomUUID()}`)
    .digest('hex');
  const preservedId0 = existingId instanceof PDFArray && existingId.size() >= 1
    ? normalizeTrailerIdToHex(existingId.get(0), newId1)
    : PDFHexString.of(newId1);
  doc.context.trailerInfo.ID = doc.context.obj([preservedId0, PDFHexString.of(newId1)]);

  const saved = Buffer.from(await doc.save({ useObjectStreams: false }));
  if (saved.subarray(0, 8).toString('latin1') === '%PDF-1.7') {
    saved.write('%PDF-1.6', 0, 'latin1');
  }
  await fs.mkdir(dirname(outputPath), { recursive: true });
  const tempOutputPath = `${outputPath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempOutputPath, saved);
    const report = await validatePdfx4(tempOutputPath);
    if (!report.passed) {
      throw new Error(formatPdfx4Violations(report.violations));
    }
    await fs.rename(tempOutputPath, outputPath);
  } catch (error) {
    await fs.unlink(tempOutputPath).catch(() => undefined);
    throw error;
  }
};
