/**
 * XMP metadata packet builder for PDF/X-4 (ISO 15930-7 §6.10–6.11).
 *
 * The packet and the document Info dictionary are generated from the same
 * inputs so the crosswalk values (Producer, dates, Trapped, PDF/X version)
 * always match.
 *
 * @module pdfx4/xmp-metadata
 */

import { createHash, randomUUID } from 'node:crypto';
import { formatErrorMessage } from '@publix/dto';
import {
  assertValidUtf16,
  UTF16_HIGH_SURROGATE_MAX,
  UTF16_HIGH_SURROGATE_MIN,
} from '../xref-tokenizer.js';
import { assertValidUtcDateYear } from './pdf-strings.js';
import { GTS_PDFX_VERSION, UUID_RE, type Pdfx4ConformanceMode } from './types.js';

/** Input values for {@link buildPdfx4XmpMetadata}. */
export type BuildXmpMetadataInput = {
  /** XMP `dc:title` / `rdf:Alt` `x-default` value. Must be non-empty. */
  title: string;
  /** `pdf:Producer` (also Info `/Producer`). */
  producer: string;
  /** `xmp:CreatorTool`. */
  creatorTool: string;
  /** 36-character UUID without the `uuid:` prefix. */
  documentId: string;
  /** Optional 36-character UUID for `xmpMM:InstanceID` (defaults to `documentId`). */
  instanceId?: string;
  /** Creation/modification/metadata timestamp (UTC). */
  createdAt: Date;
  /** `pdfxid:GTS_PDFXVersion` conformance value (default `'PDF/X-4'`). */
  gtsPdfxVersion?: Pdfx4ConformanceMode;
};

const XMP_PAD_LINE = ' '.repeat(100);
const XMP_PAD_LINES = 20;
const XMP_PADDING = Array.from({ length: XMP_PAD_LINES }, () => XMP_PAD_LINE).join('\n');

/**
 * Returns whether a UTF-16 BMP code unit is allowed in an XML 1.0 document.
 *
 * @param codeUnit - UTF-16 BMP code unit.
 * @returns True for XML 1.0 Char productions.
 * @throws This function does not throw.
 */
const isXml10BmpChar = (codeUnit: number): boolean =>
  codeUnit === 0x9
  || codeUnit === 0xa
  || codeUnit === 0xd
  || (codeUnit >= 0x20 && codeUnit <= 0xd7ff)
  || (codeUnit >= 0xe000 && codeUnit <= 0xfffd);

/**
 * Validates that a string contains only XML 1.0 characters and well-formed
 * UTF-16 surrogate pairs.
 *
 * @param value - String to validate.
 * @param field - Field name for the error message.
 * @returns The validated string.
 * @throws {Error} When forbidden control characters or unpaired surrogates exist.
 */
const assertValidXmlText = (value: string, field: string): string => {
  try {
    assertValidUtf16(value);
  } catch (error) {
    throw new Error(`XMP ${field} invalid UTF-16: ${formatErrorMessage(error)}`, { cause: error });
  }
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= UTF16_HIGH_SURROGATE_MIN && code <= UTF16_HIGH_SURROGATE_MAX) {
      i++;
      continue;
    }
    if (!isXml10BmpChar(code)) {
      throw new Error(`XMP ${field} contains XML 1.0 forbidden character U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  }
  return value;
};

/**
 * Escapes XML text content / attribute characters, including `\r` (`&#xD;`)
 * so XML 1.0 §2.11 EOL normalization cannot cause Info/XMP crosswalk drift.
 *
 * @param value - Already validated text.
 * @returns Escaped text safe for XML content.
 * @throws This function does not throw.
 */
export const escapeXml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\r', '&#xD;');

/**
 * Formats a UTC timestamp as XMP date (`YYYY-MM-DDThh:mm:ssZ`).
 *
 * @param date - Timestamp (year must be in 0..9999).
 * @returns XMP date string.
 * @throws {Error} When the date is invalid or its UTC year is outside 0..9999.
 */
export const formatXmpDate = (date: Date): string => {
  assertValidUtcDateYear(date, 'XMP date');
  return `${date.toISOString().slice(0, 19)}Z`;
};

/**
 * Creates a deterministic UUID v3-formatted document ID from a document key.
 *
 * When `documentKey` is omitted a random UUID (v4) is returned. With a key, the
 * MD5 digest is formatted as a UUID with version 3 (RFC 4122 §4.1.3) and RFC 4122 variant bits.
 *
 * @param documentKey - Deterministic key (e.g. `${uid}@${version}`).
 * @returns 36-character UUID without the `uuid:` prefix.
 * @throws This function does not throw.
 */
export const createPdfx4DocumentId = (documentKey?: string): string => {
  if (documentKey === undefined) return randomUUID();
  const digest = createHash('md5').update(documentKey).digest();
  // RFC 4122 §4.1.3: MD5-based deterministic UUIDs use version 3 (0x30), not random v4 (0x40).
  digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x30;
  digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
  const hex = digest.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

/**
 * Builds a PDF/X-4 XMP metadata packet.
 *
 * @param input - {@link BuildXmpMetadataInput}.
 * @returns UTF-8 XMP packet bytes (no `/Filter`).
 * @throws {Error} When required values are empty, dates are invalid, or text
 *   contains XML 1.0 forbidden characters / unpaired surrogates.
 *
 * @example
 * ```ts
 * const xmp = buildPdfx4XmpMetadata({
 *   title: 'job-uid',
 *   producer: 'publix',
 *   creatorTool: 'publix-pdf-renderer',
 *   documentId: createPdfx4DocumentId('job-uid@3'),
 *   createdAt: new Date(),
 * });
 * ```
 */
export const buildPdfx4XmpMetadata = (input: BuildXmpMetadataInput): Buffer => {
  if (input.title.trim().length === 0) throw new Error('XMP title must not be empty');
  if (input.producer.trim().length === 0) throw new Error('XMP producer must not be empty');
  if (input.creatorTool.trim().length === 0) throw new Error('XMP creatorTool must not be empty');
  if (!UUID_RE.test(input.documentId)) {
    throw new Error(`XMP documentId must be a 36-character UUID: "${input.documentId}"`);
  }
  if (input.instanceId !== undefined && !UUID_RE.test(input.instanceId)) {
    throw new Error(`XMP instanceId must be a 36-character UUID: "${input.instanceId}"`);
  }
  const gtsPdfxVersion = input.gtsPdfxVersion ?? GTS_PDFX_VERSION;
  if (gtsPdfxVersion !== 'PDF/X-4' && gtsPdfxVersion !== 'PDF/X-4p') {
    throw new Error(`XMP gtsPdfxVersion must be PDF/X-4 or PDF/X-4p: "${String(gtsPdfxVersion)}"`);
  }
  const instanceId = escapeXml(input.instanceId ?? input.documentId);
  const title = escapeXml(assertValidXmlText(input.title, 'title'));
  const producer = escapeXml(assertValidXmlText(input.producer, 'producer'));
  const creatorTool = escapeXml(assertValidXmlText(input.creatorTool, 'creatorTool'));
  const date = formatXmpDate(input.createdAt);

  const xmp = [
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    ` <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `  <rdf:Description rdf:about=""`,
    `      xmlns:dc="http://purl.org/dc/elements/1.1/"`,
    `      xmlns:pdf="http://ns.adobe.com/pdf/1.3/"`,
    `      xmlns:xmp="http://ns.adobe.com/xap/1.0/"`,
    `      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"`,
    `      xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">`,
    `   <dc:title>`,
    `    <rdf:Alt>`,
    `     <rdf:li xml:lang="x-default">${title}</rdf:li>`,
    `    </rdf:Alt>`,
    `   </dc:title>`,
    `   <pdf:Producer>${producer}</pdf:Producer>`,
    `   <xmp:CreatorTool>${creatorTool}</xmp:CreatorTool>`,
    `   <xmp:CreateDate>${date}</xmp:CreateDate>`,
    `   <xmp:ModifyDate>${date}</xmp:ModifyDate>`,
    `   <xmp:MetadataDate>${date}</xmp:MetadataDate>`,
    `   <pdf:Trapped>False</pdf:Trapped>`,
    `   <xmpMM:DocumentID>uuid:${input.documentId}</xmpMM:DocumentID>`,
    `   <xmpMM:InstanceID>uuid:${instanceId}</xmpMM:InstanceID>`,
    `   <xmpMM:VersionID>1</xmpMM:VersionID>`,
    `   <xmpMM:RenditionClass>default</xmpMM:RenditionClass>`,
    `   <pdfxid:GTS_PDFXVersion>${gtsPdfxVersion}</pdfxid:GTS_PDFXVersion>`,
    `  </rdf:Description>`,
    ` </rdf:RDF>`,
    `</x:xmpmeta>`,
    XMP_PADDING,
    `<?xpacket end="w"?>`,
    ``,
  ].join('\n');

  return Buffer.from(xmp, 'utf8');
};

