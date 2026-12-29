/**
 * Final PDF/X-1a (2001 / 2003) validator (streaming, classic xref input).
 *
 * Reads objects/streams on demand from a file handle, applies pure rules via
 * the shared resource walker with `profile: 'pdfx1a'`, and performs
 * document-level checks (header, xref/ID, OutputIntent/ICC, Info and boxes).
 *
 * @module pdfx1a/validate-pdfx1a
 */

import { open } from 'node:fs/promises';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { getIccProfileId, hasIccTag, inspectIccProfile } from '@publix/imaging';
import {
  isPdfEncryptError,
  readClassicXrefStreaming,
  readExact,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import { BYTE_CR, BYTE_LF } from '../xref-tokenizer.js';
import {
  createStreamingPdfReader,
  parsePdfDateToIso,
  pdfNodeText,
  resolveEntry,
  resolveGtsPdfxOutputIntent,
  resolveNodeRefChain,
  runQpdfCheck,
  validateBoxes,
  validateTrailerId,
  type StreamingPdfReader,
} from '../pdfx/validate-helpers.js';
import { validateRegistryOutputConditionIdentifier } from '../pdfx/stamp-helpers.js';
import {
  evaluateStreamRules,
  getRuleEntry,
  getRuleName,
  getRuleNumber,
  type RuleNode,
  type RuleViolation,
} from '../pdfx4/rules.js';
import { CMYK_CHANNEL_COUNT, ICC_REGISTRY_URL, type SpotColorPolicy } from '../pdfx4/types.js';
import { collectPdfPages, walkPdfDocument, type PdfNodeReader } from '../pdf-resource-walker.js';
import { evaluateX1aCatalog } from './rules.js';
import {
  DEFAULT_PDFX1A_VERSION,
  resolvePdfx1aVersionSpec,
  type Pdfx1aVersion,
  type Pdfx1aVersionSpec,
} from './types.js';

const logger = createLogger('ValidatePdfx1a');

const PDF_HEADER_SAMPLE_BYTES = 64;
const PDF_HEADER_RE = /^%PDF-\d+\.\d+$/;
const X1A_VIEWER_PREF_KEYS = ['ViewArea', 'ViewClip', 'PrintArea', 'PrintClip'] as const;

/** PDF/X-1a:2001 validation violation. */
export type Pdfx1aViolation = RuleViolation;

/** Result of validating a final PDF/X-1a:2001 file. */
export type Pdfx1aValidationReport = {
  passed: boolean;
  violations: Pdfx1aViolation[];
};

/** Options accepted by {@link validatePdfx1a}. */
export type ValidatePdfx1aOptions = {
  /** Run `qpdf --check` auxiliary structural check (default: `false`; hosts inject env config per AD-11). */
  qpdfCheck?: boolean;
  /** Spot-colour policy used for validation (default: convert-to-process). */
  spotColorPolicy?: SpotColorPolicy;
  /** PDF/X-1a edition (`'2001'` default = ISO 15930-1, `'2003'` = ISO 15930-4). */
  version?: Pdfx1aVersion;
};

type InternalValidatePdfx1aOptions = ValidatePdfx1aOptions & {
  /** Injectable executor for qpdf tests. */
  qpdfExecFile?: (command: string, args: string[]) => Promise<unknown>;
};

/**
 * Formats validation violations into a single error message.
 *
 * @param violations - Violations from {@link validatePdfx1a}.
 * @returns Human-readable summary including rule IDs and locations.
 * @throws This function does not throw.
 */
export const formatPdfx1aViolations = (violations: readonly Pdfx1aViolation[]): string =>
  `Pdfx1a validation failed: ${violations
    .map((v) => `${v.ruleId}: ${v.message}${v.objectRef !== undefined ? ` (${v.objectRef})` : ''}`)
    .join('; ')}`;

/** OutputIntent keys permitted by PDF/X-1a:2001 (ISO 15930-1 §6.3.2). */
const X1A_2001_OUTPUT_INTENT_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'Type',
  'S',
  'OutputConditionIdentifier',
  'OutputCondition',
  'RegistryName',
  'DestOutputProfile',
]);

/** OutputIntent keys permitted by PDF/X-1a:2003 (ISO 15930-4 §6.2.2). */
const X1A_2003_OUTPUT_INTENT_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'Type',
  'S',
  'OutputConditionIdentifier',
  'OutputCondition',
  'RegistryName',
  'Info',
  'DestOutputProfile',
]);

/**
 * Validates Catalog `/ViewerPreferences` box references when BleedBox is
 * present per ISO 15930-4 §6.17 (PDF/X-1a:2003 only).
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param version - PDF/X-1a edition.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateX1aViewerPreferences = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  version: Pdfx1aVersion,
  violations: Pdfx1aViolation[],
): Promise<void> => {
  if (version !== '2003') return;
  const catalogEntries = catalog.kind === 'dict' ? catalog.entries : undefined;
  if (catalogEntries === undefined) return;
  const rawPrefs = catalogEntries.get('ViewerPreferences');
  if (rawPrefs === undefined) return;
  let prefs: RuleNode;
  try {
    prefs = await resolveNodeRefChain(reader, rawPrefs, 'Catalog /ViewerPreferences');
  } catch (error) {
    violations.push({
      ruleId: 'R-X1A-CATALOG',
      message: `Catalog /ViewerPreferences cannot be resolved: ${formatErrorMessage(error)}`,
      objectRef: 'Catalog/ViewerPreferences',
    });
    return;
  }
  if (prefs.kind !== 'dict') return;

  let pages: Awaited<ReturnType<typeof collectPdfPages>>;
  try {
    pages = await collectPdfPages(reader, catalog);
  } catch (error) {
    violations.push({
      ruleId: 'R-X1A-CATALOG',
      message: `Catalog /Pages cannot be resolved: ${formatErrorMessage(error)}`,
      objectRef: 'Catalog/Pages',
    });
    return;
  }
  let hasBleedBox = false;
  for (const page of pages) {
    const bleedBox = getRuleEntry(page.page, 'BleedBox');
    if (bleedBox === undefined) continue;
    try {
      const resolved = await resolveNodeRefChain(reader, bleedBox, 'page /BleedBox');
      if (resolved.kind !== 'null') {
        hasBleedBox = true;
        break;
      }
    } catch {
      hasBleedBox = true;
      break;
    }
  }
  if (!hasBleedBox) return;

  for (const key of X1A_VIEWER_PREF_KEYS) {
    const rawValue = prefs.entries.get(key);
    if (rawValue === undefined) continue;
    let resolved: RuleNode;
    try {
      resolved = await resolveNodeRefChain(reader, rawValue, `Catalog /ViewerPreferences /${key}`);
    } catch (error) {
      violations.push({
        ruleId: 'R-X1A-CATALOG',
        message: `ViewerPreferences /${key} cannot be resolved: ${formatErrorMessage(error)}`,
        objectRef: 'Catalog/ViewerPreferences',
      });
      continue;
    }
    if (resolved.kind === 'null') continue;
    const value = getRuleName(resolved);
    if (value !== 'MediaBox' && value !== 'BleedBox') {
      violations.push({
        ruleId: 'R-X1A-CATALOG',
        message: `ViewerPreferences /${key} must be MediaBox or BleedBox when BleedBox is present (ISO 15930-4 §6.17)`,
        objectRef: 'Catalog/ViewerPreferences',
      });
    }
  }
};

const validateX1aOutputIntent = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  spec: Pdfx1aVersionSpec,
  violations: Pdfx1aViolation[],
): Promise<string | undefined> => {
  const intent = await resolveGtsPdfxOutputIntent(reader, catalog, violations);
  if (intent === undefined || intent.kind !== 'dict') return undefined;

  const allowedKeys = spec.allowOutputIntentInfo
    ? X1A_2003_OUTPUT_INTENT_ALLOWED_KEYS
    : X1A_2001_OUTPUT_INTENT_ALLOWED_KEYS;
  for (const key of intent.entries.keys()) {
    if (!allowedKeys.has(key)) {
      violations.push({
        ruleId: 'V-CATALOG-OI',
        message: `OutputIntent must not contain /${key}`,
      });
    }
  }

  const recordOiError = (entry: string): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({ ruleId: 'V-CATALOG-OI', message: `OutputIntent /${entry}: ${formatErrorMessage(error)}` });
  };
  let identifierError = false;
  const identifier = pdfNodeText(
    await resolveEntry(reader, intent, 'OutputConditionIdentifier', (e) => {
      identifierError = true;
      recordOiError('OutputConditionIdentifier')(e);
    }),
    (e) => {
      identifierError = true;
      recordOiError('OutputConditionIdentifier')(e);
    },
  );
  if (!identifierError && (identifier === undefined || identifier.trim().length === 0)) {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputConditionIdentifier is missing or empty' });
  }

  let registryNameError = false;
  const registryNameNode = await resolveEntry(reader, intent, 'RegistryName', (e) => {
    registryNameError = true;
    recordOiError('RegistryName')(e);
  });
  const hasRegistryEntry = !registryNameError && registryNameNode !== undefined && registryNameNode.kind !== 'null';
  const profileRef = intent.entries.get('DestOutputProfile');
  const hasProfileEntry = profileRef !== undefined && !(profileRef.kind === 'null' && profileRef.danglingRef !== true);
  if (hasRegistryEntry) {
    let registryTextError = false;
    const registryName = pdfNodeText(registryNameNode, (e) => {
      registryTextError = true;
      recordOiError('RegistryName')(e);
    });
    if (!registryTextError) {
      if (registryName !== ICC_REGISTRY_URL) {
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: `OutputIntent RegistryName must be ${ICC_REGISTRY_URL} (got ${registryName ?? 'invalid'})`,
        });
      } else if (identifier !== undefined && !validateRegistryOutputConditionIdentifier(identifier)) {
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: `OutputConditionIdentifier must be an ICC registry reference name (got "${identifier}")`,
        });
      }
    }
    // ISO 15930-1 §6.3.2: DestOutputProfile is optional when RegistryName is present.
    if (!hasProfileEntry) return undefined;
  } else {
    // RegistryName absent: OutputCondition and DestOutputProfile are required.
    const outputCondition = pdfNodeText(
      await resolveEntry(reader, intent, 'OutputCondition', recordOiError('OutputCondition')),
      recordOiError('OutputCondition'),
    );
    if (outputCondition === undefined || outputCondition.trim().length === 0) {
      violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent /OutputCondition is required when RegistryName is absent' });
    }
    if (!hasProfileEntry) {
      violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent DestOutputProfile is required when RegistryName is absent' });
      return undefined;
    }
  }

  if (spec.allowOutputIntentInfo && hasProfileEntry) {
    // ISO 15930-4 §6.2.2 NOTE 2: /Info is recommended, not required.
    if (!intent.entries.has('Info')) {
      logger.warn('PDF/X-1a:2003 OutputIntent /Info is recommended (ISO 15930-4 §6.2.2 NOTE 2)');
    } else {
      let infoError = false;
      const oiInfo = pdfNodeText(
        await resolveEntry(reader, intent, 'Info', (e) => {
          infoError = true;
          recordOiError('Info')(e);
        }),
        (e) => {
          infoError = true;
          recordOiError('Info')(e);
        },
      );
      if (!infoError && (oiInfo === undefined || oiInfo.trim().length === 0)) {
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: 'OutputIntent /Info must not be empty when present for PDF/X-1a:2003',
        });
      }
    }
  }

  let profileNode: RuleNode;
  try {
    profileNode = await resolveNodeRefChain(reader, profileRef, 'OutputIntent /DestOutputProfile');
  } catch (error) {
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return undefined;
  }
  if (profileNode.kind !== 'stream') {
    violations.push({ ruleId: 'V-ICC', message: 'DestOutputProfile must be a stream' });
    return undefined;
  }
  violations.push(...evaluateStreamRules(profileNode, 'OutputIntent/DestOutputProfile', {
    profile: 'pdfx1a',
    pdfx1aVersion: spec.version,
  }));
  let nError = false;
  const nNode = await resolveEntry(reader, profileNode, 'N', (e) => {
    nError = true;
    violations.push({ ruleId: 'V-ICC', message: `DestOutputProfile /N: ${formatErrorMessage(e)}` });
  });
  const n = getRuleNumber(nNode);
  if (!nError && n !== CMYK_CHANNEL_COUNT) {
    const got = n !== undefined ? String(n) : (nNode !== undefined ? nNode.kind : 'missing');
    violations.push({ ruleId: 'V-ICC', message: `DestOutputProfile /N must be ${CMYK_CHANNEL_COUNT} (got ${got})` });
  }
  try {
    const bytes = await reader.decodeStream(profileNode);
    const info = inspectIccProfile(bytes);
    const iccMajor = info.iccVersionBytes[0] ?? 0;
    if (!info.isPdfx4CmykOutputProfile) {
      violations.push({
        ruleId: 'V-ICC',
        message: `DestOutputProfile must be a valid prtr/CMYK profile (got ${info.deviceClass}/${info.colorSpace}, version ${info.version})`,
      });
    } else if (iccMajor !== 2) {
      violations.push({
        ruleId: 'V-ICC',
        message: `PDF/X-1a DestOutputProfile must be ICC v2 (got version ${info.version})`,
      });
    } else if (spec.requireA2B1Tag && !hasIccTag(bytes, 'A2B1')) {
      violations.push({ ruleId: 'V-ICC', message: 'DestOutputProfile ICC profile is missing the A2B1 tag' });
    }
    return getIccProfileId(bytes);
  } catch (error) {
    violations.push({ ruleId: 'V-ICC', message: `DestOutputProfile is invalid: ${formatErrorMessage(error)}` });
    return undefined;
  }
};

/**
 * Validates the trailer `/Info` dictionary against PDF/X-1a §6.9/§6.13.
 *
 * @param reader - Streaming PDF node reader.
 * @param infoNum - Trailer `/Info` object number (if present).
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateX1aInfo = async (
  reader: PdfNodeReader,
  infoNum: number | undefined,
  spec: Pdfx1aVersionSpec,
  violations: Pdfx1aViolation[],
): Promise<void> => {
  if (infoNum === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Trailer /Info is missing' });
    return;
  }
  let info: RuleNode;
  try {
    info = await resolveNodeRefChain(reader, { kind: 'ref', id: `${infoNum} 0 R` }, 'Trailer /Info');
  } catch (error) {
    violations.push({ ruleId: 'V-INFO', message: `Info dictionary cannot be resolved: ${formatErrorMessage(error)}` });
    return;
  }
  const entries = info.kind === 'dict' ? info.entries : undefined;
  if (entries === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info dictionary is missing' });
    return;
  }
  const recordInfoError = (key: string): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({ ruleId: 'V-INFO', message: `Info ${key} error: ${formatErrorMessage(error)}` });
  };
  const readText = async (key: string): Promise<string | undefined> => {
    let error = false;
    const onError = (e: unknown): void => {
      error = true;
      recordInfoError(key)(e);
    };
    const value = pdfNodeText(await resolveEntry(reader, info, key, onError), onError);
    return error ? undefined : value;
  };
  const title = await readText('Title');
  const creationDate = await readText('CreationDate');
  const modDate = await readText('ModDate');
  const gtsVersion = await readText('GTS_PDFXVersion');
  const gtsConformance = await readText('GTS_PDFXConformance');

  if (title === undefined || title.trim().length === 0) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Title is missing or empty' });
  }
  if (creationDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate is missing' });
  } else if (parsePdfDateToIso(creationDate) === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate has invalid PDF date syntax' });
  }
  if (modDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info ModDate is missing' });
  } else if (parsePdfDateToIso(modDate) === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info ModDate has invalid PDF date syntax' });
  }
  if (gtsVersion !== spec.gtsPdfxVersion) {
    violations.push({ ruleId: 'V-INFO', message: `Info GTS_PDFXVersion must be ${spec.gtsPdfxVersion}` });
  }
  if (spec.gtsPdfxConformance !== undefined) {
    if (gtsConformance !== spec.gtsPdfxConformance) {
      violations.push({ ruleId: 'V-INFO', message: `Info GTS_PDFXConformance must be ${spec.gtsPdfxConformance}` });
    }
  } else if (gtsConformance !== undefined) {
    logger.warn('PDF/X-1a:2003 does not use Info /GTS_PDFXConformance (ISO 15930-4 §6.7)', { gtsConformance });
  }
  let trappedError = false;
  const trapped = getRuleName(await resolveEntry(reader, info, 'Trapped', (e) => {
    trappedError = true;
    recordInfoError('Trapped')(e);
  }));
  if (!trappedError && trapped !== 'True' && trapped !== 'False') {
    violations.push({ ruleId: 'V-INFO', message: `Info Trapped must be True or False (got ${trapped ?? 'missing'})` });
  }
  const producer = await readText('Producer');
  const creator = await readText('Creator');
  if (producer === undefined) logger.warn('PDF/X-1a Info /Producer is missing (recommended)');
  if (creator === undefined) logger.warn('PDF/X-1a Info /Creator is missing (recommended)');
};

/**
 * Validates a final PDF/X-1a:2001 file without loading it wholly into memory.
 *
 * @param inputPath - Absolute path to the stamped PDF/X-1a file.
 * @param options - Validation options (`qpdfCheck`, spot policy).
 * @returns Validation report (`passed` only when there are zero violations).
 * @throws {Error} When `inputPath` cannot be opened or stat'd.
 */
export const validatePdfx1a = async (
  inputPath: string,
  options: InternalValidatePdfx1aOptions = {},
): Promise<Pdfx1aValidationReport> => {
  const version: Pdfx1aVersion = options.version ?? DEFAULT_PDFX1A_VERSION;
  const spec = resolvePdfx1aVersionSpec(version);
  const violations: Pdfx1aViolation[] = [];
  const handle = await open(inputPath, 'r');
  try {
    const { size: fileSize } = await handle.stat();
    if (spec.enforceExactHeaderVersion) {
      const headerVersionBytes = spec.pdfHeaderVersion.length;
      const headerCheckBytes = headerVersionBytes + 1;
      const headerLen = Math.min(headerCheckBytes, fileSize);
      const header = headerLen > 0 ? await readExact(handle, headerLen, 0) : Buffer.alloc(0);
      const headerVersion = header.subarray(0, headerVersionBytes).toString('latin1');
      const headerEol = header[headerVersionBytes];
      if (headerVersion !== spec.pdfHeaderVersion || (headerEol !== BYTE_CR && headerEol !== BYTE_LF)) {
        violations.push({
          ruleId: 'V-HEADER',
          message: `PDF header must be ${spec.pdfHeaderVersion} followed by EOL (got "${header.toString('latin1')}")`,
        });
      }
    } else {
      const headerSampleLen = Math.min(PDF_HEADER_SAMPLE_BYTES, fileSize);
      const sample = headerSampleLen > 0 ? await readExact(handle, headerSampleLen, 0) : Buffer.alloc(0);
      const eolIndex = sample.findIndex((byte) => byte === BYTE_CR || byte === BYTE_LF);
      const headerLine = (eolIndex >= 0 ? sample.subarray(0, eolIndex) : sample).toString('latin1');
      if (eolIndex < 0 || !PDF_HEADER_RE.test(headerLine)) {
        violations.push({
          ruleId: 'V-HEADER',
          message: `PDF header must be %PDF-<major>.<minor> followed by EOL (got "${sample.toString('latin1')}")`,
        });
      }
    }

    let xref: ClassicXrefInfo;
    try {
      xref = await readClassicXrefStreaming(handle, { allowNonZeroGeneration: true });
    } catch (error) {
      const message = formatErrorMessage(error);
      violations.push({ ruleId: 'V-XREF', message });
      if (isPdfEncryptError(error)) {
        violations.push({ ruleId: 'R-ENCRYPT', message: 'Encrypted PDF files are prohibited' });
      }
      return { passed: false, violations };
    }

    validateTrailerId(xref, violations);
    const streaming: StreamingPdfReader = createStreamingPdfReader(handle, xref, (v) => violations.push(v));
    let catalog: RuleNode;
    try {
      catalog = await streaming.getCatalog();
    } catch (error) {
      violations.push({ ruleId: 'V-XREF', message: `Catalog object cannot be parsed: ${formatErrorMessage(error)}` });
      return { passed: false, violations };
    }
    const catalogType = await resolveEntry(streaming.reader, catalog, 'Type');
    if (getRuleName(catalogType) !== 'Catalog') {
      violations.push({ ruleId: 'V-CATALOG', message: 'Trailer /Root is not a /Catalog' });
      if (catalog.kind !== 'dict') {
        return { passed: false, violations };
      }
    }
    if (catalog.kind === 'dict') {
      const catalogEntries = new Map(catalog.entries);
      if (catalogEntries.has('Names')) {
        const resolvedNames = await resolveEntry(streaming.reader, catalog, 'Names', (error) => {
          violations.push({
            ruleId: 'R-X1A-CATALOG',
            message: `Catalog /Names cannot be resolved: ${formatErrorMessage(error)}`,
            objectRef: 'Catalog',
          });
        });
        if (resolvedNames !== undefined) catalogEntries.set('Names', resolvedNames);
      }
      if (catalogEntries.has('Version')) {
        const resolvedVersion = await resolveEntry(streaming.reader, catalog, 'Version', (error) => {
          violations.push({
            ruleId: 'R-X1A-CATALOG',
            message: `Catalog /Version cannot be resolved: ${formatErrorMessage(error)}`,
            objectRef: 'Catalog',
          });
        });
        if (resolvedVersion !== undefined) catalogEntries.set('Version', resolvedVersion);
      }
      violations.push(...evaluateX1aCatalog({ ...catalog, entries: catalogEntries }, 'Catalog', version));
    }

    await validateX1aOutputIntent(streaming.reader, catalog, spec, violations);
    await validateX1aInfo(streaming.reader, xref.infoNum, spec, violations);
    await validateBoxes(streaming.reader, catalog, violations);
    await validateX1aViewerPreferences(streaming.reader, catalog, version, violations);

    let walkResult: Awaited<ReturnType<typeof walkPdfDocument>>;
    try {
      walkResult = await walkPdfDocument(catalog, streaming.reader, {
        mode: 'final',
        profile: 'pdfx1a',
        pdfx1aVersion: version,
        spotColorPolicy: options.spotColorPolicy ?? 'convert-to-process',
      });
    } catch (error) {
      violations.push({ ruleId: 'V-XREF', message: `Page tree traversal failed: ${formatErrorMessage(error)}` });
      return { passed: false, violations };
    }
    violations.push(...walkResult.violations);
    for (const warning of walkResult.spotRegistry.warnings) {
      logger.warn('PDF/X-1a spot colour warning', warning);
    }

    await runQpdfCheck(
      inputPath,
      {
        qpdfCheck: options.qpdfCheck ?? false,
        envName: 'PDFX1A_QPDF_CHECK',
        ...(options.qpdfExecFile !== undefined && { qpdfExecFile: options.qpdfExecFile }),
      },
      violations,
    );
    return { passed: violations.length === 0, violations };
  } finally {
    await handle.close().catch((error: unknown) => {
      logger.warn('Failed to close validated PDF input handle', { inputPath, error });
    });
  }
};
