import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFOperator,
  PDFOperatorNames,
  PDFRawStream,
  PDFRef,
  PDFStream,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  clip,
  endPath,
  concatTransformationMatrix,
} from 'pdf-lib';
import { createLogger, getTempDir, type PrintColorSpec } from '@publix/core';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractClipPathAsSvg,
  extractMaskChannelAsSvg,
  extractSvgPathData,
  extractSvgPathDataEx,
  getImageMeta,
  getImageMetaExtended,
  convertImageToPdf,
  inspectIccProfile,
  isPdfCompatibleFile,
  parseSpotRaster,
  createPdfColorSpaceFactory,
  normalizeMagickPath,
  IMAGING_EXEC_OPTIONS,
  transformSvgPathToPdfOps,
  type SvgPathDataEx,
  type Pdfx4ArtworkOptions,
  type ParsedSpotRaster,
  type ParsedAlphaChannel,
  type ResolvedPdfColor,
} from '@publix/imaging';
import { ROTATION_EPSILON_DEG, quietUnlinkAsync } from './utils.js';
import { createHash, randomUUID } from 'node:crypto';
import { inspectArtworkFileRgb, inspectPdfFileRgb } from './find-rgb-in-artwork.js';
import { isEncryptedPdfError, lintPdfx4ArtworkFile } from './pdfx4/lint-pdf-doc.js';
import { decodePdfRawStreamBounded } from './pdfx4/pdf-stream-decode.js';
import { repairIndirectLengthStreamsForPdfLib } from './pdfx/validate-helpers.js';
import { readContentOperations } from './pdf-content-reader.js';
import { rewriteArtworkSpots, type ResolvedInkPlan } from './ink-plan/index.js';
import { MM_TO_PT } from './print-marks.js';

const logger = createLogger('ImageToPdfSnippet');
const ICC_BASED_ARRAY_MIN_SIZE = 2;
const ICC_STREAM_COMPARE_KEYS = ['N', 'Filter', 'DecodeParms', 'Alternate', 'Range'] as const;
const DEFAULT_CMYK_ICC_FILENAME = 'ISOcoated_v2_eci.icc';
const DEFAULT_CMYK_ICC_ENV = 'PDF_OUTPUT_INTENT_ICC_PATH';
let cachedDefaultCmykIcc: Uint8Array | undefined;
let pendingDefaultCmykIccLoad: Promise<Uint8Array | undefined> | undefined;

/**
 * Resolves a default CMYK OutputIntent ICC profile for non-PDF/X external
 * artwork Lab conversions, preferring the host-supplied path/env and then the
 * monorepo's shipped FOGRA39 CMYK profiles. Only successful reads are cached;
 * transient failures retry on the next call.
 *
 * @returns ICC bytes, or `undefined` when no candidate exists.
 * @throws This function does not throw (unreadable candidates are skipped; non-ENOENT failures are logged).
 */
export const loadDefaultCmykIccProfile = async (): Promise<Uint8Array | undefined> => {
  if (cachedDefaultCmykIcc !== undefined) return cachedDefaultCmykIcc;
  if (pendingDefaultCmykIccLoad !== undefined) return pendingDefaultCmykIccLoad;
  const loading = (async () => {
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const envPath = process.env[DEFAULT_CMYK_ICC_ENV];
    const candidates = [
      ...(envPath !== undefined && envPath.length > 0 ? [envPath] : []),
      resolve(moduleDir, `../../../../apps/dtp/pdf-gen/icc/${DEFAULT_CMYK_ICC_FILENAME}`),
      resolve(moduleDir, `../../../../apps/cts/pdf-gen/icc/${DEFAULT_CMYK_ICC_FILENAME}`),
      resolve(process.cwd(), `apps/dtp/pdf-gen/icc/${DEFAULT_CMYK_ICC_FILENAME}`),
      resolve(process.cwd(), `apps/cts/pdf-gen/icc/${DEFAULT_CMYK_ICC_FILENAME}`),
      resolve(process.cwd(), `icc/${DEFAULT_CMYK_ICC_FILENAME}`),
    ];
    for (const candidate of candidates) {
      try {
        const buf = await fs.readFile(candidate);
        const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        cachedDefaultCmykIcc = bytes;
        return bytes;
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
          logger.warn('Failed to read candidate default CMYK ICC profile', {
            candidate,
            error,
          });
        }
        continue;
      }
    }
    return undefined;
  })();
  pendingDefaultCmykIccLoad = loading;
  try {
    return await loading;
  } finally {
    if (pendingDefaultCmykIccLoad === loading) pendingDefaultCmykIccLoad = undefined;
  }
};

type OriginalGroupInfo = {
  doc: PDFDocument;
  dict: PDFDict;
};

/**
 * Type guard checking whether a looked-up PDF object is a transparency `/Group` dict.
 *
 * @param value - Looked-up PDF object.
 * @returns True when `value` is a `PDFDict` with `/S /Transparency`.
 * @throws This function does not throw.
 */
const isTransparencyGroupDict = (value: unknown): value is PDFDict =>
  value instanceof PDFDict && value.lookup(PDFName.of('S')) === PDFName.of('Transparency');

/**
 * Resolves the first page's transparency `/Group` dictionary when present.
 *
 * @param doc - Loaded PDF document.
 * @returns Transparency group dictionary, or `undefined`.
 * @throws This function does not throw.
 */
const getFirstPageTransparencyGroup = (doc: PDFDocument): PDFDict | undefined => {
  const raw = doc.getPages()[0]?.node.get(PDFName.of('Group'));
  if (raw === undefined) return undefined;
  const looked = doc.context.lookup(raw);
  return isTransparencyGroupDict(looked) ? looked : undefined;
};

/**
 * Removes unused `/ICCBased` entries from a page's `/Resources /ColorSpace`
 * dictionary on a Ghostscript-normalized PDF/X-1a artwork page so orphaned
 * profiles (e.g. GS 10.08.1 leaving a 557 KB `/ICCBased` resource after
 * rewriting `/Group /CS` to `/DeviceCMYK`) do not trip `R-X1A-CS-ALLOW`.
 *
 * Conservatively keeps any name referenced by content streams (`cs`/`CS` and
 * inline images), transparency `/Group /CS`, XObjects, Shadings, or Patterns.
 *
 * @param doc - Loaded normalized artwork PDF document.
 * @returns Number of unused `/ICCBased` resource entries removed.
 * @throws This function does not throw.
 */
const stripUnusedIccColorSpaces = (doc: PDFDocument): number => {
  const page = doc.getPages()[0];
  if (page === undefined) return 0;
  const resources = page.node.lookup(PDFName.of('Resources'));
  if (!(resources instanceof PDFDict)) return 0;
  const csDict = resources.lookup(PDFName.of('ColorSpace'));
  if (!(csDict instanceof PDFDict)) return 0;

  const iccKeys: PDFName[] = [];
  for (const key of csDict.keys()) {
    const value = csDict.lookup(key);
    if (
      value instanceof PDFArray
      && value.size() >= ICC_BASED_ARRAY_MIN_SIZE
      && value.lookup(0) === PDFName.of('ICCBased')
    ) {
      iccKeys.push(key);
    }
  }
  if (iccKeys.length === 0) return 0;

  const usedNames = new Set<string>();
  const recordCsValue = (val: unknown): void => {
    const resolved = val instanceof PDFRef ? doc.context.lookup(val) : val;
    if (resolved instanceof PDFName) {
      usedNames.add(resolved.decodeText());
      return;
    }
    if (resolved instanceof PDFArray) {
      for (let i = 1; i < resolved.size(); i++) {
        recordCsValue(resolved.get(i));
      }
    }
  };
  const scanContentStream = (stream: unknown): void => {
    const resolved = stream instanceof PDFRef ? doc.context.lookup(stream) : stream;
    if (!(resolved instanceof PDFRawStream)) return;
    let bytes: Uint8Array;
    try {
      bytes = decodePdfRawStreamBounded(resolved);
    } catch {
      // Conservative: if a content stream cannot be decoded, preserve all CS entries.
      for (const key of iccKeys) usedNames.add(key.decodeText());
      return;
    }
    try {
      const ops = readContentOperations(Buffer.from(bytes));
      for (const op of ops) {
        if (op.kind === 'operator' && (op.name === 'cs' || op.name === 'CS')) {
          const nameOp = op.operands[0];
          if (nameOp?.kind === 'name') usedNames.add(nameOp.value);
        } else if (op.kind === 'inlineImage') {
          const csOp = op.dict.get('CS') ?? op.dict.get('ColorSpace');
          if (csOp?.kind === 'name') usedNames.add(csOp.value);
          else if (csOp?.kind === 'array') {
            for (const item of csOp.items) {
              if (item.kind === 'name') usedNames.add(item.value);
            }
          }
        }
      }
    } catch {
      for (const key of iccKeys) usedNames.add(key.decodeText());
    }
  };
  const seenDicts = new Set<object>();
  const scanResourcesAndStreams = (resDict: PDFDict): void => {
    if (seenDicts.has(resDict)) return;
    seenDicts.add(resDict);
    const xobjs = resDict.lookup(PDFName.of('XObject'));
    if (xobjs instanceof PDFDict) {
      for (const k of xobjs.keys()) {
        const xobj = xobjs.lookup(k);
        if (!(xobj instanceof PDFRawStream)) continue;
        const subtype = xobj.dict.lookup(PDFName.of('Subtype'));
        if (subtype === PDFName.of('Image')) {
          recordCsValue(xobj.dict.get(PDFName.of('ColorSpace')));
        } else if (subtype === PDFName.of('Form')) {
          const group = xobj.dict.lookup(PDFName.of('Group'));
          if (group instanceof PDFDict) recordCsValue(group.get(PDFName.of('CS')));
          scanContentStream(xobj);
          const childRes = xobj.dict.lookup(PDFName.of('Resources'));
          if (childRes instanceof PDFDict) scanResourcesAndStreams(childRes);
        }
      }
    }
    const shadings = resDict.lookup(PDFName.of('Shading'));
    if (shadings instanceof PDFDict) {
      for (const k of shadings.keys()) {
        const sh = shadings.lookup(k);
        if (sh instanceof PDFDict) recordCsValue(sh.get(PDFName.of('ColorSpace')));
        else if (sh instanceof PDFRawStream) recordCsValue(sh.dict.get(PDFName.of('ColorSpace')));
      }
    }
    const patterns = resDict.lookup(PDFName.of('Pattern'));
    if (patterns instanceof PDFDict) {
      for (const k of patterns.keys()) {
        const pat = patterns.lookup(k);
        if (pat instanceof PDFRawStream) {
          const group = pat.dict.lookup(PDFName.of('Group'));
          if (group instanceof PDFDict) recordCsValue(group.get(PDFName.of('CS')));
          scanContentStream(pat);
          const childRes = pat.dict.lookup(PDFName.of('Resources'));
          if (childRes instanceof PDFDict) scanResourcesAndStreams(childRes);
        } else if (pat instanceof PDFDict) {
          const sh = pat.lookup(PDFName.of('Shading'));
          if (sh instanceof PDFDict) recordCsValue(sh.get(PDFName.of('ColorSpace')));
          else if (sh instanceof PDFRawStream) recordCsValue(sh.dict.get(PDFName.of('ColorSpace')));
        }
      }
    }
  };

  const pageGroup = page.node.lookup(PDFName.of('Group'));
  if (pageGroup instanceof PDFDict) recordCsValue(pageGroup.get(PDFName.of('CS')));
  const contents = page.node.get(PDFName.of('Contents'));
  const resolvedContents = contents instanceof PDFRef ? doc.context.lookup(contents) : contents;
  if (resolvedContents instanceof PDFRawStream) {
    scanContentStream(resolvedContents);
  } else if (resolvedContents instanceof PDFArray) {
    for (let i = 0; i < resolvedContents.size(); i++) {
      scanContentStream(resolvedContents.get(i));
    }
  }
  scanResourcesAndStreams(resources);

  let removed = 0;
  for (const key of iccKeys) {
    if (!usedNames.has(key.decodeText())) {
      csDict.delete(key);
      removed++;
    }
  }
  return removed;
};

/**
 * Classifies a transparency `/Group` `/CS` entry into a coarse colour-space
 * family for verifying Ghostscript did not drop or flip the blending space.
 *
 * For `/ICCBased` entries, decodes the ICC profile stream and inspects header
 * bytes 16–19 via {@link inspectIccProfile} so 3-channel `'Lab '` and `'RGB '`
 * profiles are never conflated. Decode or ICC-validation failures propagate
 * with `Pdfx4Artwork` context instead of falling back silently.
 *
 * @param doc - Owning `PDFDocument`.
 * @param raw - Direct or indirect `/CS` entry.
 * @param inputPath - Source artwork path for error messages.
 * @returns Family tag (`'CMYK'`, `'Gray'`, `'RGB'`, `'Lab'`, or `'Unknown'`), or `undefined`.
 * @throws {Error} When an `/ICCBased` stream cannot be decoded or contains an invalid ICC profile.
 */
type GroupColorSpaceFamily = 'CMYK' | 'Gray' | 'RGB' | 'Lab' | 'Unknown';

const classifyGroupColorSpace = (
  doc: PDFDocument,
  raw: unknown,
  inputPath: string,
  errorPrefix = 'Pdfx4Artwork',
): GroupColorSpaceFamily | undefined => {
  if (raw === undefined || raw === null) return undefined;
  const resolved = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
  if (resolved === PDFName.of('DeviceCMYK')) return 'CMYK';
  if (resolved === PDFName.of('DeviceGray')) return 'Gray';
  if (resolved === PDFName.of('DeviceRGB')) return 'RGB';
  if (
    resolved instanceof PDFArray
    && resolved.size() >= ICC_BASED_ARRAY_MIN_SIZE
    && resolved.lookup(0) === PDFName.of('ICCBased')
  ) {
    const stream = resolved.lookup(1);
    if (stream instanceof PDFRawStream) {
      let iccBytes: Uint8Array;
      let info: ReturnType<typeof inspectIccProfile>;
      try {
        iccBytes = decodePdfRawStreamBounded(stream);
        info = inspectIccProfile(iccBytes);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `${errorPrefix}: failed to inspect transparency /Group /ICCBased profile for ${inputPath}: ${detail}`,
          { cause: error },
        );
      }
      if (info.colorSpace === 'CMYK') return 'CMYK';
      if (info.colorSpace === 'GRAY') return 'Gray';
      if (info.colorSpace === 'RGB ') return 'RGB';
      if (info.colorSpace === 'Lab ') return 'Lab';
    }
  }
  return 'Unknown';
};

/**
 * Collects all indirect `PDFRef` strings referenced by at least one other
 * indirect object in `doc` (ignoring self-references).
 *
 * Performs a single DFS traversal per indirect owner so orphan cleanup stays
 * linear in the document graph size.
 *
 * @param doc - Target `PDFDocument`.
 * @returns Set of referenced `PDFRef` string keys.
 * @throws This function does not throw.
 */
const collectReferencedRefs = (doc: PDFDocument): Set<string> => {
  const referenced = new Set<string>();
  const collect = (node: unknown, ownerKey: string, seen: Set<object>): void => {
    if (node instanceof PDFRef) {
      const refKey = node.toString();
      if (refKey !== ownerKey) referenced.add(refKey);
      return;
    }
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node instanceof PDFArray) {
      for (let i = 0; i < node.size(); i++) {
        collect(node.get(i), ownerKey, seen);
      }
      return;
    }
    if (node instanceof PDFDict) {
      for (const key of node.keys()) {
        collect(node.get(key), ownerKey, seen);
      }
      return;
    }
    if (node instanceof PDFStream) {
      collect(node.dict, ownerKey, seen);
    }
  };
  for (const [ownerRef, obj] of doc.context.enumerateIndirectObjects()) {
    collect(obj, ownerRef.toString(), new Set());
  }
  return referenced;
};

/**
 * Produces a deterministic canonical string for a PDF object (resolving indirect
 * references with a cycle guard) so `/ICCBased` dictionary entries such as
 * `/Alternate` and `/DecodeParms` can be compared structurally.
 *
 * @param doc - Owning `PDFDocument`.
 * @param raw - Direct or indirect PDF object.
 * @param seen - Active indirect reference strings for cycle protection.
 * @returns Canonical serialization string.
 * @throws This function does not throw.
 */
const canonicalizePdfObject = (
  doc: PDFDocument,
  raw: unknown,
  seen: Set<string> = new Set(),
): string => {
  if (raw === undefined) return 'undefined';
  if (raw instanceof PDFRef) {
    const key = raw.toString();
    if (seen.has(key)) return `ref-cycle:${key}`;
    seen.add(key);
    try {
      return canonicalizePdfObject(doc, doc.context.lookup(raw), seen);
    } finally {
      seen.delete(key);
    }
  }
  if (raw instanceof PDFArray) {
    const parts: string[] = [];
    for (let i = 0; i < raw.size(); i++) {
      const encoded = canonicalizePdfObject(doc, raw.get(i), seen);
      parts.push(`${encoded.length}:${encoded}`);
    }
    return `[${parts.join('')}]`;
  }
  if (raw instanceof PDFDict) {
    const entries = raw.keys()
      .map((k) => {
        const keyStr = k.toString();
        const valStr = canonicalizePdfObject(doc, raw.get(k), seen);
        return [keyStr, valStr] as const;
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${k.length}:${k}${v.length}:${v}`).join('')}}`;
  }
  if (raw instanceof PDFRawStream) {
    const dictKey = canonicalizePdfObject(doc, raw.dict, seen);
    const digest = createHash('sha256').update(raw.contents).digest('hex');
    return `stream(${dictKey},len=${raw.contents.length},sha256=${digest})`;
  }
  return String(raw);
};

/**
 * Checks whether two `/ICCBased` raw streams share identical raw bytes and
 * canonical `/N`, `/Filter`, `/DecodeParms`, `/Alternate`, and `/Range` entries.
 *
 * @param srcDoc - Source document owning `srcStream`.
 * @param srcStream - Source `/ICCBased` raw stream.
 * @param targetDoc - Target document owning `candidate`.
 * @param candidate - Candidate `/ICCBased` raw stream in `targetDoc`.
 * @returns True when bytes and compared dictionary entries match.
 * @throws This function does not throw.
 */
const isMatchingIccStream = (
  srcDoc: PDFDocument,
  srcStream: PDFRawStream,
  targetDoc: PDFDocument,
  candidate: PDFRawStream,
): boolean => {
  if (candidate.contents.length !== srcStream.contents.length) return false;
  for (const key of ICC_STREAM_COMPARE_KEYS) {
    const name = PDFName.of(key);
    const srcVal = canonicalizePdfObject(srcDoc, srcStream.dict.get(name));
    const candVal = canonicalizePdfObject(targetDoc, candidate.dict.get(name));
    if (srcVal !== candVal) return false;
  }
  return Buffer.from(candidate.contents).equals(Buffer.from(srcStream.contents));
};

/**
 * Copies a page transparency `/Group` dictionary onto an embedded Form stream,
 * reusing any already-embedded `/ICCBased` stream with identical raw bytes and
 * metadata so `embedPages` + `PDFObjectCopier` do not duplicate ICC streams.
 * Deletes any orphaned copied ICC stream when redirecting `/CS` to an existing match.
 *
 * @param srcDoc - Source artwork PDF document.
 * @param targetDoc - Target snippet PDF document.
 * @param sourceGroupRef - Original page `/Group` entry (direct dict or indirect ref).
 * @param formStream - Embedded Form XObject stream inside `targetDoc`.
 * @param inputPath - Source file path for error messages.
 * @param origGroup - Optional original `.pdf` transparency `/Group` info used to
 *   restore `/I` and `/K` values overwritten or dropped by Ghostscript.
 * @returns Nothing.
 * @throws {Error} Propagates `pdf-lib` copy/lookup errors if the PDF graph is malformed.
 */
const copyTransparencyGroup = (
  srcDoc: PDFDocument,
  targetDoc: PDFDocument,
  sourceGroupRef: PDFRef | PDFDict,
  formStream: PDFStream,
  inputPath: string,
  origGroup?: OriginalGroupInfo,
  errorPrefix = 'Pdfx4Artwork',
  targetColorSpace?: 'CMYK' | 'Gray' | 'RGB',
): void => {
  const lookedUpGroup = srcDoc.context.lookup(sourceGroupRef);
  if (!isTransparencyGroupDict(lookedUpGroup)) return;

  const copier = PDFObjectCopier.for(srcDoc.context, targetDoc.context);
  const copiedGroup = copier.copy(sourceGroupRef);
  const copiedGroupDict = targetDoc.context.lookup(copiedGroup);

  if (copiedGroupDict instanceof PDFDict && origGroup !== undefined) {
    const origCsRaw = origGroup.dict.get(PDFName.of('CS'));
    if (origCsRaw !== undefined) {
      const gsCsRaw = lookedUpGroup.get(PDFName.of('CS'));
      if (gsCsRaw === undefined) {
        throw new Error(`${errorPrefix}: Ghostscript dropped transparency /Group /CS for ${inputPath}`);
      }
      const origFamily = classifyGroupColorSpace(origGroup.doc, origCsRaw, inputPath, errorPrefix);
      const gsFamily = classifyGroupColorSpace(srcDoc, gsCsRaw, inputPath, errorPrefix);
      const expectedTargetFamily: GroupColorSpaceFamily | undefined = targetColorSpace === 'CMYK'
        ? 'CMYK'
        : targetColorSpace === 'Gray'
          ? 'Gray'
          : targetColorSpace === 'RGB'
            ? 'RGB'
            : undefined;
      if (
        origFamily !== gsFamily
        && !(expectedTargetFamily !== undefined && gsFamily === expectedTargetFamily && origFamily !== expectedTargetFamily)
      ) {
        throw new Error(
          `${errorPrefix}: Ghostscript altered transparency /Group /CS incompatibly for ${inputPath} (original=${origFamily}, normalized=${gsFamily})`,
        );
      }
    }
    // Ghostscript 10.x pdfwrite rewrites PDF page /Group /I to true and may drop /K.
    // Restore original /I and /K values via copier so non-isolated and knockout
    // groups composite accurately against the parent page CMYK backdrop.
    const origCopier = PDFObjectCopier.for(origGroup.doc.context, targetDoc.context);
    const origI = origGroup.dict.get(PDFName.of('I'));
    if (origI !== undefined) copiedGroupDict.set(PDFName.of('I'), origCopier.copy(origI));
    else copiedGroupDict.delete(PDFName.of('I'));
    const origK = origGroup.dict.get(PDFName.of('K'));
    if (origK !== undefined) copiedGroupDict.set(PDFName.of('K'), origCopier.copy(origK));
    else copiedGroupDict.delete(PDFName.of('K'));
  } else if (origGroup === undefined) {
    const gsCsRaw = lookedUpGroup.get(PDFName.of('CS'));
    if (gsCsRaw !== undefined) {
      const gsFamily = classifyGroupColorSpace(srcDoc, gsCsRaw, inputPath, errorPrefix);
      const expectedTargetFamily: GroupColorSpaceFamily | undefined = targetColorSpace === 'CMYK'
        ? 'CMYK'
        : targetColorSpace === 'Gray'
          ? 'Gray'
          : targetColorSpace === 'RGB'
            ? 'RGB'
            : undefined;
      if (expectedTargetFamily !== undefined) {
        if (gsFamily !== expectedTargetFamily) {
          throw new Error(
            `${errorPrefix}: normalized EPS transparency /Group /CS is ${gsFamily ?? 'Unknown'} for ${inputPath} (expected ${expectedTargetFamily} for targetColorSpace ${targetColorSpace ?? 'Unknown'})`,
          );
        }
      } else if (gsFamily === 'RGB') {
        throw new Error(
          `${errorPrefix}: normalized EPS transparency /Group /CS is RGB for ${inputPath}`,
        );
      }
    }
  }

  const srcCsRaw = lookedUpGroup.get(PDFName.of('CS'));
  const srcCs = srcCsRaw !== undefined ? srcDoc.context.lookup(srcCsRaw) : undefined;
  if (
    copiedGroupDict instanceof PDFDict
    && srcCs instanceof PDFArray
    && srcCs.size() >= ICC_BASED_ARRAY_MIN_SIZE
    && srcCs.lookup(0) === PDFName.of('ICCBased')
  ) {
    const srcStream = srcCs.lookup(1);
    if (srcStream instanceof PDFRawStream) {
      const targetMatch = findMatchingRawStreamRef(srcDoc, targetDoc, srcStream, copiedGroupDict);
      if (targetMatch !== undefined) {
        const copiedCs = copiedGroupDict.get(PDFName.of('CS'));
        const copiedCsRef = copiedCs instanceof PDFRef ? copiedCs : undefined;
        const copiedCsArray = copiedCs !== undefined ? targetDoc.context.lookup(copiedCs) : undefined;
        const copiedStreamRef = copiedCsArray instanceof PDFArray && copiedCsArray.size() >= ICC_BASED_ARRAY_MIN_SIZE
          ? copiedCsArray.get(1)
          : undefined;
        copiedGroupDict.set(PDFName.of('CS'), targetDoc.context.obj([PDFName.of('ICCBased'), targetMatch]));
        let deletedCsRef = false;
        if (copiedCsRef !== undefined && !collectReferencedRefs(targetDoc).has(copiedCsRef.toString())) {
          targetDoc.context.delete(copiedCsRef);
          deletedCsRef = true;
        }
        if (
          (copiedCsRef === undefined || deletedCsRef)
          && copiedStreamRef instanceof PDFRef
          && copiedStreamRef.toString() !== targetMatch.toString()
          && !collectReferencedRefs(targetDoc).has(copiedStreamRef.toString())
        ) {
          targetDoc.context.delete(copiedStreamRef);
        }
        logger.debug('Reused existing embedded ICC stream for transparency /Group', { inputPath });
      }
    }
  }

  formStream.dict.set(PDFName.of('Group'), copiedGroup);
};

/**
 * Collects indirect `PDFRef`s that are referenced as the profile stream of an
 * `/ICCBased` colour space array anywhere inside `doc`.
 *
 * @param doc - Document to scan.
 * @returns Set of candidate `/ICCBased` stream reference strings.
 * @throws This function does not throw.
 */
const collectIccBasedStreamRefs = (doc: PDFDocument): Set<string> => {
  const refs = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node instanceof PDFArray) {
      if (node.size() >= ICC_BASED_ARRAY_MIN_SIZE && node.lookup(0) === PDFName.of('ICCBased')) {
        const ref = node.get(1);
        if (ref instanceof PDFRef) refs.add(ref.toString());
      }
      for (let i = 0; i < node.size(); i++) visit(node.get(i));
      return;
    }
    if (node instanceof PDFDict) {
      for (const key of node.keys()) visit(node.get(key));
      return;
    }
    if (node instanceof PDFStream) visit(node.dict);
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    visit(obj);
  }
  return refs;
};

/**
 * Looks for an already-embedded `/ICCBased` `PDFRawStream` in `targetDoc` with
 * identical raw contents and canonical `/N`, `/Filter`, `/DecodeParms`,
 * `/Alternate`, and `/Range` entries (excluding the newly copied group's own
 * stream).
 *
 * @param srcDoc - Source artwork document owning `srcStream`.
 * @param targetDoc - Target snippet document.
 * @param srcStream - Source `/ICCBased` raw stream.
 * @param excludeGroupDict - Newly copied group dict whose own copy must be ignored.
 * @returns Matching existing `PDFRef` or `undefined`.
 * @throws This function does not throw.
 */
const findMatchingRawStreamRef = (
  srcDoc: PDFDocument,
  targetDoc: PDFDocument,
  srcStream: PDFRawStream,
  excludeGroupDict: PDFDict,
): PDFRef | undefined => {
  const copiedCs = excludeGroupDict.get(PDFName.of('CS'));
  const copiedCsArray = copiedCs !== undefined ? targetDoc.context.lookup(copiedCs) : undefined;
  const copiedStreamRef = copiedCsArray instanceof PDFArray && copiedCsArray.size() >= ICC_BASED_ARRAY_MIN_SIZE
    ? copiedCsArray.get(1)
    : undefined;
  const iccRefs = collectIccBasedStreamRefs(targetDoc);
  const referencedRefs = collectReferencedRefs(targetDoc);

  let fallbackUnreferenced: PDFRef | undefined;
  for (const [ref, obj] of targetDoc.context.enumerateIndirectObjects()) {
    const refKey = ref.toString();
    if (!iccRefs.has(refKey)) continue;
    if (copiedStreamRef instanceof PDFRef && refKey === copiedStreamRef.toString()) continue;
    if (!(obj instanceof PDFRawStream)) continue;
    if (!isMatchingIccStream(srcDoc, srcStream, targetDoc, obj)) continue;
    if (referencedRefs.has(refKey)) {
      return ref;
    }
    fallbackUnreferenced ??= ref;
  }
  return fallbackUnreferenced;
};

type SnippetInput = {
  pageWidthMm: number;
  pageHeightMm: number;
  imageX: number;
  imageY: number;
  imageWidth: number;
  imageHeight: number;
  flipX?: boolean;
  flipY?: boolean;
  rotation?: number;
};

type SnippetOptions = {
  /**
   * When `true`, skip clip-path and mask-channel extraction entirely.
   * The image is embedded in the PDF without any clipping path applied.
   *
   * @default false
   */
  skipPathExtraction?: boolean;
  /**
   * When `true`, reject non-PDF legacy `.ai` artwork files with
   * `R-ARTWORK-LEGACY-AI` instead of bypassing the AD-7 RGB probe.
   *
   * @default false
   */
  rejectLegacyAi?: boolean;
  /**
   * PDF/X-4 artwork conversion and lint options. `pdfx4.profile` selects the
   * normalisation profile (`'pdfx4'` default or `'pdfx1a'`) and flows through
   * to `convertImageToPdf`/`buildGhostscriptPdfx4Args`.
   */
  artwork?: { pdfx4: Pdfx4ArtworkOptions };
  /**
   * Document-wide ink plan applied to the normalized artwork PDF before lint
   * and embedding (DTP external-artwork spot-colour consistency, aliasing, and
   * per-spot process conversion). When absent, the existing byte-for-byte flow
   * is preserved.
   */
  inkPlan?: ResolvedInkPlan;
  /**
   * DTP spot colourization of grayscale 8-bit / 1-bit bitmap sources. When
   * provided, an eligible source is embedded as a native `/Separation` (or
   * `/DeviceN` / `/DeviceCMYK`) Image XObject with `/Decode` tint scaling and
   * optional `/SMask`, instead of the ImageMagick `/DeviceGray` conversion.
   * Requires {@link SnippetOptions.inkPlan} to resolve the spec.
   */
  colorizeColorSpec?: PrintColorSpec;
  /** Target PDF/X profile for emitted spot colour-space attributes. */
  profile?: 'pdfx4' | 'pdfx1a';
  /**
   * Explicit acknowledgement that a PDF/X-1a colourized alpha snippet will be
   * flattened by the downstream `flattenPdf` stage. Defaults to false so a
   * standalone PDF/X-1a snippet with an `/SMask` fails closed.
   */
  allowDeferredX1aFlatten?: boolean;
};

const MAX_IMAGE_ALTERNATE_LOOKUP_DEPTH = 16;

/**
 * Resolves a chain of indirect `PDFRef` objects up to a bounded depth with
 * cycle protection.
 *
 * @param context - PDF object context used for dereferencing.
 * @param raw - Direct object or indirect reference chain head.
 * @returns Resolved object, or the unresolved value when the chain exceeds the depth limit or cycles.
 * @throws This function does not throw.
 */
const lookupDeep = (context: PDFDocument['context'], raw: unknown): unknown => {
  let current: unknown = raw;
  const seen = new Set<string>();
  for (let depth = 0; depth < MAX_IMAGE_ALTERNATE_LOOKUP_DEPTH && current instanceof PDFRef; depth++) {
    const key = current.toString();
    if (seen.has(key)) return undefined;
    seen.add(key);
    current = context.lookup(current);
  }
  return current instanceof PDFRef ? undefined : current;
};

const PDF_NAME_METADATA = PDFName.of('Metadata');
const PDF_NAME_TYPE = PDFName.of('Type');

/**
 * Removes object-level `/Metadata` entries and reclaims orphaned
 * `/Type /Metadata` stream objects from a normalized artwork or snippet
 * document so compressed third-party XMP streams (ISO 15930-7 §6.10.1)
 * cannot leak into press-ready PDF/X output.
 *
 * @param doc - Target `PDFDocument` to sanitize in place.
 * @returns Number of `/Metadata` dictionary entries and orphaned metadata streams removed.
 * @throws This function does not throw.
 */
export const stripObjectMetadataStreams = (doc: PDFDocument): number => {
  let removed = 0;
  const candidateMetadataRefs = new Set<string>();
  const seen = new Set<object>();
  const stripNode = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    if (node instanceof PDFStream) {
      seen.add(node);
      stripNode(node.dict);
      return;
    }
    if (node instanceof PDFDict) {
      seen.add(node);
      const metaRaw = node.get(PDF_NAME_METADATA);
      if (metaRaw !== undefined) {
        if (metaRaw instanceof PDFRef) candidateMetadataRefs.add(metaRaw.toString());
        node.delete(PDF_NAME_METADATA);
        removed += 1;
      }
      for (const key of node.keys()) {
        stripNode(node.get(key));
      }
      return;
    }
    if (node instanceof PDFArray) {
      seen.add(node);
      for (let i = 0; i < node.size(); i++) stripNode(node.get(i));
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    stripNode(obj);
  }
  let reclaimedAny = true;
  while (reclaimedAny) {
    reclaimedAny = false;
    const referencedRefs = collectReferencedRefs(doc);
    for (const [ref, obj] of [...doc.context.enumerateIndirectObjects()]) {
      const refKey = ref.toString();
      if (referencedRefs.has(refKey)) continue;
      const typeValue = obj instanceof PDFStream ? obj.dict.lookup(PDF_NAME_TYPE) : undefined;
      const isOrphanMetadataStream = typeValue instanceof PDFName && typeValue.decodeText() === 'Metadata';
      if (candidateMetadataRefs.has(refKey) || isOrphanMetadataStream) {
        doc.context.delete(ref);
        removed += 1;
        reclaimedAny = true;
      }
    }
  }
  return removed;
};

/**
 * Removes `/DefaultForPrinting true` from every Image XObject `/Alternates`
 * entry so the embedded overlay never claims an alternate should be printed
 * in place of the primary image (ISO 15930-7 §6.16).
 *
 * @param doc - Source artwork document about to be embedded into a PDF/X-4 snippet.
 * @returns Number of `/DefaultForPrinting` entries removed.
 * @throws This function does not throw.
 */
export const normalizeImageAlternatesForPdfx4 = (doc: PDFDocument): number => {
  let removed = 0;
  const context = doc.context;
  const seenAlternates = new Set<PDFArray>();
  const normalizeAlternatesArray = (raw: unknown): void => {
    const resolved = lookupDeep(context, raw);
    if (!(resolved instanceof PDFArray) || seenAlternates.has(resolved)) return;
    seenAlternates.add(resolved);
    for (let i = 0; i < resolved.size(); i++) {
      const entryRaw = resolved.get(i);
      const entry = lookupDeep(context, entryRaw);
      if (!(entry instanceof PDFDict)) continue;
      const dfpRaw = entry.get(PDFName.of('DefaultForPrinting'));
      if (dfpRaw === undefined) continue;
      const dfp = lookupDeep(context, dfpRaw);
      if (dfp instanceof PDFBool && dfp.asBoolean() === true) {
        entry.delete(PDFName.of('DefaultForPrinting'));
        removed += 1;
      }
    }
  };
  for (const [, obj] of context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : undefined;
    if (dict === undefined) continue;
    const subtype = dict.lookup(PDFName.of('Subtype'));
    if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Image') continue;
    const alternates = dict.get(PDFName.of('Alternates'));
    if (alternates !== undefined) normalizeAlternatesArray(alternates);
  }
  return removed;
};

const PDF_NAME_RESOURCES = PDFName.of('Resources');
const PDF_NAME_PARENT = PDFName.of('Parent');
const PDF_NAME_EXTGSTATE = PDFName.of('ExtGState');
const PDF_NAME_XOBJECT = PDFName.of('XObject');
const PDF_NAME_PATTERN = PDFName.of('Pattern');
const PDF_NAME_CA = PDFName.of('ca');
const PDF_NAME_CA_UPPER = PDFName.of('CA');
const PDF_NAME_BM = PDFName.of('BM');
const PDF_NAME_SMASK = PDFName.of('SMask');
const PDF_NAME_GROUP = PDFName.of('Group');
const PDF_NAME_SUBTYPE = PDFName.of('Subtype');
const PDF_NAME_PATTERNTYPE = PDFName.of('PatternType');

const lookupInheritedPageResources = (
  pageNode: PDFDict,
  context: PDFDocument['context'],
): PDFDict | undefined => {
  const visited = new Set<PDFDict>();
  let current: PDFDict | undefined = pageNode;
  while (current !== undefined && !visited.has(current)) {
    visited.add(current);
    const resourcesRaw = current.get(PDF_NAME_RESOURCES);
    if (resourcesRaw !== undefined) {
      const resources = context.lookupMaybe(resourcesRaw, PDFDict);
      if (resources !== undefined) return resources;
    }
    const parentRaw: ReturnType<PDFDict['get']> = current.get(PDF_NAME_PARENT);
    if (parentRaw === undefined) break;
    const parent: unknown = context.lookup(parentRaw);
    current = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
};

const isOpaqueBlendMode = (
  value: unknown,
  context: PDFDocument['context'],
): boolean => {
  if (value instanceof PDFName) {
    const mode = value.decodeText();
    return mode === 'Normal' || mode === 'Compatible';
  }
  if (value instanceof PDFArray) {
    for (let i = 0; i < value.size(); i++) {
      const item = context.lookup(value.get(i));
      if (!(item instanceof PDFName)) return false;
      const mode = item.decodeText();
      if (mode !== 'Normal' && mode !== 'Compatible') return false;
    }
    return value.size() > 0;
  }
  return false;
};

const isResourcesDictOpaque = (
  resources: PDFDict,
  context: PDFDocument['context'],
  visited: Set<string>,
): boolean => {
  const extGStateRaw = resources.get(PDF_NAME_EXTGSTATE);
  if (extGStateRaw !== undefined) {
    const extGState = context.lookupMaybe(extGStateRaw, PDFDict);
    if (extGState === undefined) return false;
    for (const [, value] of extGState.entries()) {
      const gs = context.lookup(value);
      if (!(gs instanceof PDFDict)) return false;
      const ca = gs.lookup(PDF_NAME_CA);
      if (ca !== undefined) {
        if (!(ca instanceof PDFNumber)) return false;
        if (ca.asNumber() < 1) return false;
      }
      const caUpper = gs.lookup(PDF_NAME_CA_UPPER);
      if (caUpper !== undefined) {
        if (!(caUpper instanceof PDFNumber)) return false;
        if (caUpper.asNumber() < 1) return false;
      }
      const bm = gs.lookup(PDF_NAME_BM);
      if (bm !== undefined && !isOpaqueBlendMode(bm, context)) return false;
      const smask = gs.lookup(PDF_NAME_SMASK);
      if (smask !== undefined && !(smask instanceof PDFName && smask.decodeText() === 'None')) {
        return false;
      }
    }
  }

  const xObjectRaw = resources.get(PDF_NAME_XOBJECT);
  if (xObjectRaw !== undefined) {
    const xObjects = context.lookupMaybe(xObjectRaw, PDFDict);
    if (xObjects === undefined) return false;
    for (const [, value] of xObjects.entries()) {
      if (value instanceof PDFRef) {
        const key = value.toString();
        if (visited.has(key)) continue;
        visited.add(key);
      }
      const xobj = context.lookup(value);
      if (!(xobj instanceof PDFStream)) return false;
      if (xobj.dict.get(PDF_NAME_SMASK) !== undefined) return false;
      if (xobj.dict.get(PDF_NAME_GROUP) !== undefined) return false;
      const subtype = xobj.dict.lookup(PDF_NAME_SUBTYPE);
      if (subtype instanceof PDFName && subtype.decodeText() === 'Form') {
        const subResourcesRaw = xobj.dict.get(PDF_NAME_RESOURCES);
        if (subResourcesRaw !== undefined) {
          const subResources = context.lookupMaybe(subResourcesRaw, PDFDict);
          if (subResources === undefined) return false;
          if (!isResourcesDictOpaque(subResources, context, visited)) return false;
        }
      }
    }
  }

  const patternRaw = resources.get(PDF_NAME_PATTERN);
  if (patternRaw !== undefined) {
    const patterns = context.lookupMaybe(patternRaw, PDFDict);
    if (patterns === undefined) return false;
    for (const [, value] of patterns.entries()) {
      if (value instanceof PDFRef) {
        const key = value.toString();
        if (visited.has(key)) continue;
        visited.add(key);
      }
      const pattern = context.lookup(value);
      if (pattern instanceof PDFDict) continue;
      if (!(pattern instanceof PDFStream)) return false;
      const patternType = pattern.dict.lookup(PDF_NAME_PATTERNTYPE);
      const isTilingPattern = patternType === undefined
        || (patternType instanceof PDFNumber && patternType.asNumber() === 1);
      if (!isTilingPattern) continue;
      const subResourcesRaw = pattern.dict.get(PDF_NAME_RESOURCES);
      if (subResourcesRaw !== undefined) {
        const subResources = context.lookupMaybe(subResourcesRaw, PDFDict);
        if (subResources === undefined) return false;
        if (!isResourcesDictOpaque(subResources, context, visited)) return false;
      }
    }
  }

  return true;
};

/**
 * Checks whether the first page of a source PDF contains no transparency
 * operators/resources (alpha < 1, non-Normal blend mode, ExtGState/Image SMask,
 * or Form `/Group`), recursing into nested Form/Pattern resources and inherited
 * `/Resources`. Used when Ghostscript optimizes away a redundant page `/Group`
 * dictionary on an opaque page.
 *
 * @param origDoc - Original source PDF document.
 * @returns True when the first page appears fully opaque.
 * @throws This function does not throw.
 */
export const isOpaquePageWithoutTransparency = (origDoc: PDFDocument): boolean => {
  const page = origDoc.getPages()[0];
  if (page === undefined) return false;
  const resources = lookupInheritedPageResources(page.node, origDoc.context);
  if (resources === undefined) return true;
  return isResourcesDictOpaque(resources, origDoc.context, new Set<string>());
};

/* ------------------------------------------------------------------ */
/* Grayscale / 1-bit spot colourization (WU-SC03-08)                   */
/* ------------------------------------------------------------------ */

/** Spot-raster container extensions eligible for exact `parseSpotRaster` detection. */
const SPOT_RASTER_EXTENSIONS: ReadonlySet<string> = new Set(['.psd', '.psb', '.tif', '.tiff']);

/** Maximum PDF sample value for a colourised bit depth (1 → 1, 8 → 255). */
const COLORIZE_MAX_SAMPLE = (bitsPerComponent: 1 | 8): number =>
  bitsPerComponent === 8 ? 0xff : 1;

/** Clamps a finite tint percentage into `[0, 100]`; non-finite values become `0`. */
const clampColorizeTint = (tint: number): number =>
  Number.isFinite(tint) ? Math.max(0, Math.min(100, tint)) : 0;

/** Executes `magick` capturing binary stdout into a byte array. */
const execMagickBinary = (args: readonly string[]): Promise<Uint8Array> =>
  new Promise<Uint8Array>((resolve, reject) => {
    execFile(
      'magick',
      [...args],
      { ...IMAGING_EXEC_OPTIONS, encoding: 'buffer' },
      (error, stdout) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(new Uint8Array(stdout));
      },
    );
  });

/**
 * A grayscale / 1-bit bitmap source eligible for spot colourization.
 *
 * `density` is the tone plane in PDF density polarity (0 = white, max = black),
 * matching the `planes[0]` contract of {@link ParsedSpotRaster}.
 */
type ColorizeSource = {
  width: number;
  height: number;
  bitsPerComponent: 1 | 8;
  density: Uint8Array;
  alpha?: ParsedAlphaChannel;
};

/**
 * Selects the alpha channel used as the image `/SMask`: the transparency
 * channel when present, otherwise the first alpha channel.
 *
 * @param alphaChannels - Parsed alpha channels.
 * @returns The selected alpha channel, or `undefined` when there are none.
 * @throws This function does not throw.
 */
const selectColorizeAlpha = (
  alphaChannels: readonly ParsedAlphaChannel[],
): ParsedAlphaChannel | undefined => {
  if (alphaChannels.length === 0) return undefined;
  return alphaChannels.find((alpha) => alpha.isTransparency) ?? alphaChannels[0];
};

/**
 * Packs per-pixel 0/1 sample bits MSB-first with each row padded to a byte
 * boundary (PDF 1-bit image sample encoding).
 *
 * @param samples - Per-pixel bit samples (`0` or `1`), length = rowWidth × rows.
 * @param rowWidth - Number of samples (bits) per row.
 * @returns Packed bytes (`ceil(rowWidth / 8) × rows`).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * packSampleBits(Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 1, 0), 8); // [0x81, 0x00]
 * ```
 */
const packSampleBits = (samples: Uint8Array, rowWidth: number): Uint8Array => {
  const rowBytes = Math.ceil(rowWidth / 8);
  const rows = samples.length / rowWidth;
  const out = new Uint8Array(rowBytes * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < rowWidth; col += 1) {
      const sample = samples[row * rowWidth + col] as number;
      if (sample !== 0) {
        (out[row * rowBytes + (col >> 3)] as number) |= 1 << (7 - (col & 7));
      }
    }
  }
  return out;
};

/**
 * Builds PDF single-channel sample bytes (0 = black, max = white) from the
 * density plane for a `/Separation` or `/Separation /All` image.
 *
 * 8-bit samples are emitted one byte per pixel (`max - density`); 1-bit
 * samples are packed MSB-first per row.
 *
 * @param source - Colourised grayscale source.
 * @returns Single-channel PDF sample bytes.
 * @throws This function does not throw.
 */
const buildSingleChannelSamples = (source: ColorizeSource): Uint8Array => {
  if (source.bitsPerComponent === 8) {
    const out = new Uint8Array(source.density.length);
    for (let i = 0; i < source.density.length; i += 1) {
      out[i] = 0xff - (source.density[i] as number);
    }
    return out;
  }
  const bits = new Uint8Array(source.density.length);
  for (let i = 0; i < source.density.length; i += 1) {
    bits[i] = (1 - (source.density[i] as number)) as number;
  }
  return packSampleBits(bits, source.width);
};

/**
 * Builds interleaved `/DeviceN` sample bytes by duplicating the same PDF
 * sample value (0 = black, max = white) across every colourant channel.
 *
 * 8-bit samples are `channelCount` bytes per pixel; 1-bit samples are
 * `channelCount` bits per pixel (all identical), packed MSB-first per row.
 *
 * @param source - Colourised grayscale source.
 * @param channelCount - Number of `/DeviceN` colourant channels.
 * @returns Interleaved sample bytes.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * // 2 channels, black pixel (density 255) → [0, 0]; white (density 0) → [255, 255]
 * buildDeviceNSamples({ width: 2, height: 1, bitsPerComponent: 8, density: Uint8Array.of(255, 0) }, 2);
 * // → Uint8Array.of(0, 0, 255, 255)
 * ```
 */
const buildDeviceNSamples = (source: ColorizeSource, channelCount: number): Uint8Array => {
  const pixelCount = source.density.length;
  if (source.bitsPerComponent === 8) {
    const out = new Uint8Array(pixelCount * channelCount);
    for (let px = 0; px < pixelCount; px += 1) {
      const sample = 0xff - (source.density[px] as number);
      for (let c = 0; c < channelCount; c += 1) out[px * channelCount + c] = sample;
    }
    return out;
  }
  const bits = new Uint8Array(pixelCount * channelCount);
  for (let px = 0; px < pixelCount; px += 1) {
    const sample = (1 - (source.density[px] as number)) as number;
    for (let c = 0; c < channelCount; c += 1) bits[px * channelCount + c] = sample;
  }
  return packSampleBits(bits, source.width * channelCount);
};

/**
 * Builds a `/DeviceCMYK` Image XObject sample stream for a process-converted
 * colourised spot, scaling the source density against the resolved CMYK weights.
 *
 * 8-bit: `sample_k = round(density/max * cmyk_k)`; 1-bit: `sample_k = 1` when
 * `density * cmyk_k / 255 >= 0.5` else `0`. No `/Decode` is applied.
 *
 * @param source - Colourised grayscale source.
 * @param cmyk - Resolved CMYK weights (0..255 per channel).
 * @returns Interleaved 4-channel sample bytes.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * // Pure magenta (0,255,255,0); black pixel (density 255) → [0, 255, 255, 0]
 * buildCmykSamples({ width: 1, height: 1, bitsPerComponent: 8, density: Uint8Array.of(255) }, { c: 0, m: 255, y: 255, k: 0 });
 * ```
 */
const buildCmykSamples = (
  source: ColorizeSource,
  cmyk: { c: number; m: number; y: number; k: number },
): Uint8Array => {
  const channels = [cmyk.c, cmyk.m, cmyk.y, cmyk.k];
  const pixelCount = source.density.length;
  const max = COLORIZE_MAX_SAMPLE(source.bitsPerComponent);
  if (source.bitsPerComponent === 8) {
    const out = new Uint8Array(pixelCount * 4);
    for (let px = 0; px < pixelCount; px += 1) {
      const density = (source.density[px] as number) / max;
      for (let c = 0; c < 4; c += 1) {
        out[px * 4 + c] = Math.round(density * (channels[c] as number));
      }
    }
    return out;
  }
  const bits = new Uint8Array(pixelCount * 4);
  for (let px = 0; px < pixelCount; px += 1) {
    const density = source.density[px] as number;
    for (let c = 0; c < 4; c += 1) {
      bits[px * 4 + c] = density * (channels[c] as number) / 0xff >= 0.5 ? 1 : 0;
    }
  }
  return packSampleBits(bits, source.width * 4);
};

/** A built colourised Image XObject: sample bytes, colour space, and optional `/Decode`. */
type ColorizedImage = {
  sampleBytes: Uint8Array;
  colorSpace: PDFRef | PDFName;
  decode?: number[];
};

/** Standard `[Registration]` colour: all process channels at 100%. */
const REGISTRATION_CMYK = { c: 255, m: 255, y: 255, k: 255 };

/**
 * Builds the Image XObject colour space and sample stream for a resolved
 * colourisation colour, or returns `undefined` when the resolved tint is `0`
 * (no ink — the caller skips drawing the image).
 *
 * @param pdfDoc - Target snippet `PDFDocument`.
 * @param source - Colourised grayscale source.
 * @param resolved - Fully-resolved colourisation colour.
 * @param inkPlan - Document ink plan (printing order / solidities for `/DeviceN`).
 * @returns Built image (samples + colour space + `/Decode`), or `undefined` to skip.
 * @throws {Error} Propagates colour-space factory validation errors.
 */
const buildColorizedImage = (
  pdfDoc: PDFDocument,
  source: ColorizeSource,
  resolved: ResolvedPdfColor,
  inkPlan: ResolvedInkPlan,
  profile: 'pdfx4' | 'pdfx1a' = 'pdfx4',
): ColorizedImage | undefined => {
  const factory = createPdfColorSpaceFactory(pdfDoc, {
    printingOrder: inkPlan.printingOrder,
    solidities: inkPlan.solidities,
    profile,
  });

  switch (resolved.kind) {
    case 'separation': {
      const tint = clampColorizeTint(resolved.tint);
      if (tint <= 0) return undefined;
      return {
        sampleBytes: buildSingleChannelSamples(source),
        colorSpace: factory.getSeparationRef({
          spotName: resolved.spotName,
          alternate: resolved.alternate,
          ...(resolved.solidity !== undefined && { solidity: resolved.solidity }),
          ...(resolved.inkType !== undefined && { inkType: resolved.inkType }),
        }),
        decode: [tint / 100, 0],
      };
    }
    case 'registration': {
      const tint = clampColorizeTint(resolved.tint);
      if (tint <= 0) return undefined;
      return {
        sampleBytes: buildSingleChannelSamples(source),
        colorSpace: factory.getSeparationRef({
          spotName: 'All',
          alternate: { model: 'cmyk', cmyk: REGISTRATION_CMYK },
        }),
        decode: [tint / 100, 0],
      };
    }
    case 'devicen': {
      const colorants = resolved.colorants;
      if (colorants.every((colorant) => clampColorizeTint(colorant.tint) <= 0)) {
        return undefined;
      }
      const array = factory.getDeviceNArray({
        colorants: colorants.map((colorant) => ({
          name: colorant.name,
          type: colorant.type,
          ...(colorant.alternate !== undefined && { alternate: colorant.alternate }),
          ...(colorant.cmyk !== undefined && { cmyk: colorant.cmyk }),
          ...(colorant.solidity !== undefined && { solidity: colorant.solidity }),
          ...(colorant.inkType !== undefined && { inkType: colorant.inkType }),
        })),
        printingOrder: inkPlan.printingOrder,
        solidities: inkPlan.solidities,
      });
      return {
        sampleBytes: buildDeviceNSamples(source, colorants.length),
        colorSpace: pdfDoc.context.register(array),
        decode: colorants.flatMap((colorant) => [clampColorizeTint(colorant.tint) / 100, 0]),
      };
    }
    case 'cmyk':
      return {
        sampleBytes: buildCmykSamples(source, resolved.cmyk),
        colorSpace: PDFName.of('DeviceCMYK'),
      };
    case 'none':
    case 'paper':
      return undefined;
  }
};

/**
 * Detects whether a source is eligible for spot colourization and returns its
 * grayscale density plane, or `undefined` (with a warning logged) when the
 * source is colour/duotone or otherwise ineligible.
 *
 * `.psd`/`.psb`/`.tif`/`.tiff` use the exact `parseSpotRaster` parser; other
 * formats use ImageMagick grayscale detection and raw `gray:-` sample extraction.
 *
 * @param inputPath - Absolute path to the source image.
 * @param ext - Lower-cased file extension.
 * @returns {@link ColorizeSource} when eligible, else `undefined`.
 * @throws This function does not throw (parse/extract failures fall back to `undefined`).
 */
const detectColorizeSource = async (
  inputPath: string,
  ext: string,
  assumeSrgbForUntaggedRgb = false,
): Promise<ColorizeSource | undefined> => {
  if (SPOT_RASTER_EXTENSIONS.has(ext)) {
    let raster: ParsedSpotRaster;
    try {
      raster = await parseSpotRaster(inputPath, { assumeSrgbForUntaggedRgb });
    } catch (error) {
      logger.warn('Colorize skipped: failed to parse raster source', {
        inputPath,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
    if (raster.mode !== 'grayscale' || (raster.bitsPerComponent !== 8 && raster.bitsPerComponent !== 1)) {
      logger.warn('Colorize applies only to grayscale 8-bit / 1-bit bitmap sources', {
        inputPath,
        colorType: raster.mode,
        bitsPerComponent: raster.bitsPerComponent,
      });
      return undefined;
    }
    const density = raster.planes[0];
    if (!(density instanceof Uint8Array)) {
      logger.warn('Colorize skipped: grayscale density plane is not byte-aligned', { inputPath });
      return undefined;
    }
    const alpha = selectColorizeAlpha(raster.alphaChannels);
    return {
      width: raster.width,
      height: raster.height,
      bitsPerComponent: raster.bitsPerComponent,
      density,
      ...(alpha !== undefined && { alpha }),
    };
  }

  const meta = await getImageMetaExtended(inputPath);
  if (meta.colorType !== 'GRAY') {
    logger.warn('Colorize applies only to grayscale sources', { inputPath, colorType: meta.colorType });
    return undefined;
  }
  if (meta.width <= 0 || meta.height <= 0) {
    logger.warn('Colorize skipped: unknown grayscale dimensions', { inputPath });
    return undefined;
  }
  let raw: Uint8Array;
  try {
    const safeInput = normalizeMagickPath(inputPath);
    raw = await execMagickBinary([safeInput, '-depth', '8', 'gray:-']);
  } catch (error) {
    logger.warn('Colorize skipped: failed to extract grayscale samples via ImageMagick', {
      inputPath,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
  const expected = meta.width * meta.height;
  if (raw.length < expected) {
    logger.warn('Colorize skipped: grayscale sample count mismatch', {
      inputPath,
      expected,
      actual: raw.length,
    });
    return undefined;
  }
  const density = new Uint8Array(expected);
  for (let i = 0; i < expected; i += 1) {
    density[i] = 0xff - (raw[i] as number);
  }
  return { width: meta.width, height: meta.height, bitsPerComponent: 8, density };
};

/**
 * Builds a colourised grayscale/1-bit image snippet PDF and returns its path,
 * or `undefined` when the source is ineligible (a warning is logged and the
 * caller keeps the normal snippet flow).
 *
 * Emits a native `/Separation` (or `/DeviceN` / `/DeviceCMYK`) Image XObject
 * with `/Decode` tint scaling and optional `/SMask`, drawn with raw operators so
 * the colour space is never rewritten.
 *
 * PDF/X-1a contract: a snippet containing transparent alpha emits an `/SMask`;
 * that `/SMask` must be flattened and removed by the subsequent `flattenPdf`
 * stage. A `pdfx1a` colourized alpha snippet is not a standalone PDF/X-1a
 * deliverable and must not be emitted without flattening.
 *
 * @param inputPath - Absolute path to the source image.
 * @param input - {@link SnippetInput} page/display geometry (mm).
 * @param colorizeColorSpec - Resolved `PrintColorSpec` for the colourisation.
 * @param inkPlan - Document ink plan used to resolve `colorizeColorSpec`.
 * @param ext - Lower-cased file extension.
 * @param finalPdfPath - Absolute destination path for the snippet PDF.
 * @returns The written snippet path, or `undefined` when not colourised.
 * @throws {Error} On PDF generation or write failure.
 */
const buildColorizedSnippet = async (
  inputPath: string,
  input: SnippetInput,
  colorizeColorSpec: PrintColorSpec,
  inkPlan: ResolvedInkPlan,
  ext: string,
  finalPdfPath: string,
  profile: 'pdfx4' | 'pdfx1a' = 'pdfx4',
  allowDeferredX1aFlatten = false,
  lintArtwork?: Pdfx4ArtworkOptions,
): Promise<string | undefined> => {
  const resolved = inkPlan.resolveSpec(colorizeColorSpec);
  if (resolved.kind === 'none' || resolved.kind === 'paper') {
    logger.debug('Colorize spec resolves to no ink; keeping the normal snippet flow', {
      inputPath,
      kind: resolved.kind,
    });
    return undefined;
  }

  const source = await detectColorizeSource(
    inputPath,
    ext,
    lintArtwork?.assumeSrgbForUntaggedRgb === true,
  );
  if (source === undefined) return undefined;

  const pageWidthPt = input.pageWidthMm * MM_TO_PT;
  const pageHeightPt = input.pageHeightMm * MM_TO_PT;
  const imageXPt = input.imageX * MM_TO_PT;
  const imageYPt = input.imageY * MM_TO_PT;
  const imageWidthPt = input.imageWidth * MM_TO_PT;
  const imageHeightPt = input.imageHeight * MM_TO_PT;

  const pdfDoc = await PDFDocument.create();
  const image = buildColorizedImage(pdfDoc, source, resolved, inkPlan, profile);

  const saveAndLintColorized = async (doc: PDFDocument): Promise<string> => {
    const pdfx4OutputIntentProfileId = profile === 'pdfx4'
      ? lintArtwork?.outputIntentProfileId
      : undefined;
    if (profile === 'pdfx4' && (pdfx4OutputIntentProfileId === undefined || pdfx4OutputIntentProfileId.trim() === '')) {
      throw new Error('PDF/X-4 colorized snippet linting requires artwork.pdfx4.outputIntentProfileId');
    }
    const finalBytes = await doc.save();
    await fs.writeFile(finalPdfPath, finalBytes);
    if (profile === 'pdfx4' && pdfx4OutputIntentProfileId !== undefined) {
      const lintColorSpace = lintArtwork?.targetColorSpace === 'Gray'
        ? 'DeviceGray'
        : lintArtwork?.targetColorSpace === 'RGB'
          ? 'DeviceRGB'
          : 'DeviceCMYK';
      const violations = await lintPdfx4ArtworkFile(finalBytes, {
        outputIntentProfileId: pdfx4OutputIntentProfileId,
        profile: 'pdfx4',
        outputIntentColorSpace: lintColorSpace,
        ...(lintArtwork?.spotColorPolicy !== undefined && { spotColorPolicy: lintArtwork.spotColorPolicy }),
        ...(lintArtwork?.allowJpxDecode === true && { allowJpxDecode: true }),
      });
      if (violations.length > 0) {
        const detail = violations.map((v) => `${v.ruleId}: ${v.message}`).join('; ');
        throw new Error(`Pdfx4Artwork: ${inputPath} — ${detail}`);
      }
    }
    return finalPdfPath;
  };

  if (image === undefined) {
    // Zero tint — no ink. Emit the page without any image draw operators.
    pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    return saveAndLintColorized(pdfDoc);
  }

  const imageStream = pdfDoc.context.flateStream(image.sampleBytes, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: source.width,
    Height: source.height,
    ColorSpace: image.colorSpace,
    BitsPerComponent: source.bitsPerComponent,
    ...(image.decode !== undefined && { Decode: image.decode }),
  });
  const imageRef = pdfDoc.context.register(imageStream);

  if (source.alpha !== undefined && profile === 'pdfx1a' && !allowDeferredX1aFlatten) {
    throw new Error(
      'PDF/X-1a colourized alpha snippet requires downstream flattenPdf (set allowDeferredX1aFlatten: true)',
    );
  }

  if (source.alpha !== undefined) {
    const alphaData = source.alpha.data;
    const alphaBytes = alphaData instanceof Uint8Array ? alphaData : new Uint8Array(alphaData);
    const smaskBytes = source.bitsPerComponent === 8
      ? alphaBytes
      : packSampleBits(alphaBytes, source.width);
    const smaskStream = pdfDoc.context.flateStream(smaskBytes, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: source.width,
      Height: source.height,
      ColorSpace: PDFName.of('DeviceGray'),
      BitsPerComponent: source.bitsPerComponent,
    });
    imageStream.dict.set(PDFName.of('SMask'), pdfDoc.context.register(smaskStream));
  }

  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
  page.pushOperators(pushGraphicsState());

  const hasFlipX = input.flipX === true;
  const hasFlipY = input.flipY === true;
  const rotDeg = input.rotation ?? 0;
  const hasRot = Math.abs(rotDeg) >= ROTATION_EPSILON_DEG;
  if (hasFlipX || hasFlipY || hasRot) {
    const cxPt = imageXPt + imageWidthPt / 2;
    const cyPt = pageHeightPt - (imageYPt + imageHeightPt / 2);
    page.pushOperators(
      translate(cxPt, cyPt),
      ...(hasRot ? [rotateDegrees(-rotDeg)] : []),
      ...(hasFlipX || hasFlipY ? [scale(hasFlipX ? -1 : 1, hasFlipY ? -1 : 1)] : []),
      translate(-cxPt, -cyPt),
    );
  }

  const imgKey = page.node.newXObject('Im', imageRef);
  const yPdfBottom = pageHeightPt - imageYPt - imageHeightPt;
  page.pushOperators(
    concatTransformationMatrix(imageWidthPt, 0, 0, imageHeightPt, imageXPt, yPdfBottom),
    PDFOperator.of(PDFOperatorNames.DrawObject, [imgKey]),
  );
  page.pushOperators(popGraphicsState());

  return saveAndLintColorized(pdfDoc);
};

/**
 * Convert an image (EPS/PDF/TIFF/JPG) to a PDF snippet that replicates the
 * canvas clip-as-crop model.
 *
 * Snippet page size = frame size (mm). Source image is drawn at (imageX, imageY)
 * with (imageWidth, imageHeight) — both in mm — and clipped to the page
 * boundary, mirroring `LayoutImageElement._drawImage`.
 *
 * If a vector clipping path or alpha mask is found in the source image,
 * it is applied as an additional clip region inside the snippet PDF.
 * When `options.skipPathExtraction` is `true`, path extraction is skipped
 * and the image is embedded without any clipping path.
 *
 * @param inputPath - Absolute path to the source image.
 * @param input - {@link SnippetInput} (page size + image display rect, mm).
 * @param options - Rendering options.
 * @returns Absolute path to the generated snippet PDF.
 * @throws {Error} If RGB detection, conversion, lint, transparency `/Group`
 *   preservation, or PDF generation fails.
 */
export const imageToPdfSnippet = async (inputPath: string, input: SnippetInput, options: SnippetOptions = {}): Promise<string> => {
  const { skipPathExtraction = false } = options;
  const uniqueId = randomUUID();
  const tempDir = await getTempDir();
  const finalPdfPath = join(tempDir, `snippet_${uniqueId}.pdf`);
  const tempSrcPdf = join(tempDir, `temp_src_${uniqueId}.pdf`);
  let svgPathFile: string | null = null;
  let wroteFinalPdf = false;

  try {
    const ext = extname(inputPath).toLowerCase();
    if (options.colorizeColorSpec !== undefined) {
      if (options.inkPlan === undefined) {
        throw new Error(
          'Colorize image requires a resolved ink plan (options.inkPlan) to resolve colorizeColorSpec',
        );
      }
      const colorizedPath = await buildColorizedSnippet(
        inputPath,
        input,
        options.colorizeColorSpec,
        options.inkPlan,
        ext,
        finalPdfPath,
        options.profile ?? options.artwork?.pdfx4.profile ?? 'pdfx4',
        options.allowDeferredX1aFlatten === true,
        options.artwork?.pdfx4,
      );
      if (colorizedPath !== undefined) {
        wroteFinalPdf = true;
        return colorizedPath;
      }
    }
    const isPdfCompatibleAi = ext === '.ai' && (await isPdfCompatibleFile(inputPath));
    const x4Artwork = options.artwork?.pdfx4;
    const effectiveRejectLegacyAi = x4Artwork?.rejectLegacyAi ?? options.rejectLegacyAi;
    // Legacy non-PDF `.ai` files are bypassed by `inspectArtworkFileRgb` and go through ImageMagick.
    if (ext === '.ai' && !isPdfCompatibleAi) {
      const rejectLegacyAi = effectiveRejectLegacyAi ?? false;
      logger.warn(
        rejectLegacyAi
          ? 'Rejecting non-PDF legacy .ai file in PDF/X-4 mode'
          : 'AD-7 RGB probe bypassed for non-PDF legacy .ai file (handled via ImageMagick)',
        {
          code: 'R-ARTWORK-LEGACY-AI',
          inputPath,
          rejectLegacyAi,
        },
      );
    }

    // Run AD-7 RGB inspection BEFORE `getImageMeta` so rejected artwork never wastes ImageMagick work.
    // For `.pdf` and PDF-compatible `.ai` inputs, retain the parsed `PDFDocument` so PDF/X-4
    // `/Group` restoration never reads or parses the file a second time.
    const artworkTargetColorSpace = x4Artwork?.targetColorSpace ?? 'CMYK';
    const origPdfDoc = ext === '.pdf' || isPdfCompatibleAi
      ? await inspectPdfFileRgb(inputPath, { targetColorSpace: artworkTargetColorSpace })
      : undefined;
    if (origPdfDoc === undefined) {
      await inspectArtworkFileRgb(
        inputPath,
        {
          ...(effectiveRejectLegacyAi !== undefined && { rejectLegacyAi: effectiveRejectLegacyAi }),
          targetColorSpace: artworkTargetColorSpace,
        },
      );
    }

    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);

    logger.debug('Image meta', { inputPath, pixelWidth, pixelHeight, dpi });

    const artworkProfile = options.profile ?? options.artwork?.pdfx4.profile ?? 'pdfx4';
    const convertPdfx4 = x4Artwork !== undefined
      ? {
          ...x4Artwork,
          profile: artworkProfile,
          ...(effectiveRejectLegacyAi !== undefined && x4Artwork.rejectLegacyAi === undefined
            ? { rejectLegacyAi: effectiveRejectLegacyAi }
            : {}),
        }
      : undefined;
    await convertImageToPdf(
      inputPath,
      tempSrcPdf,
      dpi,
      convertPdfx4 !== undefined ? { pdfx4: convertPdfx4 } : undefined,
    );

    const artworkPrefix = artworkProfile === 'pdfx1a' ? 'Pdfx1aArtwork' : 'Pdfx4Artwork';
    const artworkLabel = artworkProfile === 'pdfx1a' ? 'PDF/X-1a:2001' : 'PDF/X-4';

    // Lint normalized PDF BEFORE expensive clip-path/mask extraction so rejected
    // artwork fails fast without invoking ImageMagick/Inkscape/Potrace.
    // Parse once into `loadedArtworkDoc` and reuse it when embedding pages.
    const srcPdfBytes = await fs.readFile(tempSrcPdf);
    let loadedArtworkDoc: PDFDocument | undefined;
    if (options.artwork !== undefined) {
      try {
        loadedArtworkDoc = await PDFDocument.load(srcPdfBytes, { updateMetadata: false });
      } catch (error) {
        if (isEncryptedPdfError(error)) {
          throw new Error(
            `${artworkPrefix}: ${inputPath} — R-ENCRYPT: Encrypted PDF is not allowed in ${artworkLabel}`,
            { cause: error },
          );
        }
        throw error;
      }
      repairIndirectLengthStreamsForPdfLib(loadedArtworkDoc, srcPdfBytes);
      let normalizedAlternateCount = 0;
      let strippedUnusedIccCount = 0;
      const strippedMetadataCount = stripObjectMetadataStreams(loadedArtworkDoc);
      if (strippedMetadataCount > 0) {
        logger.debug('Stripped object-level /Metadata entries from normalized artwork PDF', {
          inputPath,
          removedCount: strippedMetadataCount,
        });
      }
      if (artworkProfile === 'pdfx4') {
        normalizedAlternateCount = normalizeImageAlternatesForPdfx4(loadedArtworkDoc);
        if (normalizedAlternateCount > 0) {
          logger.warn('Normalized Image /Alternates /DefaultForPrinting true for PDF/X-4 overlay', {
            inputPath,
            removedCount: normalizedAlternateCount,
          });
        }
      }
      if (artworkProfile === 'pdfx1a') {
        strippedUnusedIccCount = stripUnusedIccColorSpaces(loadedArtworkDoc);
        if (strippedUnusedIccCount > 0) {
          logger.debug('Stripped unused /ICCBased entries from normalized PDF/X-1a artwork page', {
            inputPath,
            strippedCount: strippedUnusedIccCount,
          });
        }
      }
      let artworkSpotRewritten = false;
      if (options.inkPlan !== undefined) {
        const rewriteResult = await rewriteArtworkSpots(loadedArtworkDoc, options.inkPlan, {
          profile: artworkProfile,
          outputIntentIccProfile: options.artwork.pdfx4.outputIntentIccProfile,
        });
        artworkSpotRewritten = rewriteResult.changed;
        if (artworkSpotRewritten) {
          logger.debug('Rewrote artwork spot colours against the document ink plan', { inputPath });
        }
      }
      const lintBytes = normalizedAlternateCount > 0 || strippedUnusedIccCount > 0 || strippedMetadataCount > 0 || artworkSpotRewritten
        ? await loadedArtworkDoc.save({ useObjectStreams: false })
        : srcPdfBytes;
      const lintColorSpace = artworkTargetColorSpace === 'Gray'
        ? 'DeviceGray'
        : artworkTargetColorSpace === 'RGB'
          ? 'DeviceRGB'
          : 'DeviceCMYK';
      const allViolations = await lintPdfx4ArtworkFile(lintBytes, {
        outputIntentProfileId: options.artwork.pdfx4.outputIntentProfileId,
        profile: artworkProfile,
        outputIntentColorSpace: lintColorSpace,
        ...(options.artwork.pdfx4.spotColorPolicy !== undefined && {
          spotColorPolicy: options.artwork.pdfx4.spotColorPolicy,
        }),
        ...(options.artwork.pdfx4.allowJpxDecode === true && { allowJpxDecode: true }),
      });
      const baseViolations = artworkProfile === 'pdfx1a'
        ? allViolations.filter((v) => v.ruleId !== 'R-X1A-TRANSPARENCY')
        : allViolations;
      if (artworkProfile === 'pdfx1a' && baseViolations.length < allViolations.length) {
        logger.debug('Deferring pre-flatten PDF/X-1a transparency violations to final validation', {
          inputPath,
          deferredCount: allViolations.length - baseViolations.length,
        });
      }
      const deferGroupColorSpaceLint = artworkProfile === 'pdfx4'
        && origPdfDoc !== undefined
        && getFirstPageTransparencyGroup(origPdfDoc) !== undefined
        && getFirstPageTransparencyGroup(loadedArtworkDoc) !== undefined;
      const violations = deferGroupColorSpaceLint
        ? baseViolations.filter((v) => v.ruleId !== 'R-TRANSPARENCY-GROUP')
        : baseViolations;
      if (violations.length > 0) {
        const detail = violations.map((v) => `${v.ruleId}: ${v.message}`).join('; ');
        throw new Error(`${artworkPrefix}: ${inputPath} — ${detail}`);
      }
    }

    if (skipPathExtraction) {
      // Path extraction explicitly skipped — embed image without clipping path
      logger.debug('Path extraction skipped for image', { inputPath });
    } else {
      svgPathFile = await extractClipPathAsSvg(inputPath);
      if (!svgPathFile) {
        svgPathFile = await extractMaskChannelAsSvg(inputPath);
      }
    }

    // Strategy A/E: SVG 가 Potrace 나 단일 path 클립이면 viewBox 메타데이터로
    // 좌표계를 정규화한다. 실패 시 레거시 extractSvgPathData 로 폴백.
    let svgDataEx: SvgPathDataEx | null = null;
    let dValue: string | null = null;

    if (svgPathFile) {
      svgDataEx = await extractSvgPathDataEx(svgPathFile);
      if (!svgDataEx) {
        dValue = await extractSvgPathData(svgPathFile);
      } else {
        dValue = svgDataEx.d;
      }
    }

    const pdfDoc = await PDFDocument.create();
    let embeddedLayout: Awaited<ReturnType<PDFDocument['embedPdf']>>[number] | undefined;
    if (options.artwork !== undefined) {
      // AD-13: pdf-lib does not copy the page /Group into the embedded Form.
      if (loadedArtworkDoc === undefined) {
        throw new Error(`${artworkPrefix}: artwork document was not loaded before embedding`);
      }
      const srcDoc = loadedArtworkDoc;
      const sourcePage = srcDoc.getPages()[0];
      if (sourcePage === undefined) throw new Error('Failed to embed PDF page');
      const preEmbedRefs = new Set<string>();
      for (const [ref] of pdfDoc.context.enumerateIndirectObjects()) {
        preEmbedRefs.add(ref.toString());
      }
      embeddedLayout = (await pdfDoc.embedPages([sourcePage]))[0];
      if (embeddedLayout === undefined) throw new Error('Failed to embed PDF page');
      await embeddedLayout.embed();
      let origGroupInfo: OriginalGroupInfo | undefined;
      if (origPdfDoc !== undefined) {
        const origGroup = origPdfDoc.getPages()[0]?.node.lookup(PDFName.of('Group'));
        if (isTransparencyGroupDict(origGroup)) {
          origGroupInfo = { doc: origPdfDoc, dict: origGroup };
        }
      }

      const sourceGroupRef = sourcePage.node.get(PDFName.of('Group'));
      const lookedUpGroup = sourceGroupRef !== undefined ? srcDoc.context.lookup(sourceGroupRef) : undefined;
      if (isTransparencyGroupDict(lookedUpGroup) && (sourceGroupRef instanceof PDFRef || sourceGroupRef instanceof PDFDict)) {
        const form = pdfDoc.context.lookup(embeddedLayout.ref);
        if (!(form instanceof PDFStream)) {
          throw new Error(
            `${artworkPrefix}: cannot preserve transparency /Group on non-stream embedded Form for ${inputPath}`,
          );
        }
        copyTransparencyGroup(
          srcDoc,
          pdfDoc,
          sourceGroupRef,
          form,
          inputPath,
          origGroupInfo,
          artworkPrefix,
          x4Artwork?.targetColorSpace,
        );
      } else if (origGroupInfo !== undefined) {
        if (isOpaquePageWithoutTransparency(origGroupInfo.doc)) {
          logger.debug('Ghostscript optimized away unused transparency /Group on opaque page', { inputPath });
        } else {
          throw new Error(`${artworkPrefix}: Ghostscript dropped transparency /Group for ${inputPath}`);
        }
      }
      // pdf-lib's embedPages copies the source page's /Group /CS array and ICC
      // stream as orphans when stripping /Group from the embedded Form XObject.
      // Reclaim newly added unreferenced /ICCBased arrays first, then ICC raw
      // streams (fixed-point), without touching Form XObjects, content streams,
      // or function streams.
      const embeddedRefKey = embeddedLayout.ref.toString();
      let reclaimedAny = true;
      while (reclaimedAny) {
        reclaimedAny = false;
        const referencedRefs = collectReferencedRefs(pdfDoc);
        for (const [ref, obj] of [...pdfDoc.context.enumerateIndirectObjects()]) {
          const refKey = ref.toString();
          if (preEmbedRefs.has(refKey) || refKey === embeddedRefKey) continue;
          if (referencedRefs.has(refKey)) continue;
          const isOrphanIccArray =
            obj instanceof PDFArray
            && obj.size() >= ICC_BASED_ARRAY_MIN_SIZE
            && obj.lookup(0) === PDFName.of('ICCBased');
          const isOrphanIccStream =
            obj instanceof PDFRawStream
            && obj.dict.lookup(PDFName.of('N')) !== undefined
            && obj.dict.lookup(PDFName.of('FunctionType')) === undefined
            && obj.dict.lookup(PDFName.of('Type')) !== PDFName.of('ObjStm');
          if (isOrphanIccArray || isOrphanIccStream) {
            pdfDoc.context.delete(ref);
            reclaimedAny = true;
          }
        }
      }
      const strippedSnippetMetadataCount = stripObjectMetadataStreams(pdfDoc);
      if (strippedSnippetMetadataCount > 0) {
        logger.debug('Stripped object-level /Metadata entries copied into snippet PDF', {
          inputPath,
          removedCount: strippedSnippetMetadataCount,
        });
      }
    } else {
      // Preserve the byte-for-byte no-inkPlan flow; only diverge to rewrite the normalized PDF when an ink plan is supplied.
      let embedSrcBytes: Uint8Array = srcPdfBytes;
      if (options.inkPlan !== undefined) {
        const nonArtworkDoc = await PDFDocument.load(srcPdfBytes, { updateMetadata: false });
        repairIndirectLengthStreamsForPdfLib(nonArtworkDoc, srcPdfBytes);
        const outputIntentIccProfile = await loadDefaultCmykIccProfile();
        const rewriteResult = await rewriteArtworkSpots(nonArtworkDoc, options.inkPlan, {
          profile: options.profile ?? 'pdfx4',
          ...(outputIntentIccProfile !== undefined && { outputIntentIccProfile }),
        });
        if (rewriteResult.changed) {
          embedSrcBytes = await nonArtworkDoc.save({ useObjectStreams: false });
        }
      }
      embeddedLayout = (await pdfDoc.embedPdf(embedSrcBytes, [0]))[0];
      if (embeddedLayout === undefined) {
        throw new Error('Failed to embed PDF page');
      }
    }

    const srcSize = embeddedLayout.size();
    const srcWidthPt = srcSize.width;
    const srcHeightPt = srcSize.height;

    const pageWidthPt = input.pageWidthMm * MM_TO_PT;
    const pageHeightPt = input.pageHeightMm * MM_TO_PT;
    const imageXPt = input.imageX * MM_TO_PT;
    const imageYPt = input.imageY * MM_TO_PT;
    const imageWidthPt = input.imageWidth * MM_TO_PT;
    const imageHeightPt = input.imageHeight * MM_TO_PT;

    logger.debug('Size info', {
      inputPath,
      srcPdfSize: { width: srcWidthPt, height: srcHeightPt },
      imageMeta: { pixelWidth, pixelHeight, dpi },
      snippetPage: { width: pageWidthPt, height: pageHeightPt },
      imageRect: { x: imageXPt, y: imageYPt, w: imageWidthPt, h: imageHeightPt },
    });

    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

    page.pushOperators(pushGraphicsState());

    const hasFlipX = input.flipX === true;
    const hasFlipY = input.flipY === true;
    const rotDeg = input.rotation ?? 0;
    const hasRot = Math.abs(rotDeg) >= ROTATION_EPSILON_DEG;
    if (hasFlipX || hasFlipY || hasRot) {
      const cxPt = imageXPt + imageWidthPt / 2;
      const cyPt = pageHeightPt - (imageYPt + imageHeightPt / 2);
      page.pushOperators(
        translate(cxPt, cyPt),
        ...(hasRot ? [rotateDegrees(-rotDeg)] : []),
        ...(hasFlipX || hasFlipY ? [scale(hasFlipX ? -1 : 1, hasFlipY ? -1 : 1)] : []),
        translate(-cxPt, -cyPt),
      );
    }

    if (dValue) {
      // 좌표계 정규화: SVG 의 viewBox 단위를 페이지 pt 단위로 변환.
      // svgDataEx 가 있으면 viewBox 기반 스케일링 (Layer 1),
      // 없으면 픽셀 기반 스케일링 (레거시) 을 사용한다.
      const refWidth = svgDataEx?.viewBoxWidth && svgDataEx.viewBoxWidth > 0
        ? svgDataEx.viewBoxWidth
        : pixelWidth;
      const refHeight = svgDataEx?.viewBoxHeight && svgDataEx.viewBoxHeight > 0
        ? svgDataEx.viewBoxHeight
        : pixelHeight;

      if (Number.isFinite(refWidth) && refWidth > 0 && Number.isFinite(refHeight) && refHeight > 0) {
        const displayScaleX = imageWidthPt / refWidth;
        const displayScaleY = imageHeightPt / refHeight;

        const transX = (x: number): number => x * displayScaleX + imageXPt;
        const transY = (y: number): number => pageHeightPt - imageYPt - (y * displayScaleY);

        const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);

        if (pathOps.length > 0) {
          page.pushOperators(...pathOps);
          page.pushOperators(clip(), endPath());
        }
      } else {
        logger.warn('Skipping SVG clip path due to non-positive reference dimensions', {
          inputPath,
          refWidth,
          refHeight,
        });
      }
    }

    page.drawPage(embeddedLayout, {
      x: imageXPt,
      y: pageHeightPt - imageYPt - imageHeightPt,
      width: imageWidthPt,
      height: imageHeightPt,
    });

    page.pushOperators(popGraphicsState());

    const finalPdfBytes = await pdfDoc.save();
    await fs.writeFile(finalPdfPath, finalPdfBytes);
    wroteFinalPdf = true;

    return finalPdfPath;
  } finally {
    // Unlink unconditionally so 0-byte or partial temp files never leak.
    await quietUnlinkAsync(tempSrcPdf);
    if (svgPathFile) await quietUnlinkAsync(svgPathFile);
    if (!wroteFinalPdf) await quietUnlinkAsync(finalPdfPath);
  }
};
