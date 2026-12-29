/**
 * Resource walker shared by snippet lint (`lintPdfx4ArtworkFile`) and the final
 * PDF/X-4 validator. It traverses page resources, Form XObjects, tiling
 * patterns, Type3 CharProcs and ExtGState SMask groups, feeds resolved data to
 * the pure rules in `rules.ts`, and collects document-wide spot-colour state.
 *
 * Readers supply only object resolution and stream decoding; pdf-lib and
 * streaming validators use the same walker.
 *
 * @module document-pdf/pdf-resource-walker
 */

import { formatErrorMessage } from '@publix/dto';
import {
  normalizeDeviceColorSpaceName,
  readContentOperations,
  type ContentOperand,
  type ContentOperation,
} from './pdf-content-reader.js';
import {
  decodePdfStreamBytes,
  MAX_INDIRECT_REF_DEPTH,
  MAX_PDF_NAME_BYTES,
} from './pdfx4/pdf-stream-decode.js';
import { parseJpxStream } from './pdfx4/jpx-parser.js';
import { decodePdfTextBytes } from './pdf-object-tree.js';
import {
  CID_BYTE_STRIDE,
  FONT_FLAG_SYMBOLIC,
  MAX_CS_DEPTH,
  collectType3GlyphNames,
  createGStateTracker,
  createInitialContentGState,
  checkPdfNameRaw,
  checkSubsetFontName,
  convertContentOperandToRuleNode,
  evaluateContentOperations,
  evaluateExtGState,
  evaluateFinalColorSpace,
  evaluateImageAlternates,
  evaluateJpxImage,
  evaluateCatalogPerms,
  evaluateMetadataStreamDict,
  evaluateOcProperties,
  evaluateStreamRules,
  evaluateTransparencyGroupColorSpace,
  evaluateTrueTypeEncoding,
  extractFilterNames,
  extractFontCodes,
  extractTextOperandStrings,
  getPdfNameByteLength,
  getRuleEntries,
  getRuleName,
  getRuleNumber,
  inspectColorSpaceForRgb,
  inspectInlineColorSpaceForRgb,
  isExplicitNull,
  readTtfCmapEncodings,
  readTtfMaxpNumGlyphs,
  resolveSimpleEncodingGlyphName,
  validateCieColorSpaceParams,
  validateEmbeddedFontProgramHeader,
  validateIndexedColorSpace,
  type ContentGState,
  type ContentRuleContext,
  type OcConfigInfo,
  type OcGroupInfo,
  type OcUsageEventInfo,
  type ResolvedColorSpace,
  type ResolvedContentXObject,
  type ResolvedExtGState,
  type ResolvedFont,
  type RuleNode,
  type RuleViolation,
} from './pdfx4/rules.js';
import { parseCffCidToGid, parseCffFont } from './pdfx4/cff-parser.js';
import { loadPredefinedCmap } from './pdfx4/cjk-cmaps/index.js';
import { parseCmapBytes, type CmapCidSystemInfo, type ParsedCmap } from './pdfx4/cmap-parser.js';
import {
  extractSimpleFontGlyphs,
  parseTrueTypeCmapGlyphNameLookup,
  parseTrueTypeGlyphNameToGid,
  readTtfNonEmptyGlyphIds,
} from './pdfx4/simple-font-glyphs.js';
import {
  evaluateFontGlyphWidths,
  extractCffGlyphWidths,
  extractSfntGlyphWidths,
  parseCffSimpleGlyphNameToGid,
  parseCidWidthEntries,
  type PdfFontWidthDeclaration,
  type RawCidWidthItem,
} from './pdfx4/font-widths.js';
import type { SpotColorPolicy } from './pdfx4/types.js';
import {
  createSpotColorRegistry,
  validateIccProfileBytes,
  type SpotColorRegistryState,
} from './pdfx4/spot-color-registry.js';
import {
  evaluateX1aFinalColorSpace,
  evaluateX1aFontFile3,
  evaluateX1aImage,
  evaluateX1aShading,
  evaluateX1aTransparency,
  evaluateX1aXObject,
} from './pdfx1a/rules.js';
import type { PdfxProfile } from './pdfx/types.js';
import type { Pdfx1aVersion } from './pdfx1a/types.js';

/** Stream node type alias. */
export type RuleNodeStream = Extract<RuleNode, { kind: 'stream' }>;

/** Collected Image `/Alternates` entry metadata (re-exported type alias for walker consumers). */
export type ImageAlternateEntryInfo = import('./pdfx4/rules.js').ImageAlternateEntryInfo;
/** Collected Image `/Alternates` structure (re-exported type alias for walker consumers). */
export type ImageAlternatesInfo = import('./pdfx4/rules.js').ImageAlternatesInfo;
/** Collected JPXDecode Image XObject metadata (re-exported type alias for walker consumers). */
export type JpxImageInfo = import('./pdfx4/rules.js').JpxImageInfo;
/** Collected PDF/X-4p `/DestOutputProfileRef` metadata. */
export type OutputIntentProfileRefInfo = import('./pdfx4/rules.js').OutputIntentProfileRefInfo;

/** Reader abstraction for the shared walker. */
export type PdfNodeReader = {
  /** Resolves an indirect reference node to its target object. */
  resolve: (node: RuleNode) => Promise<RuleNode>;
  /** Decodes a stream node payload (applying filters). */
  decodeStream: (node: RuleNodeStream) => Promise<Buffer>;
  /** Reads the encoded raw stream payload bytes without applying any filter. */
  readRawStream?: (node: RuleNodeStream) => Promise<Buffer>;
};

/** Page collected from the page tree with inherited entries merged. */
export type CollectedPage = {
  page: RuleNode;
  effectiveEntries: Map<string, RuleNode>;
  resources: RuleNode | undefined;
  location: string;
};

/** Result of walking a document. */
export type WalkPdfResult = {
  violations: RuleViolation[];
  rgbFindings: Array<{ colorSpace: string; location: string }>;
  undetermined: Array<{ reason: string; location: string }>;
  /** Device colour-space usages collected in artwork mode (OutputIntent-aware artwork inspection). */
  artworkDeviceColorSpaces: Array<{ colorSpace: string; location: string }>;
  /** Collected JPXDecode Image XObject metadata. */
  jpxImages: JpxImageInfo[];
  spotRegistry: SpotColorRegistryState;
  /** True when at least one TrapNet annotation was encountered in final mode. */
  hasTrapNetAnnotation: boolean;
  /** Indirect `/Metadata` references or direct metadata locations already inspected. */
  inspectedMetadataRefs: ReadonlySet<string>;
};

type PageColorUsage = {
  separationPlates: Set<string>;
  otherColorants: boolean;
};

/** Options controlling walker mode and document policy. */
export type WalkPdfOptions = {
  mode: 'final' | 'artwork';
  /** PDF/X profile selecting rule set (default `pdfx4`). */
  profile?: PdfxProfile;
  /** PDF/X-1a edition used when `profile` is `'pdfx1a'` (default `'2001'`). */
  pdfx1aVersion?: Pdfx1aVersion;
  outputIntentProfileId?: string;
  /** Expected OutputIntent colour space used for TrapNet `/PCM` matching (default `DeviceCMYK`). */
  outputIntentColorSpace?: string;
  /** OutputIntent conformance mode (`'PDF/X-4'` or `'PDF/X-4p'`). */
  outputIntentConformance?: string;
  spotColorPolicy?: SpotColorPolicy;
  /** Only process the first page (artwork detection contract). */
  firstPageOnly?: boolean;
  /** Skip catalog-level interactive action checks (used for embedded artwork snippets). */
  skipCatalogActions?: boolean;
  /**
   * When true, permits ISO 15930-7 §6.17 compliant non-action annotations
   * (`PrinterMark`, `TrapNet`, or annotations positioned outside `BleedBox`/`TrimBox`).
   * Default `false` (strict mode: zero annotations allowed).
   */
  allowNonPrintingAnnots?: boolean;
  /** Explicit opt-in for JPXDecode image streams in PDF/X-4 validation (§6.27). Default false. */
  allowJpxDecode?: boolean;
};

type WalkState = {
  reader: PdfNodeReader;
  mode: 'final' | 'artwork';
  profile: PdfxProfile;
  pdfx1aVersion: Pdfx1aVersion;
  violations: RuleViolation[];
  rgbFindings: Array<{ colorSpace: string; location: string }>;
  undetermined: Array<{ reason: string; location: string }>;
  artworkDeviceColorSpaces: Array<{ colorSpace: string; location: string }>;
  jpxImages: JpxImageInfo[];
  spotRegistry: SpotColorRegistryState;
  outputIntentProfileId?: string;
  allowJpxDecode: boolean;
  outputIntentColorSpace: string;
  outputIntentConformance?: string;
  spotColorPolicy: SpotColorPolicy;
  seenFontTags: Map<string, string>;
  activeFormKeys: Set<string>;
  /** Memoizes `(siteKey, gstateKey, qDepth)` so diamond DAGs do not blow up exponentially. */
  visitedInvocations: Set<string>;
  /** Tracks resource content sites already visited via execution sites. */
  visitedContentSites: Set<string>;
  /** Caches built scopes per resolved resource dictionary so static checks run once. */
  formScopeCache: WeakMap<RuleNode, ResolvedScope>;
  /** Tracks scopes whose unreferenced resources have already been processed. */
  processedUnrefScopes: WeakSet<ResolvedScope>;
  /** Tracks nodes already scanned for >127-byte PDF names (`R-STRUCT-LIMIT`). */
  checkedNameNodes: WeakSet<RuleNode>;
  /** Caches resolved ICCBased `/Alternate` colour space per `(iccStreamId, scopeId)` key. */
  evaluatedIccAlternateIds: Map<string, ResolvedColorSpace>;
  /** Caches resolved `/Alternate` colour space for anonymous ICCBased profile streams per scope. */
  evaluatedIccAlternateStreams: WeakMap<RuleNode, Map<number, ResolvedColorSpace>>;
  /** Tracks cached ICCBased `/Alternate` colour spaces already reported in standalone position. */
  reportedStandaloneIccAlts: WeakSet<ResolvedColorSpace>;
  /** Caches static font validation per indirect `objectId` so shared fonts emit violations once. */
  resolvedFontsByObjectId: Map<string, ResolvedFont>;
  /** Tracks stream nodes already validated by `runStreamRules` (plain stream mode). */
  evaluatedStreamRules: WeakSet<RuleNodeStream>;
  /** Tracks stream nodes already validated by `runStreamRules` (XObject mode). */
  evaluatedXObjectStreamRules: WeakSet<RuleNodeStream>;
  /** Tracks Image XObject streams whose `/Alternates` structure was already evaluated. */
  evaluatedImageAlternateStreams: WeakSet<RuleNodeStream>;
  /** Tracks indirect stream IDs already validated by `runStreamRules`, keyed by `${id}:${kind}`. */
  evaluatedStreamRuleIds: Set<string>;
  /** Document-wide index of deferred Type3 fonts so inherited fonts keep caller gstate across scopes. */
  deferredFontsByObjectId: Map<string, DeferredFont>;
  /** Set of OCG ref keys registered in Catalog `/OCProperties /OCGs`, when `/OCProperties` exists. */
  registeredOcgs?: Set<string>;
  /** Deduplicates optional-content usage diagnostics for repeated scope/object visits. */
  reportedOcUsageKeys: Set<string>;
  /** Used character codes/CIDs per font for ISO 15930-7 §6.5.3 width validation. */
  fontUsedCodes: Map<string, { font: ResolvedFont; codes: Set<number> }>;
  fontObjectUsageKeys: WeakMap<ResolvedFont, string>;
  nextFontUsageKey: number;
  /** Per-page painted colour-space usage for pre-separated PDF detection. */
  currentPageColorUsage?: PageColorUsage;
  documentPageColorUsages: PageColorUsage[];
  /** True when the current page actually paints transparency. */
  currentPageUsesTransparency: boolean;
  /** >0 while validating unreferenced resources (suppresses page-usage tracking). */
  suppressPageTransparencyDepth: number;
  /** True when a TrapNet annotation was found (drives validate-pdfx4 Trapped check). */
  hasTrapNetAnnotation: boolean;
  /** Monotonic ID assigned to each distinct {@link ResolvedScope} for memoization. */
  nextScopeId: number;
  /** Indirect `/Metadata` references or direct metadata locations already inspected. */
  inspectedMetadataRefs: Set<string>;
};

type RawResourceEntry = { node: RuleNode; objectId?: string };

type RawScope = {
  colorSpaceEntries: Map<string, RuleNode>;
  fontNodes: Map<string, RawResourceEntry>;
  extGStateNodes: Map<string, RawResourceEntry>;
  xObjectNodes: Map<string, RawResourceEntry>;
  patternNodes: Map<string, RawResourceEntry>;
  shadingNodes: Map<string, RawResourceEntry>;
  propertyEntries: Map<string, RuleNode>;
};

type DeferredFont = { fontNode: RuleNode; objectId: string; location: string; ownerScope: ResolvedScope };

type ResolvedScope = {
  scopeId: number;
  raw: RawScope;
  location: string;
  colorSpaces: Map<string, ResolvedColorSpace>;
  fonts: Map<string, ResolvedFont>;
  deferredFonts: DeferredFont[];
  deferredFontsByObjectId: Map<string, DeferredFont>;
  extGStates: Map<string, ResolvedExtGState>;
  xObjects: Map<string, ResolvedContentXObject>;
  shadings: Map<string, ResolvedColorSpace>;
  /** Per-scope cache of canonicalized named `/ColorSpace` nodes for inline spot consistency. */
  canonicalColorSpaceCache: Map<string, RuleNode>;
};

type InvocationRequest =
  | { kind: 'form'; name: string; gstate: ContentGState; qDepth: number }
  | { kind: 'pattern'; name: string; gstate: ContentGState; qDepth: number }
  | { kind: 'type3'; font: ResolvedFont; gstate: ContentGState; qDepth: number; glyphNames?: ReadonlySet<string> }
  | { kind: 'smaskG'; name: string; gstate: ContentGState; qDepth: number };

/** Maximum cumulative decoded byte size permitted across a page's `/Contents` streams (128 MiB). */
export const MAX_PAGE_CONTENTS_BYTES = 128 * 1024 * 1024;

/** Internal recursion cap for deep spot-colour tree normalization (distinct from PDF 1.6 Appendix C.1 limits). */
const MAX_DEEP_INSPECT_DEPTH = 16;
const MAX_OUTLINE_DEPTH = 64;
const MAX_PAGES_TREE_DEPTH = 64;
const MAX_NAME_CHECK_DEPTH = 64;
const MAX_LOGGED_NAME_CHARS = 32;
const PATTERN_TYPE_TILING = 1;
const PATTERN_TYPE_SHADING = 2;
const MAX_SIMPLE_ENCODING_CODE = 255;

const LF_BUFFER = Buffer.from('\n', 'latin1');
const FONT_FILE_KEYS = ['FontFile', 'FontFile2', 'FontFile3'] as const;
const INHERITED_PAGE_KEYS = ['Resources', 'MediaBox', 'CropBox', 'Rotate'] as const;
const PAGE_OWN_BOX_KEYS = ['BleedBox', 'TrimBox', 'ArtBox'] as const;
const CATALOG_PROHIBITED_ACTION_KEYS = ['OpenAction', 'AA'] as const;
const NAMES_PROHIBITED_KEYS = ['JavaScript', 'AlternatePresentations'] as const;
const MAX_OC_VISIBILITY_DEPTH = 32;
const ANNOT_FLAG_PRINT = 4;
const PROHIBITED_ANNOT_SUBTYPES: ReadonlySet<string> = new Set([
  'Widget', 'FileAttachment', 'Sound', 'Movie', 'Screen', '3D', 'RichMedia',
]);

/** Adobe predefined CJK CMaps permitted in PDF/X-4 (ISO 32000-1 Table 118). */
const PREDEFINED_CJK_CMAPS: ReadonlySet<string> = new Set([
  'Identity-H',
  'Identity-V',
  // Korea1
  'KSC-EUC-H', 'KSC-EUC-V', 'KSC-H', 'KSC-V', 'KSCms-UHC-H', 'KSCms-UHC-V',
  'KSCms-UHC-HW-H', 'KSCms-UHC-HW-V', 'KSCpc-EUC-H', 'UniKS-UCS2-H', 'UniKS-UCS2-V',
  'UniKS-UTF16-H', 'UniKS-UTF16-V', 'Adobe-Korea1-UCS2',
  // Japan1
  '83pv-RKSJ-H', '90ms-RKSJ-H', '90ms-RKSJ-V', '90msp-RKSJ-H', '90msp-RKSJ-V',
  '90pv-RKSJ-H', 'Add-RKSJ-H', 'Add-RKSJ-V', 'EUC-H', 'EUC-V', 'Ext-RKSJ-H',
  'Ext-RKSJ-V', 'H', 'V', 'UniJIS-UCS2-H', 'UniJIS-UCS2-V', 'UniJIS-UCS2-HW-H',
  'UniJIS-UCS2-HW-V', 'UniJIS-UTF16-H', 'UniJIS-UTF16-V', 'Adobe-Japan1-UCS2',
  // GB1
  'GB-EUC-H', 'GB-EUC-V', 'GBpc-EUC-H', 'GBpc-EUC-V', 'GBK-EUC-H', 'GBK-EUC-V',
  'GBKp-EUC-H', 'GBKp-EUC-V', 'GBK2K-H', 'GBK2K-V', 'UniGB-UCS2-H', 'UniGB-UCS2-V',
  'UniGB-UTF16-H', 'UniGB-UTF16-V', 'Adobe-GB1-UCS2',
  // CNS1
  'B5pc-H', 'B5pc-V', 'HKscs-B5-H', 'HKscs-B5-V', 'ETen-B5-H', 'ETen-B5-V',
  'ETenms-B5-H', 'ETenms-B5-V', 'CNS-EUC-H', 'CNS-EUC-V', 'UniCNS-UCS2-H',
  'UniCNS-UCS2-V', 'UniCNS-UTF16-H', 'UniCNS-UTF16-V', 'Adobe-CNS1-UCS2',
]);

/** Allowed `/FontFile3` `/Subtype` values per font subtype (PDF Reference 1.6 Table 5.23). */
const ALLOWED_FONT_FILE3_SUBTYPES: Readonly<Record<string, ReadonlySet<string>>> = {
  Type1: new Set(['Type1C', 'OpenType']),
  MMType1: new Set(['Type1C', 'OpenType']),
  TrueType: new Set(['OpenType']),
  CIDFontType2: new Set(['OpenType']),
  CIDFontType0: new Set(['CIDFontType0C', 'OpenType']),
};

const EMPTY_RAW_SCOPE: RawScope = {
  colorSpaceEntries: new Map(),
  fontNodes: new Map(),
  extGStateNodes: new Map(),
  xObjectNodes: new Map(),
  patternNodes: new Map(),
  shadingNodes: new Map(),
  propertyEntries: new Map(),
};

/**
 * Allowed embedded FontFile* keys per font subtype (PDF Reference 1.6 Table 5.19).
 * `FontFile3` is additionally restricted to `/Subtype /OpenType` for TrueType / CIDFontType2.
 */
const ALLOWED_FONT_FILE_KEYS: Readonly<Record<string, ReadonlySet<'FontFile' | 'FontFile2' | 'FontFile3'>>> = {
  Type1: new Set(['FontFile', 'FontFile3']),
  MMType1: new Set(['FontFile', 'FontFile3']),
  TrueType: new Set(['FontFile2', 'FontFile3']),
  CIDFontType2: new Set(['FontFile2', 'FontFile3']),
  CIDFontType0: new Set(['FontFile3']),
};

/**
 * Records a failure explicitly according to walker mode (`undetermined` in artwork,
 * rule violation in final).
 *
 * @param ws - Walk state.
 * @param ruleId - Rule ID used in final mode.
 * @param message - Diagnostic message.
 * @param location - PDF object/content location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const reportError = (ws: WalkState, ruleId: string, message: string, location: string): void => {
  if (ws.mode === 'artwork') {
    ws.undetermined.push({ reason: message, location });
  } else {
    ws.violations.push({ ruleId, message, objectRef: location });
  }
};

/**
 * Dereferences indirect PDF reference chains and throws on cycles, excessive depth, or dangling refs.
 *
 * @param reader - Object reader.
 * @param node - Starting node.
 * @param depth - Initial recursion counter.
 * @returns Resolved non-reference node.
 * @throws {Error} When reference chain cycles, exceeds {@link MAX_INDIRECT_REF_DEPTH}, or targets a dangling ref.
 */
const resolveDeref = async (reader: PdfNodeReader, node: RuleNode, depth = 0): Promise<RuleNode> => {
  let current = node;
  let d = depth;
  const seen = new Set<string>();
  while (current.kind === 'ref') {
    const prevId = current.id;
    if (seen.has(prevId)) throw new Error(`cyclic PDF reference detected at ${prevId}`);
    seen.add(prevId);
    if (d++ > MAX_INDIRECT_REF_DEPTH) {
      throw new Error(`PDF reference chain too deep (limit ${MAX_INDIRECT_REF_DEPTH})`);
    }
    current = await reader.resolve(current);
    if (current.kind === 'null' && current.danglingRef === true) {
      throw new Error(`dangling PDF reference ${prevId}`);
    }
  }
  return current;
};

/**
 * Appends rule violations to the active walk state.
 *
 * @param ws - Walk state.
 * @param violations - Violations to record.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const addViolations = (ws: WalkState, violations: RuleViolation[]): void => {
  for (const v of violations) ws.violations.push(v);
};

/**
 * Resolves an indirect `/Group` entry before X-1a transparency evaluation so
 * ISO 15930-4 §6.16 transparency-group detection also sees indirect groups.
 *
 * @param ws - Walk state.
 * @param node - Dict/stream node carrying `/Group`.
 * @param groupRaw - Raw `/Group` entry value.
 * @returns Node with resolved `/Group`, or unchanged node.
 * @throws This function does not throw.
 */
const resolveGroupEntryForX1a = async (
  ws: WalkState,
  node: RuleNode,
  groupRaw: RuleNode | undefined,
): Promise<RuleNode> => {
  if (ws.profile !== 'pdfx1a' || groupRaw === undefined) return node;
  if (node.kind !== 'dict' && node.kind !== 'stream') return node;
  try {
    const resolved = await resolveDeref(ws.reader, groupRaw);
    if (resolved === groupRaw) return node;
    const nextEntries = new Map(node.entries);
    nextEntries.set('Group', resolved);
    return { ...node, entries: nextEntries };
  } catch {
    return node;
  }
};

/**
 * Builds a deterministic memoization key for a resolved colour space.
 *
 * @param cs - Resolved colour space.
 * @returns Compact key string.
 * @throws This function does not throw.
 */
const serializeColorSpaceKey = (cs: ResolvedColorSpace): string => {
  switch (cs.kind) {
    case 'device': return `d:${cs.name}`;
    case 'calrgb': return 'calrgb';
    case 'calgray': return 'calgray';
    case 'lab': return 'lab';
    case 'icc': return `icc:${cs.channels}:${cs.colorSpace}:${cs.profileId ?? ''}`;
    case 'indexed': return `idx(${serializeColorSpaceKey(cs.base)})`;
    case 'pattern': return cs.base === undefined ? 'pat' : `pat(${serializeColorSpaceKey(cs.base)})`;
    case 'shading': return `sh(${serializeColorSpaceKey(cs.colorSpace)})`;
    case 'separation': return `sep:${cs.name}(${serializeColorSpaceKey(cs.alternate)})`;
    case 'devicen': return `dn:${cs.names.join(',')}(${serializeColorSpaceKey(cs.alternate)})`;
    case 'unknown': return `unk:${cs.reason}`;
  }
};

/**
 * Serializes tracked graphics state for DAG invocation memoization.
 *
 * @param gs - Current graphics state snapshot.
 * @returns Deterministic key string.
 * @throws This function does not throw.
 */
const serializeGStateKey = (gs: ContentGState): string =>
  [
    serializeColorSpaceKey(gs.fillCS),
    serializeColorSpaceKey(gs.strokeCS),
    gs.overprintFill ? '1' : '0',
    gs.overprintStroke ? '1' : '0',
    String(gs.opm),
    gs.font?.objectId ?? gs.font?.key ?? '',
    String(gs.textRenderMode),
  ].join('|');

/**
 * Checks whether a resolved colour space tree contains `CalRGB`.
 *
 * Used in `final` mode so standalone `ICCBased` evaluation (which permits
 * `CalRGB`) does not mark a shared `CalRGB` `/Alternate` as already reported
 * before a `Separation`/`DeviceN` spot colour inspects it.
 *
 * @param cs - Resolved colour space.
 * @returns True when `CalRGB` appears anywhere in the tree.
 * @throws This function does not throw.
 */
const containsCalRgb = (cs: ResolvedColorSpace): boolean => {
  switch (cs.kind) {
    case 'calrgb': return true;
    case 'icc': return cs.alternate !== undefined && containsCalRgb(cs.alternate);
    case 'indexed': return containsCalRgb(cs.base);
    case 'pattern': return cs.base !== undefined && containsCalRgb(cs.base);
    case 'shading': return containsCalRgb(cs.colorSpace);
    case 'separation': return containsCalRgb(cs.alternate);
    case 'devicen': {
      if (containsCalRgb(cs.alternate)) return true;
      // Note: /Attributes /Colorants are resolved and checked separately during spot registration.
      return false;
    }
    default: return false;
  }
};

/**
 * Recursively strips already-reported ICCBased `/Alternate` colour spaces so
 * shared profiles never emit duplicate findings/violations across wrappers
 * (`Indexed`, `Pattern`, `Shading`, `Separation`, `DeviceN`).
 *
 * @param cs - Resolved colour space.
 * @param mode - Active walker mode (`final` or `artwork`).
 * @param reported - Set of ICC `/Alternate` colour spaces already reported.
 * @param isSpotAlternate - True when inside a `Separation`/`DeviceN` alternate.
 * @returns Deduplicated colour space tree.
 * @throws This function does not throw.
 */
const stripReportedIccAlternates = (
  cs: ResolvedColorSpace,
  mode: 'final' | 'artwork',
  reported: WeakSet<ResolvedColorSpace>,
  isSpotAlternate = false,
): ResolvedColorSpace => {
  switch (cs.kind) {
    case 'icc': {
      if (cs.alternate === undefined) return cs;
      // Standalone final evaluation permits CalRGB, so never suppress it for later spot checks.
      if (mode === 'final' && !isSpotAlternate && containsCalRgb(cs.alternate)) {
        return cs;
      }
      if (reported.has(cs.alternate)) {
        const { alternate: _omitted, ...rest } = cs;
        return rest;
      }
      reported.add(cs.alternate);
      const strippedAlt = stripReportedIccAlternates(cs.alternate, mode, reported, isSpotAlternate);
      return strippedAlt === cs.alternate ? cs : { ...cs, alternate: strippedAlt };
    }
    case 'indexed': {
      const base = stripReportedIccAlternates(cs.base, mode, reported, isSpotAlternate);
      return base === cs.base ? cs : { ...cs, base };
    }
    case 'pattern': {
      if (cs.base === undefined) return cs;
      const base = stripReportedIccAlternates(cs.base, mode, reported, isSpotAlternate);
      return base === cs.base ? cs : { ...cs, base };
    }
    case 'shading': {
      const colorSpace = stripReportedIccAlternates(cs.colorSpace, mode, reported, isSpotAlternate);
      return colorSpace === cs.colorSpace ? cs : { ...cs, colorSpace };
    }
    case 'separation': {
      const alternate = stripReportedIccAlternates(cs.alternate, mode, reported, true);
      return alternate === cs.alternate ? cs : { ...cs, alternate };
    }
    case 'devicen': {
      const alternate = stripReportedIccAlternates(cs.alternate, mode, reported, true);
      return alternate === cs.alternate ? cs : { ...cs, alternate };
    }
    default:
      return cs;
  }
};

/**
 * Evaluates a resolved colour space in the active walk mode (`artwork` or `final`)
 * and appends any RGB findings, undetermined reasons, or rule violations to `ws`.
 *
 * @param ws - Walk state.
 * @param cs - Resolved colour space to evaluate.
 * @param location - Diagnostic PDF object/content location.
 * @param colorSpaces - Optional scope colour-space map for named references.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const collectArtworkDeviceColorSpaces = (
  cs: ResolvedColorSpace,
  out: Array<{ colorSpace: string; location: string }>,
  location: string,
): void => {
  switch (cs.kind) {
    case 'device':
      if (cs.name === 'DeviceCMYK' || cs.name === 'DeviceGray' || cs.name === 'DeviceRGB') {
        out.push({ colorSpace: cs.name, location });
      }
      break;
    case 'icc':
      if (cs.alternate !== undefined) collectArtworkDeviceColorSpaces(cs.alternate, out, location);
      break;
    case 'indexed':
      collectArtworkDeviceColorSpaces(cs.base, out, location);
      break;
    case 'pattern':
      if (cs.base !== undefined) collectArtworkDeviceColorSpaces(cs.base, out, location);
      break;
    case 'shading':
      collectArtworkDeviceColorSpaces(cs.colorSpace, out, location);
      break;
    case 'separation':
      collectArtworkDeviceColorSpaces(cs.alternate, out, location);
      break;
    case 'devicen':
      collectArtworkDeviceColorSpaces(cs.alternate, out, location);
      break;
    default:
      break;
  }
};

const recordColorSpaceResult = (
  ws: WalkState,
  cs: ResolvedColorSpace,
  location: string,
  colorSpaces?: Map<string, ResolvedColorSpace>,
): void => {
  const effectiveCs = stripReportedIccAlternates(cs, ws.mode, ws.reportedStandaloneIccAlts);
  if (ws.mode === 'artwork') {
    const finding = inspectColorSpaceForRgb(effectiveCs);
    if (finding.rgb !== null) ws.rgbFindings.push({ colorSpace: finding.rgb, location });
    if (finding.undetermined !== null) ws.undetermined.push({ reason: finding.undetermined, location });
    collectArtworkDeviceColorSpaces(effectiveCs, ws.artworkDeviceColorSpaces, location);
    return;
  }
  const finalCtx = {
    location,
    ...(colorSpaces !== undefined && { colorSpaces }),
    ...(ws.outputIntentProfileId !== undefined && { outputIntentProfileId: ws.outputIntentProfileId }),
    outputIntentColorSpace: ws.outputIntentColorSpace,
    ...(ws.outputIntentConformance !== undefined && { outputIntentConformance: ws.outputIntentConformance }),
    spotColorPolicy: ws.spotColorPolicy,
    spotRegistry: ws.spotRegistry,
    profile: ws.profile,
    pdfx1aVersion: ws.pdfx1aVersion,
  };
  ws.violations.push(
    ...(ws.profile === 'pdfx1a'
      ? evaluateX1aFinalColorSpace(effectiveCs, finalCtx, ws.pdfx1aVersion)
      : evaluateFinalColorSpace(effectiveCs, finalCtx)),
  );
};

/**
 * Checks a single raw PDF name against {@link MAX_PDF_NAME_BYTES} in final mode.
 *
 * @param ws - Walk state.
 * @param value - Decoded name text.
 * @param raw - Optional raw escaped name text without leading slash.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkNameByteLimit = (ws: WalkState, value: string, raw: string | undefined, location: string): void => {
  if (ws.mode !== 'final') return;
  const byteLength = getPdfNameByteLength(value, raw);
  if (byteLength > MAX_PDF_NAME_BYTES) {
    ws.violations.push({
      ruleId: 'R-STRUCT-LIMIT',
      message: `PDF name exceeds ${MAX_PDF_NAME_BYTES} bytes (${byteLength} bytes: ${(raw ?? value).slice(0, MAX_LOGGED_NAME_CHARS)}...)`,
      objectRef: location,
    });
  }
};

/**
 * Checks all PDF name values and dictionary keys within a visited node tree
 * for `R-STRUCT-LIMIT` (>127 decoded bytes). Only visited nodes are scanned so
 * unvisited pages (e.g. page 2+ under `firstPageOnly: true`) never leak errors.
 *
 * @param ws - Walk state.
 * @param node - Visited node.
 * @param location - Diagnostic location.
 * @param depth - Current recursion depth.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkNodeNameLimits = (ws: WalkState, node: RuleNode, location: string, depth = 0): void => {
  if (ws.mode !== 'final') return;
  if (depth > MAX_NAME_CHECK_DEPTH) {
    ws.violations.push({
      ruleId: 'R-STRUCT-LIMIT',
      message: `PDF object nesting depth exceeds ${MAX_NAME_CHECK_DEPTH} during name-limit check`,
      objectRef: location,
    });
    return;
  }
  if (node.kind === 'name') {
    checkNameByteLimit(ws, node.value, node.raw, location);
    return;
  }
  if (node.kind !== 'array' && node.kind !== 'dict' && node.kind !== 'stream') return;
  if (ws.checkedNameNodes.has(node)) return;
  ws.checkedNameNodes.add(node);
  if (node.kind === 'array') {
    for (const item of node.items) checkNodeNameLimits(ws, item, location, depth + 1);
    return;
  }
  for (const [key, value] of node.entries) {
    checkNameByteLimit(ws, key, node.rawKeys?.get(key), location);
    checkNodeNameLimits(ws, value, `${location}/${key}`, depth + 1);
  }
};

/**
 * Dereferences a stream's `/Filter` entry (and array items) before passing it
 * to {@link evaluateStreamRules}.
 *
 * @param reader - Object reader.
 * @param stream - Stream node to inspect.
 * @returns Shallow copy of `stream` with `/Filter` dereferenced when present.
 * @throws {Error} When indirect `/Filter` resolution fails.
 */
const derefStreamFilter = async (
  reader: PdfNodeReader,
  stream: RuleNodeStream,
): Promise<RuleNodeStream> => {
  const filter = stream.entries.get('Filter');
  if (filter === undefined) return stream;
  const resolved = await resolveDeref(reader, filter);
  let normalized: RuleNode = resolved;
  if (resolved.kind === 'array') {
    const items: RuleNode[] = [];
    for (const item of resolved.items) items.push(await resolveDeref(reader, item));
    normalized = { kind: 'array', items };
  }
  if (normalized === filter) return stream;
  const entries = new Map(stream.entries);
  entries.set('Filter', normalized);
  return { ...stream, entries };
};

/**
 * Marks a stream (and optionally its resource kind) as having already passed
 * `runStreamRules` so shared streams are not evaluated repeatedly.
 *
 * @param ws - Current walk state.
 * @param stream - Stream rule node.
 * @param resourceKind - `'xobject'` when checking XObject stream rules, else `undefined`.
 * @returns `true` if newly marked (caller should run rules), `false` if already evaluated.
 * @throws This function does not throw.
 */
const markStreamRulesEvaluated = (
  ws: WalkState,
  stream: RuleNodeStream,
  resourceKind: 'xobject' | undefined,
): boolean => {
  const seenSet = resourceKind === 'xobject' ? ws.evaluatedXObjectStreamRules : ws.evaluatedStreamRules;
  const streamKey = stream.id !== undefined ? `${stream.id}:${resourceKind ?? 'stream'}` : undefined;
  if (seenSet.has(stream) || (streamKey !== undefined && ws.evaluatedStreamRuleIds.has(streamKey))) {
    return false;
  }
  seenSet.add(stream);
  if (streamKey !== undefined) ws.evaluatedStreamRuleIds.add(streamKey);
  return true;
};

/**
 * Evaluates stream rules once per stream object after dereferencing `/Filter`
 * indirect references.
 *
 * @param ws - Walk state.
 * @param stream - Stream node to validate.
 * @param location - Diagnostic location.
 * @param options - Optional `resourceKind` hint.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const runStreamRules = async (
  ws: WalkState,
  stream: RuleNodeStream,
  location: string,
  options: { resourceKind?: 'xobject' } = {},
): Promise<void> => {
  if (ws.mode !== 'final') return;
  await inspectObjectMetadata(ws, stream, location);
  if (!markStreamRulesEvaluated(ws, stream, options.resourceKind)) return;
  try {
    const normalized = await derefStreamFilter(ws.reader, stream);
    addViolations(ws, evaluateStreamRules(normalized, location, {
      ...options,
      profile: ws.profile,
      pdfx1aVersion: ws.pdfx1aVersion,
      allowJpxDecode: ws.allowJpxDecode,
    }));
  } catch (error) {
    reportError(ws, 'R-FILTER', `Cannot resolve stream /Filter: ${formatErrorMessage(error, String(error))}`, location);
  }
};

/**
 * Decodes a stream node's payload for structural comparison, reporting errors explicitly.
 *
 * @param ws - Walk state.
 * @param node - Stream node (or ref).
 * @param location - Diagnostic location.
 * @returns Stream node annotated with `decodedBytes` when decoding succeeds.
 * @throws {Error} When resolving an indirect stream reference fails.
 */
const annotateStreamNode = async (
  ws: WalkState,
  node: RuleNode,
  location: string,
): Promise<RuleNode> => {
  const resolved = await resolveDeref(ws.reader, node);
  if (resolved.kind !== 'stream') return resolved;
  if (resolved.decodedBytes !== undefined) return resolved;
  try {
    const decodedBytes = await ws.reader.decodeStream(resolved);
    return { ...resolved, decodedBytes };
  } catch (error) {
    reportError(ws, 'R-CS-SPOT-CONSISTENCY', `cannot decode stream for inspection: ${formatErrorMessage(error, String(error))}`, location);
    return resolved;
  }
};

/**
 * Resolves a node tree deeply for spot-colour structural comparison (with DAG backtracking).
 *
 * @param ws - Walk state.
 * @param node - Root node to resolve.
 * @param location - Diagnostic location.
 * @param depth - Current recursion depth.
 * @param seen - Active indirect-reference ancestor chain for cycle detection.
 * @returns Deeply resolved rule node.
 * @throws This function does not throw.
 */
const resolveTreeDeep = async (
  ws: WalkState,
  node: RuleNode,
  location: string,
  depth = 0,
  seen = new Set<string>(),
): Promise<RuleNode> => {
  const refId = node.kind === 'ref' ? node.id : undefined;
  if (refId !== undefined && seen.has(refId)) return { kind: 'ref', id: refId };
  if (refId !== undefined) seen.add(refId);
  try {
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(ws.reader, node);
    } catch (error) {
      reportError(ws, 'R-CS-SPOT-CONSISTENCY', `cannot resolve reference: ${formatErrorMessage(error, String(error))}`, location);
      return node;
    }
    if (resolved.kind === 'ref') return resolved;
    checkNodeNameLimits(ws, resolved, location);
    if (resolved.kind === 'stream') {
      await runStreamRules(ws, resolved, `${location}/stream`);
      const annotated = ws.mode === 'final'
        ? await annotateStreamNode(ws, resolved, `${location}/stream`)
        : resolved;
      if (annotated.kind !== 'stream') return annotated;
      if (depth >= MAX_DEEP_INSPECT_DEPTH) {
        reportError(ws, 'R-STRUCT-LIMIT', `Object tree depth exceeded ${MAX_DEEP_INSPECT_DEPTH} during deep inspection`, location);
        return annotated;
      }
      const entries = new Map<string, RuleNode>();
      for (const [key, value] of annotated.entries) {
        if (key === 'Length' || key === 'Filter' || key === 'DecodeParms') {
          entries.set(key, value);
          continue;
        }
        entries.set(key, await resolveTreeDeep(ws, value, `${location}/${key}`, depth + 1, seen));
      }
      return { ...annotated, entries };
    }
    if (depth >= MAX_DEEP_INSPECT_DEPTH) {
      if (resolved.kind === 'array' || resolved.kind === 'dict') {
        reportError(ws, 'R-STRUCT-LIMIT', `Object tree depth exceeded ${MAX_DEEP_INSPECT_DEPTH} during deep inspection`, location);
      }
      return resolved;
    }
    if (resolved.kind === 'array') {
      const items: RuleNode[] = [];
      for (const item of resolved.items) {
        items.push(await resolveTreeDeep(ws, item, location, depth + 1, seen));
      }
      return { kind: 'array', items };
    }
    if (resolved.kind === 'dict') {
      const entries = new Map<string, RuleNode>();
      for (const [key, value] of resolved.entries) {
        entries.set(key, await resolveTreeDeep(ws, value, `${location}/${key}`, depth + 1, seen));
      }
      return {
        kind: 'dict',
        entries,
        ...(resolved.rawKeys !== undefined && resolved.rawKeys.size > 0 && { rawKeys: resolved.rawKeys }),
      };
    }
    return resolved;
  } finally {
    if (refId !== undefined) seen.delete(refId);
  }
};

/**
 * Collects pages from the catalog page tree with inherited entries merged.
 *
 * @param reader - Object reader.
 * @param catalog - Resolved catalog dictionary node.
 * @returns Pages in document order.
 * @throws {Error} When the page tree is malformed.
 */
export const collectPdfPages = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
): Promise<CollectedPage[]> => {
  const catalogEntries = getRuleEntries(catalog);
  const pagesRef = catalogEntries?.get('Pages');
  if (pagesRef === undefined) throw new Error('PDF catalog has no /Pages');
  const pages: CollectedPage[] = [];
  const ancestors = new Set<string>();
  const seenPageRefs = new Set<string>();

  const visit = async (
    node: RuleNode,
    inherited: Map<string, RuleNode>,
    location: string,
    depth = 0,
  ): Promise<void> => {
    if (depth > MAX_PAGES_TREE_DEPTH) {
      throw new Error(`PDF page tree nesting depth exceeded ${MAX_PAGES_TREE_DEPTH} at ${location}`);
    }
    const key = node.kind === 'ref' ? node.id : undefined;
    if (key !== undefined) {
      if (ancestors.has(key)) {
        throw new Error(`PDF page tree cycle detected at ${location} (${key})`);
      }
      ancestors.add(key);
    }
    try {
      const resolved = await resolveDeref(reader, node);
      const entries = getRuleEntries(resolved);
      if (entries === undefined) {
        throw new Error(`Malformed page tree node at ${location}: expected dict, got ${resolved.kind}`);
      }
      const merged = new Map(inherited);
      for (const inheritedKey of INHERITED_PAGE_KEYS) {
        const value = entries.get(inheritedKey);
        if (value !== undefined) merged.set(inheritedKey, value);
      }
      const type = getRuleName(entries.get('Type'));
      if (type === 'Pages' || (type === undefined && entries.has('Kids'))) {
        const kids = await resolveDeref(reader, entries.get('Kids') ?? { kind: 'null' });
        if (kids.kind !== 'array') {
          throw new Error(`Malformed page tree /Kids at ${location}: expected array, got ${kids.kind}`);
        }
        for (let i = 0; i < kids.items.length; i++) {
          const kid = kids.items[i];
          if (kid !== undefined) await visit(kid, merged, `${location}/Kids[${i}]`, depth + 1);
        }
        return;
      }
      if (key !== undefined) {
        if (seenPageRefs.has(key)) {
          throw new Error(`Duplicate page reference ${key} detected at ${location}`);
        }
        seenPageRefs.add(key);
      }
      for (const boxKey of PAGE_OWN_BOX_KEYS) {
        const box = entries.get(boxKey);
        if (box !== undefined) merged.set(boxKey, box);
      }
      pages.push({
        page: resolved,
        effectiveEntries: merged,
        resources: merged.get('Resources'),
        location,
      });
    } finally {
      if (key !== undefined) ancestors.delete(key);
    }
  };

  await visit(pagesRef, new Map(), 'Pages');
  return pages;
};

/**
 * Reads and dereferences a named subdictionary (e.g. `ColorSpace`, `Font`) from a `/Resources` node.
 *
 * @param reader - Object reader.
 * @param resources - Optional `/Resources` dictionary node.
 * @param key - Subdictionary key name.
 * @returns Shallow copy of the subdictionary entries, or an empty map when absent.
 * @throws {Error} When the subdictionary indirect reference cannot be resolved.
 */
const readResourceSubdict = async (
  reader: PdfNodeReader,
  resources: RuleNode | undefined,
  key: string,
): Promise<Map<string, RuleNode>> => {
  const entries = getRuleEntries(resources);
  if (entries === undefined) return new Map();
  const raw = entries.get(key);
  if (raw === undefined) return new Map();
  const resolved = await resolveDeref(reader, raw);
  const subEntries = getRuleEntries(resolved);
  if (subEntries === undefined) return new Map();
  return new Map(subEntries);
};

/**
 * Resolves a single optional dictionary entry via {@link resolveDeref}.
 *
 * @param reader - Object reader.
 * @param entries - Dictionary entry map.
 * @param key - Key to look up and dereference.
 * @returns Dereferenced node or undefined when absent.
 * @throws {Error} When indirect reference resolution fails or cycles.
 */
const derefEntry = async (
  reader: PdfNodeReader,
  entries: Map<string, RuleNode>,
  key: string,
): Promise<RuleNode | undefined> => {
  const raw = entries.get(key);
  if (raw === undefined) return undefined;
  return resolveDeref(reader, raw);
};

/**
 * Inspects an object-level `/Metadata` entry on any dictionary or stream node
 * and validates the referenced metadata stream via {@link evaluateMetadataStreamDict}
 * (ISO 15930-7 §6.10.1). Active only in final PDF/X-4 validation.
 *
 * @param ws - Walk state.
 * @param ownerNode - Dictionary or stream node that may carry `/Metadata`.
 * @param ownerLocation - Diagnostic location of the owning object.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const inspectObjectMetadata = async (
  ws: WalkState,
  ownerNode: RuleNode,
  ownerLocation: string,
): Promise<void> => {
  if (ws.mode !== 'final' || ws.profile !== 'pdfx4') return;
  const entries = getRuleEntries(ownerNode);
  const rawMeta = entries?.get('Metadata');
  if (rawMeta === undefined || isExplicitNull(rawMeta)) return;
  const metaLocation = `${ownerLocation}/Metadata`;
  const dedupKey = rawMeta.kind === 'ref' ? rawMeta.id : metaLocation;
  if (ws.inspectedMetadataRefs.has(dedupKey)) return;
  ws.inspectedMetadataRefs.add(dedupKey);
  let resolvedMeta: RuleNode;
  try {
    resolvedMeta = await resolveDeref(ws.reader, rawMeta);
  } catch (error) {
    ws.violations.push({
      ruleId: 'V-XMP',
      message: `Object /Metadata cannot be resolved: ${formatErrorMessage(error, String(error))}`,
      objectRef: metaLocation,
    });
    return;
  }
  if (resolvedMeta.kind !== 'stream') {
    ws.violations.push({
      ruleId: 'V-XMP',
      message: 'Object /Metadata entry must reference a stream',
      objectRef: metaLocation,
    });
    return;
  }
  let resolvedType: RuleNode | undefined;
  let typeError = false;
  try {
    resolvedType = await derefEntry(ws.reader, resolvedMeta.entries, 'Type');
  } catch (error) {
    typeError = true;
    ws.violations.push({
      ruleId: 'V-XMP',
      message: `Object /Metadata /Type: ${formatErrorMessage(error, String(error))}`,
      objectRef: metaLocation,
    });
  }
  let resolvedSubtype: RuleNode | undefined;
  let subtypeError = false;
  try {
    resolvedSubtype = await derefEntry(ws.reader, resolvedMeta.entries, 'Subtype');
  } catch (error) {
    subtypeError = true;
    ws.violations.push({
      ruleId: 'V-XMP',
      message: `Object /Metadata /Subtype: ${formatErrorMessage(error, String(error))}`,
      objectRef: metaLocation,
    });
  }
  let resolvedFilter: RuleNode | undefined;
  try {
    resolvedFilter = await derefEntry(ws.reader, resolvedMeta.entries, 'Filter');
  } catch (error) {
    ws.violations.push({
      ruleId: 'V-XMP',
      message: `Object /Metadata /Filter: ${formatErrorMessage(error, String(error))}`,
      objectRef: metaLocation,
    });
  }
  addViolations(ws, evaluateMetadataStreamDict({
    stream: resolvedMeta,
    ...(resolvedType !== undefined && { resolvedType }),
    ...(typeError && { typeError }),
    ...(resolvedSubtype !== undefined && { resolvedSubtype }),
    ...(subtypeError && { subtypeError }),
    ...(resolvedFilter !== undefined && { resolvedFilter }),
    location: metaLocation,
  }));
};

/**
 * Resolves an X-1a shading's `/ShadingType` across indirect references.
 *
 * @param ws - Walk state.
 * @param shading - Shading dict/stream node.
 * @param location - Diagnostic location.
 * @returns Resolved `/ShadingType` number when available.
 * @throws This function does not throw; resolution failures are reported as R-X1A-SHADING.
 */
const resolveX1aShadingType = async (
  ws: WalkState,
  shading: RuleNode,
  location: string,
): Promise<number | undefined> => {
  const entries = getRuleEntries(shading);
  if (entries === undefined) return undefined;
  try {
    return getRuleNumber(await derefEntry(ws.reader, entries, 'ShadingType'));
  } catch (error) {
    reportError(
      ws,
      'R-X1A-SHADING',
      `Cannot resolve Shading /ShadingType: ${formatErrorMessage(error, String(error))}`,
      location,
    );
    return undefined;
  }
};

/**
 * Resolves a colour-space alternate node into a canonical {@link RuleNode} for
 * spot-colour consistency comparison (`R-CS-SPOT-CONSISTENCY`).
 *
 * Named resource references (e.g. `/Alt`) are expanded against the active
 * scope's `rawColorSpaceEntries` before deep tree resolution so two scopes
 * mapping `/Alt` to different colour spaces conflict, while two scopes mapping
 * `/Alt1` and `/Alt2` to identical ICC profile streams agree.
 *
 * @param ws - Walk state.
 * @param node - Raw alternate colour-space node.
 * @param rawColorSpaceEntries - Active scope's `/ColorSpace` resource dictionary.
 * @param location - Diagnostic location.
 * @param depth - Current recursion depth.
 * @param seenNames - Active named resource chain for cycle detection.
 * @returns Canonicalized rule node.
 * @throws This function does not throw.
 */
const resolveAlternateNodeCanonical = async (
  ws: WalkState,
  node: RuleNode,
  rawColorSpaceEntries: Map<string, RuleNode>,
  location: string,
  depth = 0,
  seenNames = new Set<string>(),
  seenRefs = new Set<string>(),
): Promise<RuleNode> => {
  if (depth > MAX_CS_DEPTH) {
    reportError(ws, 'R-CS-UNKNOWN', 'colour space alternate nesting too deep', location);
    return node;
  }
  const refId = node.kind === 'ref' ? node.id : undefined;
  if (refId !== undefined) {
    if (seenRefs.has(refId)) {
      reportError(ws, 'R-CS-UNKNOWN', `colour space alternate contains indirect reference cycle (${refId})`, location);
      return node;
    }
    seenRefs.add(refId);
  }
  try {
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(ws.reader, node);
    } catch (error) {
      reportError(ws, 'R-CS-SPOT-CONSISTENCY', `cannot resolve reference: ${formatErrorMessage(error, String(error))}`, location);
      return node;
    }
    if (resolved.kind === 'name') {
      const csName = resolved.value;
      if (normalizeDeviceColorSpaceName(csName, false) !== undefined || csName === 'Pattern') {
        return resolved;
      }
      const resourceTarget = rawColorSpaceEntries.get(csName);
      if (resourceTarget === undefined || seenNames.has(csName)) {
        return resolved;
      }
      seenNames.add(csName);
      try {
        return await resolveAlternateNodeCanonical(
          ws,
          resourceTarget,
          rawColorSpaceEntries,
          `${location}->/${csName}`,
          depth + 1,
          seenNames,
          seenRefs,
        );
      } finally {
        seenNames.delete(csName);
      }
    }
    if (resolved.kind === 'array') {
      const first = getRuleName(resolved.items[0]);
      if (first === 'ICCBased' && resolved.items[1] !== undefined) {
        let profileNode: RuleNode;
        try {
          profileNode = await resolveDeref(ws.reader, resolved.items[1]);
        } catch (error) {
          reportError(ws, 'R-CS-SPOT-CONSISTENCY', `cannot resolve ICC profile reference: ${formatErrorMessage(error, String(error))}`, `${location}/ICCBased`);
          return resolved;
        }
        if (profileNode.kind === 'stream') {
          checkNodeNameLimits(ws, profileNode, `${location}/ICCBased`);
          await runStreamRules(ws, profileNode, `${location}/ICCBased/stream`);
          const annotated = ws.mode === 'final'
            ? await annotateStreamNode(ws, profileNode, `${location}/ICCBased/stream`)
            : profileNode;
          if (annotated.kind !== 'stream') return { kind: 'array', items: [resolved.items[0] ?? { kind: 'name', value: 'ICCBased' }, annotated] };
          const entries = new Map<string, RuleNode>();
          for (const [key, value] of annotated.entries) {
            if (key === 'Length' || key === 'Filter' || key === 'DecodeParms') {
              entries.set(key, value);
            } else if (key === 'Alternate') {
              entries.set(
                key,
                await resolveAlternateNodeCanonical(
                  ws,
                  value,
                  rawColorSpaceEntries,
                  `${location}/ICCBased/Alternate`,
                  depth + 1,
                  seenNames,
                  seenRefs,
                ),
              );
            } else {
              entries.set(key, await resolveTreeDeep(ws, value, `${location}/ICCBased/${key}`, depth + 1));
            }
          }
          return {
            kind: 'array',
            items: [resolved.items[0] ?? { kind: 'name', value: 'ICCBased' }, { ...annotated, entries }],
          };
        }
      }
      if (first === 'Indexed' && resolved.items[1] !== undefined) {
        const items: RuleNode[] = [
          resolved.items[0] ?? { kind: 'name', value: 'Indexed' },
          await resolveAlternateNodeCanonical(ws, resolved.items[1], rawColorSpaceEntries, `${location}/Indexed`, depth + 1, seenNames, seenRefs),
        ];
        for (let i = 2; i < resolved.items.length; i++) {
          const item = resolved.items[i];
          if (item !== undefined) items.push(await resolveTreeDeep(ws, item, location, depth + 1));
        }
        return { kind: 'array', items };
      }
      if (first === 'Pattern' && resolved.items[1] !== undefined) {
        const items: RuleNode[] = [
          resolved.items[0] ?? { kind: 'name', value: 'Pattern' },
          await resolveAlternateNodeCanonical(ws, resolved.items[1], rawColorSpaceEntries, `${location}/Pattern`, depth + 1, seenNames, seenRefs),
        ];
        for (let i = 2; i < resolved.items.length; i++) {
          const item = resolved.items[i];
          if (item !== undefined) items.push(await resolveTreeDeep(ws, item, location, depth + 1));
        }
        return { kind: 'array', items };
      }
      if (first === 'Separation' && resolved.items[2] !== undefined) {
        const items = [...resolved.items];
        items[2] = await resolveAlternateNodeCanonical(ws, resolved.items[2], rawColorSpaceEntries, `${location}/Separation/alternate`, depth + 1, seenNames, seenRefs);
        if (resolved.items[3] !== undefined) {
          items[3] = await resolveTreeDeep(ws, resolved.items[3], `${location}/Separation/tintTransform`, depth + 1);
        }
        return { kind: 'array', items };
      }
      if (first === 'DeviceN' && resolved.items[2] !== undefined) {
        const items = [...resolved.items];
        items[2] = await resolveAlternateNodeCanonical(ws, resolved.items[2], rawColorSpaceEntries, `${location}/DeviceN/alternate`, depth + 1, seenNames, seenRefs);
        if (resolved.items[3] !== undefined) {
          items[3] = await resolveTreeDeep(ws, resolved.items[3], `${location}/DeviceN/tintTransform`, depth + 1);
        }
        if (resolved.items[4] !== undefined) {
          const deepAttrs = await resolveTreeDeep(ws, resolved.items[4], `${location}/DeviceN/Attributes`, depth + 1);
          items[4] = await canonicalizeDeviceNAttributesAlternates(ws, deepAttrs, rawColorSpaceEntries, `${location}/DeviceN/Attributes`);
        }
        return { kind: 'array', items };
      }
    }
    return resolveTreeDeep(ws, resolved, location, depth);
  } finally {
    if (refId !== undefined) seenRefs.delete(refId);
  }
};

/**
 * Canonicalizes named alternateSpace references inside a `DeviceN /Attributes /Colorants`
 * dictionary against the active scope's `/ColorSpace` map.
 *
 * @param ws - Walk state.
 * @param attributes - Resolved `DeviceN /Attributes` node.
 * @param rawColorSpaceEntries - Active scope's `/ColorSpace` resource dictionary.
 * @param location - Diagnostic location.
 * @returns Attributes node with `/Colorants[*][2]` alternates canonicalized.
 * @throws This function does not throw.
 */
const canonicalizeDeviceNAttributesAlternates = async (
  ws: WalkState,
  attributes: RuleNode,
  rawColorSpaceEntries: Map<string, RuleNode>,
  location: string,
): Promise<RuleNode> => {
  if (attributes.kind !== 'dict') return attributes;
  const colorantsNode = attributes.entries.get('Colorants');
  if (colorantsNode?.kind !== 'dict') return attributes;
  const nextColorants = new Map<string, RuleNode>();
  for (const [colorantName, colorantValue] of colorantsNode.entries) {
    const altItem = colorantValue.kind === 'array' && colorantValue.items[0]?.kind === 'name' && colorantValue.items[0].value === 'Separation'
      ? colorantValue.items[2]
      : undefined;
    if (colorantValue.kind === 'array' && altItem !== undefined) {
      const items = [...colorantValue.items];
      items[2] = await resolveAlternateNodeCanonical(
        ws,
        altItem,
        rawColorSpaceEntries,
        `${location}/Colorants/${colorantName}/alternate`,
      );
      nextColorants.set(colorantName, { kind: 'array', items });
    } else {
      nextColorants.set(colorantName, colorantValue);
    }
  }
  const nextAttrEntries = new Map(attributes.entries);
  nextAttrEntries.set('Colorants', {
    kind: 'dict',
    entries: nextColorants,
    ...(colorantsNode.rawKeys !== undefined && colorantsNode.rawKeys.size > 0 && { rawKeys: colorantsNode.rawKeys }),
  });
  return {
    kind: 'dict',
    entries: nextAttrEntries,
    ...(attributes.rawKeys !== undefined && attributes.rawKeys.size > 0 && { rawKeys: attributes.rawKeys }),
  };
};

/**
 * Resolves a PDF colour-space value (name, array, or indirect reference) into
 * a {@link ResolvedColorSpace}.
 *
 * @param ws - Walk state.
 * @param value - Raw colour-space node.
 * @param rawColorSpaceEntries - Scope's raw `/ColorSpace` resource dictionary entries.
 * @param scopeId - Active {@link ResolvedScope} identifier used to scope ICC `/Alternate` deduplication.
 * @param location - Diagnostic location.
 * @param depth - Current recursion depth.
 * @param seenNames - Active named `/ColorSpace` alias chain for cycle detection.
 * @returns Resolved colour space (or `unknown` with reason).
 * @throws This function does not throw.
 */
const resolveColorSpaceValue = async (
  ws: WalkState,
  value: RuleNode,
  rawColorSpaceEntries: Map<string, RuleNode>,
  scopeId: number,
  location: string,
  depth = 0,
  seenNames: Set<string> = new Set(),
): Promise<ResolvedColorSpace> => {
  if (depth > MAX_CS_DEPTH) return { kind: 'unknown', reason: 'colour space nesting too deep' };
  let node: RuleNode;
  try {
    node = await resolveDeref(ws.reader, value);
  } catch (error) {
    return { kind: 'unknown', reason: `cannot resolve colour space reference: ${formatErrorMessage(error, String(error))}` };
  }
  checkNodeNameLimits(ws, node, location);
  if (node.kind === 'name') {
    const name = node.value;
    if (normalizeDeviceColorSpaceName(name, false) !== undefined) {
      return { kind: 'device', name };
    }
    if (name === 'Pattern') return { kind: 'pattern' };
    const resourceValue = rawColorSpaceEntries.get(name);
    if (resourceValue !== undefined) {
      if (seenNames.has(name)) {
        return { kind: 'unknown', reason: `cyclic colour space alias /${name}` };
      }
      seenNames.add(name);
      try {
        return await resolveColorSpaceValue(
          ws,
          resourceValue,
          rawColorSpaceEntries,
          scopeId,
          `${location}->/${name}`,
          depth + 1,
          seenNames,
        );
      } finally {
        seenNames.delete(name);
      }
    }
    return { kind: 'unknown', reason: `unresolved colour space name /${name}` };
  }
  if (node.kind !== 'array') {
    return { kind: 'unknown', reason: `unsupported colour space node kind ${node.kind}` };
  }
  const items = node.items;
  const first = getRuleName(items[0]);
  if (first === 'ICCBased') {
    const profileNode = items[1];
    if (profileNode === undefined) return { kind: 'unknown', reason: 'ICCBased has no profile stream' };
    let stream: RuleNode;
    try {
      stream = await resolveDeref(ws.reader, profileNode);
    } catch (error) {
      return { kind: 'unknown', reason: `cannot resolve ICC profile stream: ${formatErrorMessage(error, String(error))}` };
    }
    if (stream.kind !== 'stream') {
      return { kind: 'unknown', reason: 'ICCBased profile is not a stream' };
    }
    checkNodeNameLimits(ws, stream, `${location}/ICCBased`);
    await runStreamRules(ws, stream, `${location}/ICCBased`);
    let bytes: Buffer;
    try {
      bytes = await ws.reader.decodeStream(stream);
    } catch (error) {
      return { kind: 'unknown', reason: `cannot decode ICC profile stream: ${formatErrorMessage(error, String(error))}` };
    }
    let nNode: RuleNode | undefined;
    try {
      nNode = await derefEntry(ws.reader, stream.entries, 'N');
    } catch (error) {
      return { kind: 'unknown', reason: `cannot resolve ICCBased /N: ${formatErrorMessage(error, String(error))}` };
    }
    const validation = validateIccProfileBytes(bytes, getRuleNumber(nNode));
    if (!validation.ok) {
      return { kind: 'unknown', reason: validation.reason };
    }
    const iccStreamId = profileNode.kind === 'ref' ? profileNode.id : stream.id;
    const scopedIccKey = iccStreamId !== undefined ? `${iccStreamId}::${scopeId}` : undefined;
    const evaluatedScopes = scopedIccKey === undefined ? ws.evaluatedIccAlternateStreams.get(stream) : undefined;
    const cachedAlt = scopedIccKey !== undefined
      ? ws.evaluatedIccAlternateIds.get(scopedIccKey)
      : evaluatedScopes?.get(scopeId);
    const alternateNode = stream.entries.get('Alternate');
    let altCs: ResolvedColorSpace | undefined = cachedAlt;
    if (alternateNode !== undefined && cachedAlt === undefined) {
      altCs = await resolveColorSpaceValue(ws, alternateNode, rawColorSpaceEntries, scopeId, `${location}/ICCBased/Alternate`, depth + 1, seenNames);
      const isDepthOverflow = altCs.kind === 'unknown' && altCs.reason === 'colour space nesting too deep';
      if (!isDepthOverflow) {
        if (scopedIccKey !== undefined) {
          ws.evaluatedIccAlternateIds.set(scopedIccKey, altCs);
        } else {
          const scopes = evaluatedScopes ?? new Map<number, ResolvedColorSpace>();
          scopes.set(scopeId, altCs);
          ws.evaluatedIccAlternateStreams.set(stream, scopes);
        }
      }
    }
    return {
      kind: 'icc',
      channels: validation.channels,
      profileId: validation.profileId,
      colorSpace: validation.colorSpace,
      ...(altCs !== undefined && { alternate: altCs }),
    };
  }
  if (first === 'Indexed') {
    const baseRaw = items[1];
    const hivalRaw = items[2];
    const lookupRaw = items[3];
    let resolvedBaseNode: RuleNode = baseRaw ?? { kind: 'null' };
    let resolvedHivalNode: RuleNode = hivalRaw ?? { kind: 'null' };
    let resolvedLookupNode: RuleNode = lookupRaw ?? { kind: 'null' };
    try {
      if (baseRaw !== undefined) resolvedBaseNode = await resolveDeref(ws.reader, baseRaw);
      if (hivalRaw !== undefined) resolvedHivalNode = await resolveDeref(ws.reader, hivalRaw);
      if (lookupRaw !== undefined) resolvedLookupNode = await resolveDeref(ws.reader, lookupRaw);
    } catch (error) {
      return { kind: 'unknown', reason: `cannot resolve Indexed colour space entries: ${formatErrorMessage(error, String(error))}` };
    }
    const base = baseRaw !== undefined
      ? await resolveColorSpaceValue(ws, resolvedBaseNode, rawColorSpaceEntries, scopeId, `${location}/Indexed`, depth + 1, seenNames)
      : undefined;
    // Fail closed for AD-7 / R-CS-DEVICE: still surface RGB bases even when hival/lookup are malformed.
    if (base !== undefined && inspectColorSpaceForRgb(base).rgb !== null) {
      return { kind: 'indexed', base };
    }
    const indexedHead = items[0] ?? { kind: 'name' as const, value: 'Indexed' };
    const indexedItems: RuleNode[] = [indexedHead];
    if (baseRaw !== undefined) indexedItems.push(resolvedBaseNode);
    if (hivalRaw !== undefined) indexedItems.push(resolvedHivalNode);
    if (lookupRaw !== undefined) indexedItems.push(resolvedLookupNode);
    const indexedError = validateIndexedColorSpace(indexedItems, { allowStreamLookup: true });
    if (indexedError !== undefined) return { kind: 'unknown', reason: indexedError };
    if (base === undefined || base.kind === 'pattern' || base.kind === 'indexed') {
      return { kind: 'unknown', reason: `Indexed base colour space must not be ${base?.kind === 'pattern' ? 'Pattern' : 'Indexed'}` };
    }
    return { kind: 'indexed', base };
  }
  if (first === 'Pattern') {
    const baseNode = items[1];
    if (baseNode === undefined) return { kind: 'pattern' };
    const base = await resolveColorSpaceValue(ws, baseNode, rawColorSpaceEntries, scopeId, `${location}/Pattern`, depth + 1, seenNames);
    return { kind: 'pattern', base };
  }
  if (first === 'CalRGB' || first === 'CalGray' || first === 'Lab') {
    const rawParams = items[1];
    let resolvedParams: RuleNode = rawParams ?? { kind: 'null' };
    if (rawParams !== undefined && rawParams.kind === 'ref') {
      try {
        resolvedParams = await resolveDeref(ws.reader, rawParams);
      } catch (error) {
        return { kind: 'unknown', reason: `cannot resolve ${first} parameter dictionary: ${formatErrorMessage(error, String(error))}` };
      }
    }
    const cieHead = items[0] ?? { kind: 'name' as const, value: first };
    const cieError = validateCieColorSpaceParams([cieHead, resolvedParams]);
    if (cieError !== undefined) return { kind: 'unknown', reason: cieError };
    if (first === 'CalRGB') return { kind: 'calrgb' };
    if (first === 'CalGray') return { kind: 'calgray' };
    return { kind: 'lab' };
  }
  if (first === 'Separation') {
    const nameNode = items[1];
    if (nameNode?.kind !== 'name') return { kind: 'unknown', reason: 'Separation has no colour name' };
    if (ws.mode === 'final') {
      // Plan §3.11: raw PDF Name checks for BaseFont, FontName, and spot colour names use R-FONT-NAME.
      const raw = nameNode.raw ?? nameNode.value;
      addViolations(ws, checkPdfNameRaw(raw, location).violations);
    }
    const alternateNode = items[2];
    const tintNode = items[3];
    if (alternateNode === undefined || tintNode === undefined) {
      return { kind: 'unknown', reason: 'Separation is missing alternateSpace or tintTransform' };
    }
    const alternate = await resolveColorSpaceValue(ws, alternateNode, rawColorSpaceEntries, scopeId, `${location}/Separation/alternate`, depth + 1, seenNames);
    const normalizedAlternate = ws.mode === 'final'
      ? await resolveAlternateNodeCanonical(ws, alternateNode, rawColorSpaceEntries, `${location}/Separation/alternate`)
      : alternateNode;
    const normalizedTint = ws.mode === 'final' ? await resolveTreeDeep(ws, tintNode, `${location}/Separation/tintTransform`) : tintNode;
    return {
      kind: 'separation',
      name: nameNode.value,
      alternate,
      alternateNode: normalizedAlternate,
      tintTransform: normalizedTint,
    };
  }
  if (first === 'DeviceN') {
    const namesNode = items[1];
    if (namesNode?.kind !== 'array') return { kind: 'unknown', reason: 'DeviceN has no colourant names' };
    const names: string[] = [];
    for (const item of namesNode.items) {
      if (item.kind !== 'name') return { kind: 'unknown', reason: 'DeviceN colourant name is not a name' };
      names.push(item.value);
      if (ws.mode === 'final') {
        // Plan §3.11: raw PDF Name checks for BaseFont, FontName, and spot colour names use R-FONT-NAME.
        const raw = item.raw ?? item.value;
        addViolations(ws, checkPdfNameRaw(raw, `${location}/DeviceN`).violations);
      }
    }
    const alternateNode = items[2];
    const tintNode = items[3];
    if (alternateNode === undefined || tintNode === undefined) {
      return { kind: 'unknown', reason: 'DeviceN is missing alternateSpace or tintTransform' };
    }
    const alternate = await resolveColorSpaceValue(ws, alternateNode, rawColorSpaceEntries, scopeId, `${location}/DeviceN/alternate`, depth + 1, seenNames);
    const normalizedAlternate = ws.mode === 'final'
      ? await resolveAlternateNodeCanonical(ws, alternateNode, rawColorSpaceEntries, `${location}/DeviceN/alternate`)
      : alternateNode;
    const normalizedTint = ws.mode === 'final' ? await resolveTreeDeep(ws, tintNode, `${location}/DeviceN/tintTransform`) : tintNode;
    const attributesRaw = items[4];
    let attributes: RuleNode | undefined;
    if (attributesRaw !== undefined) {
      if (ws.mode === 'final') {
        const deepAttrs = await resolveTreeDeep(ws, attributesRaw, `${location}/DeviceN/Attributes`);
        attributes = await canonicalizeDeviceNAttributesAlternates(
          ws,
          deepAttrs,
          rawColorSpaceEntries,
          `${location}/DeviceN/Attributes`,
        );
      } else {
        try {
          attributes = await resolveDeref(ws.reader, attributesRaw);
        } catch (error) {
          ws.undetermined.push({
            reason: `cannot resolve DeviceN /Attributes: ${formatErrorMessage(error, String(error))}`,
            location: `${location}/DeviceN/Attributes`,
          });
        }
      }
    }

    // AD-7: inspect DeviceN /Attributes /Colorants in artwork mode too so RGB
    // hidden inside /Colorants cannot bypass pre-conversion detection.
    if (ws.mode === 'artwork' && attributes !== undefined) {
      const attrEntries = getRuleEntries(attributes);
      if (attrEntries === undefined) {
        ws.undetermined.push({
          reason: 'DeviceN /Attributes must be a dictionary',
          location: `${location}/DeviceN/Attributes`,
        });
      } else {
        const colorantsRaw = attrEntries.get('Colorants');
        if (colorantsRaw !== undefined) {
          let colorantsNode: RuleNode | undefined;
          try {
            colorantsNode = await resolveDeref(ws.reader, colorantsRaw);
          } catch (error) {
            ws.undetermined.push({
              reason: `cannot resolve DeviceN /Attributes /Colorants: ${formatErrorMessage(error, String(error))}`,
              location: `${location}/DeviceN/Attributes/Colorants`,
            });
          }
          if (colorantsNode !== undefined) {
            const colorantsEntries = getRuleEntries(colorantsNode);
            if (colorantsEntries === undefined) {
              ws.undetermined.push({
                reason: 'DeviceN /Attributes /Colorants must be a dictionary',
                location: `${location}/DeviceN/Attributes/Colorants`,
              });
            } else {
              for (const [colorantName, colorantNode] of colorantsEntries) {
                const colorantCs = await resolveColorSpaceValue(
                  ws,
                  colorantNode,
                  rawColorSpaceEntries,
                  scopeId,
                  `${location}/DeviceN/Attributes/Colorants/${colorantName}`,
                  depth + 1,
                  seenNames,
                );
                recordColorSpaceResult(ws, colorantCs, `${location}/DeviceN/Attributes/Colorants/${colorantName}`);
              }
            }
          }
        }
        const processRaw = attrEntries.get('Process');
        if (processRaw !== undefined && !isExplicitNull(processRaw)) {
          let processNode: RuleNode | undefined;
          try {
            processNode = await resolveDeref(ws.reader, processRaw);
          } catch (error) {
            ws.undetermined.push({
              reason: `cannot resolve DeviceN /Attributes /Process: ${formatErrorMessage(error, String(error))}`,
              location: `${location}/DeviceN/Attributes/Process`,
            });
          }
          if (processNode !== undefined && !isExplicitNull(processNode)) {
            const processEntries = getRuleEntries(processNode);
            if (processEntries === undefined) {
              ws.undetermined.push({
                reason: 'DeviceN /Attributes /Process must be a dictionary',
                location: `${location}/DeviceN/Attributes/Process`,
              });
            } else {
              const processCsRaw = processEntries.get('ColorSpace');
              if (processCsRaw === undefined || isExplicitNull(processCsRaw)) {
                ws.undetermined.push({
                  reason: 'DeviceN /Attributes /Process is missing /ColorSpace',
                  location: `${location}/DeviceN/Attributes/Process/ColorSpace`,
                });
              } else {
                const processCs = await resolveColorSpaceValue(
                  ws,
                  processCsRaw,
                  rawColorSpaceEntries,
                  scopeId,
                  `${location}/DeviceN/Attributes/Process/ColorSpace`,
                  depth + 1,
                  seenNames,
                );
                recordColorSpaceResult(ws, processCs, `${location}/DeviceN/Attributes/Process/ColorSpace`);
              }
            }
          }
        }
      }
    }

    return {
      kind: 'devicen',
      names,
      alternate,
      alternateNode: normalizedAlternate,
      tintTransform: normalizedTint,
      ...(attributes !== undefined && { attributes }),
    };
  }
  return { kind: 'unknown', reason: `unsupported colour space ${first ?? 'unknown'}` };
};

/**
 * Checks a font's `/FontDescriptor` for valid, subtype-matched, decodable
 * embedded font programs, required `/FontName` and `/Flags` entries
 * (PDF 1.6 Table 5.19), and subset name rules.
 *
 * @param ws - Walk state.
 * @param descriptorNode - Optional `/FontDescriptor` node or reference.
 * @param fontSubtype - Parent font subtype (e.g. `Type1`, `TrueType`, `CIDFontType2`).
 * @param objectId - Unique font object identity for subset-tag collision checks.
 * @param descLocation - Diagnostic location prefix.
 * @param expectedBaseFont - Optional expected `/BaseFont` name to match against `/FontName`.
 * @returns Embedding status, descriptor `/Flags`, and decoded `FontFile2` bytes when present.
 * @throws This function does not throw.
 */
const checkFontDescriptor = async (
  ws: WalkState,
  descriptorNode: RuleNode | undefined,
  fontSubtype: string,
  objectId: string,
  descLocation: string,
  expectedBaseFont?: string,
): Promise<{
  embedded: boolean;
  flags: number | undefined;
  missingWidth?: number;
  fontFile?: Buffer;
  fontFile2?: Buffer;
  fontFile2Key?: 'FontFile2' | 'FontFile3';
  fontFile3?: Buffer;
  fontFile3Subtype?: string;
  cidSet?: Buffer;
}> => {
  if (descriptorNode === undefined) return { embedded: false, flags: undefined };
  let descriptor: RuleNode;
  try {
    descriptor = await resolveDeref(ws.reader, descriptorNode);
  } catch (error) {
    reportError(ws, 'R-FONT-EMBED', `Cannot resolve FontDescriptor: ${formatErrorMessage(error, String(error))}`, descLocation);
    return { embedded: false, flags: undefined };
  }
  const descEntries = getRuleEntries(descriptor);
  if (descEntries === undefined) return { embedded: false, flags: undefined };
  await inspectObjectMetadata(ws, descriptor, descLocation);

  const allowedKeys = ALLOWED_FONT_FILE_KEYS[fontSubtype];
  const presentKeys = FONT_FILE_KEYS.filter((key) => {
    const node = descEntries.get(key);
    return node !== undefined && !isExplicitNull(node);
  });
  if (ws.mode === 'final' && presentKeys.length > 1) {
    ws.violations.push({
      ruleId: 'R-FONT-EMBED',
      message: `FontDescriptor must not contain multiple font program streams (${presentKeys.join(', ')})`,
      objectRef: descLocation,
    });
  }
  if (ws.mode === 'final' && allowedKeys === undefined) {
    ws.violations.push({
      ruleId: 'R-FONT-EMBED',
      message: `Unrecognized font subtype "${fontSubtype}" for embedded font program validation`,
      objectRef: descLocation,
    });
  }
  let embedded = false;
  let fontFile: Buffer | undefined;
  let fontFile2: Buffer | undefined;
  let fontFile2Key: 'FontFile2' | 'FontFile3' | undefined;
  let fontFile3: Buffer | undefined;
  let fontFile3Subtype: string | undefined;
  let cidSet: Buffer | undefined;
  const cidSetNode = descEntries.get('CIDSet');
  if (cidSetNode !== undefined && !isExplicitNull(cidSetNode)) {
    try {
      const resolvedCidSet = await resolveDeref(ws.reader, cidSetNode);
      if (resolvedCidSet.kind === 'stream') {
        await runStreamRules(ws, resolvedCidSet, `${descLocation}/CIDSet`);
        cidSet = await ws.reader.decodeStream(resolvedCidSet);
      } else if (ws.mode === 'final') {
        ws.violations.push({
          ruleId: 'R-FONT-CIDSET',
          message: `FontDescriptor /CIDSet must be a stream (got ${resolvedCidSet.kind})`,
          objectRef: `${descLocation}/CIDSet`,
        });
      }
    } catch (error) {
      reportError(
        ws,
        'R-FONT-CIDSET',
        `Cannot decode FontDescriptor /CIDSet: ${formatErrorMessage(error, String(error))}`,
        `${descLocation}/CIDSet`,
      );
    }
  }
  for (const key of FONT_FILE_KEYS) {
    const fontFileNode = descEntries.get(key);
    if (fontFileNode === undefined || isExplicitNull(fontFileNode)) continue;
    if (allowedKeys !== undefined && !allowedKeys.has(key)) {
      if (ws.mode === 'final') {
        ws.violations.push({
          ruleId: 'R-FONT-EMBED',
          message: `Font subtype "${fontSubtype}" must not embed font program via /${key}`,
          objectRef: `${descLocation}/${key}`,
        });
      }
      continue;
    }
    try {
      const stream = await resolveDeref(ws.reader, fontFileNode);
      if (stream.kind !== 'stream') {
        reportError(ws, 'R-FONT-EMBED', `/${key} is not a stream`, `${descLocation}/${key}`);
        continue;
      }
      checkNodeNameLimits(ws, stream, `${descLocation}/${key}`);
      await runStreamRules(ws, stream, `${descLocation}/${key}`);
      let ff3Subtype: string | undefined;
      if (key === 'FontFile3') {
        const allowedSubtypes = ALLOWED_FONT_FILE3_SUBTYPES[fontSubtype];
        const ff3SubtypeNode = await derefEntry(ws.reader, stream.entries, 'Subtype');
        ff3Subtype = getRuleName(ff3SubtypeNode);
        if (ws.mode === 'final') {
          if (ws.profile === 'pdfx1a') {
            addViolations(ws, evaluateX1aFontFile3(ff3Subtype, `${descLocation}/${key}`));
          }
          if (allowedSubtypes !== undefined && (ff3Subtype === undefined || !allowedSubtypes.has(ff3Subtype))) {
            ws.violations.push({
              ruleId: 'R-FONT-EMBED',
              message: `Font subtype "${fontSubtype}" /FontFile3 /Subtype must be ${[...allowedSubtypes].join(' or ')} (got ${ff3Subtype ?? 'missing'})`,
              objectRef: `${descLocation}/${key}`,
            });
            continue;
          }
        }
      }
      const decoded = await ws.reader.decodeStream(stream);
      const headerError = validateEmbeddedFontProgramHeader(key, decoded, ff3Subtype, fontSubtype);
      if (headerError !== undefined) {
        reportError(ws, 'R-FONT-EMBED', headerError, `${descLocation}/${key}`);
        continue;
      }
      embedded = true;
      if (key === 'FontFile') {
        fontFile = decoded;
      }
      if (key === 'FontFile2' || (key === 'FontFile3' && (fontSubtype === 'TrueType' || fontSubtype === 'CIDFontType2'))) {
        fontFile2 = decoded;
        fontFile2Key = key;
      }
      if (key === 'FontFile3') {
        fontFile3 = decoded;
        if (ff3Subtype !== undefined) fontFile3Subtype = ff3Subtype;
      }
    } catch (error) {
      reportError(
        ws,
        'R-FONT-EMBED',
        `Cannot decode embedded font program /${key}: ${formatErrorMessage(error, String(error))}`,
        `${descLocation}/${key}`,
      );
      if (key === 'FontFile') {
        fontFile = undefined;
      }
      if (key === 'FontFile2' || key === 'FontFile3') {
        fontFile2 = undefined;
        fontFile2Key = undefined;
        fontFile3 = undefined;
      }
    }
  }
  let flagsNode: RuleNode | undefined;
  try {
    flagsNode = await derefEntry(ws.reader, descEntries, 'Flags');
  } catch (error) {
    reportError(ws, 'R-FONT-ENCODING', `Cannot resolve FontDescriptor /Flags: ${formatErrorMessage(error, String(error))}`, descLocation);
  }
  const flags = getRuleNumber(flagsNode);
  if (ws.mode === 'final' && flags === undefined) {
    addViolations(ws, [{
      ruleId: 'R-FONT-ENCODING',
      message: 'FontDescriptor is missing required /Flags entry',
      objectRef: descLocation,
    }]);
  }
  let fontNameNode: RuleNode | undefined;
  try {
    fontNameNode = await derefEntry(ws.reader, descEntries, 'FontName');
  } catch (error) {
    reportError(ws, 'R-FONT-NAME', `Cannot resolve FontDescriptor /FontName: ${formatErrorMessage(error, String(error))}`, `${descLocation}/FontName`);
  }
  if (ws.mode === 'final') {
    if (fontNameNode === undefined) {
      addViolations(ws, [{
        ruleId: 'R-FONT-NAME',
        message: 'FontDescriptor is missing required /FontName entry',
        objectRef: `${descLocation}/FontName`,
      }]);
    } else if (fontNameNode.kind === 'name') {
      const check = checkPdfNameRaw(fontNameNode.raw ?? fontNameNode.value, `${descLocation}/FontName`);
      addViolations(ws, check.violations);
      addViolations(ws, checkSubsetFontName(check.decoded, objectId, ws.seenFontTags, `${descLocation}/FontName`));
      if (expectedBaseFont !== undefined && check.decoded !== expectedBaseFont) {
        addViolations(ws, [{
          ruleId: 'R-FONT-NAME',
          message: `FontDescriptor /FontName "${check.decoded}" does not match BaseFont "${expectedBaseFont}"`,
          objectRef: `${descLocation}/FontName`,
        }]);
      }
    } else {
      addViolations(ws, [{
        ruleId: 'R-FONT-NAME',
        message: `FontDescriptor /FontName must be a name (got ${fontNameNode.kind})`,
        objectRef: `${descLocation}/FontName`,
      }]);
    }
  }
  let missingWidth: number | undefined;
  try {
    const missingWidthNode = await derefEntry(ws.reader, descEntries, 'MissingWidth');
    const parsedMissingWidth = getRuleNumber(missingWidthNode);
    if (parsedMissingWidth !== undefined && Number.isFinite(parsedMissingWidth)) {
      missingWidth = parsedMissingWidth;
    }
  } catch {
    missingWidth = undefined;
  }
  return {
    embedded,
    flags,
    ...(missingWidth !== undefined && { missingWidth }),
    ...(fontFile !== undefined && { fontFile }),
    ...(fontFile2 !== undefined && { fontFile2 }),
    ...(fontFile2Key !== undefined && { fontFile2Key }),
    ...(fontFile3 !== undefined && { fontFile3 }),
    ...(fontFile3Subtype !== undefined && { fontFile3Subtype }),
    ...(cidSet !== undefined && { cidSet }),
  };
};

const readResolvedFontNumber = async (
  ws: WalkState,
  entries: Map<string, RuleNode>,
  key: string,
): Promise<number | undefined> => {
  const raw = entries.get(key);
  if (raw === undefined || isExplicitNull(raw)) return undefined;
  try {
    const resolved = await resolveDeref(ws.reader, raw);
    const value = getRuleNumber(resolved);
    return value !== undefined && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

const parseSimpleFontWidths = async (
  ws: WalkState,
  entries: Map<string, RuleNode>,
  missingWidth: number | undefined,
): Promise<PdfFontWidthDeclaration | undefined> => {
  const firstChar = await readResolvedFontNumber(ws, entries, 'FirstChar');
  if (firstChar === undefined || !Number.isInteger(firstChar) || firstChar < 0) return undefined;
  const lastChar = await readResolvedFontNumber(ws, entries, 'LastChar');
  const widthsRaw = entries.get('Widths');
  if (widthsRaw === undefined || isExplicitNull(widthsRaw)) return undefined;
  let widthsNode: RuleNode;
  try {
    widthsNode = await resolveDeref(ws.reader, widthsRaw);
  } catch {
    return undefined;
  }
  if (widthsNode.kind !== 'array') return undefined;
  const widths: number[] = [];
  for (const item of widthsNode.items) {
    let resolvedItem: RuleNode;
    try {
      resolvedItem = await resolveDeref(ws.reader, item);
    } catch {
      return undefined;
    }
    if (resolvedItem.kind !== 'number' || !Number.isFinite(resolvedItem.value)) return undefined;
    widths.push(resolvedItem.value);
  }
  return {
    kind: 'simple',
    firstChar,
    ...(lastChar !== undefined && Number.isInteger(lastChar) && lastChar >= firstChar && { lastChar }),
    widths,
    missingWidth: missingWidth ?? 0,
  };
};

const parseCidFontWidths = async (
  ws: WalkState,
  descEntries: Map<string, RuleNode>,
): Promise<PdfFontWidthDeclaration | undefined> => {
  const dw = (await readResolvedFontNumber(ws, descEntries, 'DW')) ?? 1000;
  const wRaw = descEntries.get('W');
  if (wRaw === undefined || isExplicitNull(wRaw)) {
    return { kind: 'cid', dw, entries: [] };
  }
  let wNode: RuleNode;
  try {
    wNode = await resolveDeref(ws.reader, wRaw);
  } catch {
    return undefined;
  }
  if (wNode.kind !== 'array') return undefined;
  const rawItems: RawCidWidthItem[] = [];
  for (const item of wNode.items) {
    let resolvedItem: RuleNode;
    try {
      resolvedItem = await resolveDeref(ws.reader, item);
    } catch {
      return undefined;
    }
    if (resolvedItem.kind === 'number') {
      rawItems.push(resolvedItem.value);
    } else if (resolvedItem.kind === 'array') {
      const widths: number[] = [];
      for (const widthItem of resolvedItem.items) {
        let resolvedWidth: RuleNode;
        try {
          resolvedWidth = await resolveDeref(ws.reader, widthItem);
        } catch {
          return undefined;
        }
        if (resolvedWidth.kind !== 'number' || !Number.isFinite(resolvedWidth.value)) return undefined;
        widths.push(resolvedWidth.value);
      }
      rawItems.push(widths);
    } else {
      return undefined;
    }
  }
  const entries = parseCidWidthEntries(rawItems);
  if (entries === undefined) return undefined;
  return { kind: 'cid', dw, entries };
};

/**
 * Dereferences indirect entries inside a simple font `/Encoding` dictionary
 * (`/BaseEncoding`, `/Differences`, and `/Differences[i]`).
 *
 * @param ws - Walk state.
 * @param encodingNode - Dereferenced `/Encoding` node.
 * @param location - Diagnostic location.
 * @returns Encoding node with nested references resolved, or undefined on failure.
 * @throws This function does not throw.
 */
const derefSimpleEncoding = async (
  ws: WalkState,
  encodingNode: RuleNode | undefined,
  location: string,
): Promise<RuleNode | undefined> => {
  if (encodingNode === undefined || encodingNode.kind !== 'dict') return encodingNode;
  checkNodeNameLimits(ws, encodingNode, location);
  try {
    const entries = new Map(encodingNode.entries);
    const baseNode = entries.get('BaseEncoding');
    if (baseNode !== undefined) {
      const resolvedBase = await resolveDeref(ws.reader, baseNode);
      checkNodeNameLimits(ws, resolvedBase, `${location}/BaseEncoding`);
      entries.set('BaseEncoding', resolvedBase);
    }
    const diffNode = entries.get('Differences');
    if (diffNode !== undefined) {
      const resolvedDiff = await resolveDeref(ws.reader, diffNode);
      if (resolvedDiff.kind === 'array') {
        const items: RuleNode[] = [];
        for (const item of resolvedDiff.items) {
          const resolvedItem = await resolveDeref(ws.reader, item);
          checkNodeNameLimits(ws, resolvedItem, `${location}/Differences`);
          items.push(resolvedItem);
        }
        entries.set('Differences', { kind: 'array', items });
      } else {
        checkNodeNameLimits(ws, resolvedDiff, `${location}/Differences`);
        entries.set('Differences', resolvedDiff);
      }
    }
    return {
      kind: 'dict',
      entries,
      ...(encodingNode.rawKeys !== undefined && encodingNode.rawKeys.size > 0 && { rawKeys: encodingNode.rawKeys }),
    };
  } catch (error) {
    reportError(ws, 'R-FONT-ENCODING', `Cannot resolve font /Encoding entries: ${formatErrorMessage(error, String(error))}`, location);
    return undefined;
  }
};

/**
 * Reads a string/name value used by CIDSystemInfo entries.
 *
 * @param node - Optional RuleNode.
 * @returns Latin1 string or name text, or `undefined` for other node kinds.
 * @throws This function does not throw.
 */
const readCidSystemInfoString = (node: RuleNode | undefined): string | undefined => {
  if (node === undefined) return undefined;
  if (node.kind === 'string') return node.bytes.toString('latin1');
  if (node.kind === 'name') return node.value;
  return undefined;
};

/**
 * Reads a Descendant CIDFont `/CIDSystemInfo` dictionary's Registry/Ordering/Supplement.
 *
 * @param ws - Walk state.
 * @param descEntries - Descendant CIDFont dictionary entries.
 * @returns Parsed CIDSystemInfo, or `undefined` when absent/invalid.
 * @throws This function does not throw.
 */
const readDescendantCidSystemInfo = async (
  ws: WalkState,
  descEntries: Map<string, RuleNode>,
): Promise<CmapCidSystemInfo | undefined> => {
  const infoNode = descEntries.get('CIDSystemInfo');
  if (infoNode === undefined || isExplicitNull(infoNode)) return undefined;
  try {
    const resolvedInfo = await resolveDeref(ws.reader, infoNode);
    const infoEntries = getRuleEntries(resolvedInfo);
    if (infoEntries === undefined) return undefined;
    const registry = readCidSystemInfoString(await derefEntry(ws.reader, infoEntries, 'Registry'));
    const ordering = readCidSystemInfoString(await derefEntry(ws.reader, infoEntries, 'Ordering'));
    const supplementNode = await derefEntry(ws.reader, infoEntries, 'Supplement');
    const supplement = getRuleNumber(supplementNode);
    const result: CmapCidSystemInfo = {};
    if (registry !== undefined) result.registry = registry;
    if (ordering !== undefined) result.ordering = ordering;
    if (supplement !== undefined) result.supplement = supplement;
    return Object.keys(result).length > 0 ? result : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Checks CMap `CIDSystemInfo` Registry/Ordering compatibility with a Descendant CIDFont.
 *
 * @param ws - Walk state.
 * @param fontLabel - Font label for diagnostics.
 * @param cmap - Parsed CMap.
 * @param descendantInfo - Descendant CIDFont CIDSystemInfo.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkCmapCidSystemInfo = (
  ws: WalkState,
  fontLabel: string,
  cmap: ParsedCmap,
  descendantInfo: CmapCidSystemInfo | undefined,
  location: string,
): void => {
  if (ws.mode !== 'final' || cmap.cidSystemInfo === undefined || descendantInfo === undefined) return;
  const cmapRegistry = cmap.cidSystemInfo.registry;
  const cmapOrdering = cmap.cidSystemInfo.ordering;
  const descRegistry = descendantInfo.registry;
  const descOrdering = descendantInfo.ordering;
  const registryMismatch = cmapRegistry !== undefined && descRegistry !== undefined && cmapRegistry !== descRegistry;
  const orderingMismatch = cmapOrdering !== undefined && descOrdering !== undefined && cmapOrdering !== descOrdering;
  if (!registryMismatch && !orderingMismatch) return;
  ws.violations.push({
    ruleId: 'R-FONT-MAPPING',
    message: `Type0 font "${fontLabel}" CMap CIDSystemInfo (${cmapRegistry ?? '?'}/${cmapOrdering ?? '?'}) does not match CIDFont CIDSystemInfo (${descRegistry ?? '?'}/${descOrdering ?? '?'})`,
    objectRef: location,
  });
};

/**
 * Tests whether a `/CIDSet` bitmap has the bit for a CID set.
 *
 * @param cidSet - CIDSet bytes.
 * @param cid - CID value.
 * @returns True when the CID bit is set.
 * @throws This function does not throw.
 */
const hasCidSetBit = (cidSet: Uint8Array, cid: number): boolean => {
  const byteIndex = cid >> 3;
  const bitMask = 0x80 >> (cid & 7);
  return byteIndex < cidSet.length && (((cidSet[byteIndex] ?? 0) & bitMask) !== 0);
};

/**
 * Validates bidirectional `/CIDSet` consistency against a parsed CID-keyed CFF
 * glyph set.
 *
 * @param ws - Walk state.
 * @param fontLabel - Font label for diagnostics.
 * @param cidSet - CIDSet bitmap.
 * @param validCids - Defined non-zero CIDs from the CFF Charset.
 * @param location - Font diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkCidSetAgainstCff = (
  ws: WalkState,
  fontLabel: string,
  cidSet: Uint8Array,
  validCids: ReadonlySet<number>,
  location: string,
): void => {
  if (ws.mode !== 'final') return;
  let extraInCidSetCount = 0;
  let firstExtraInCidSet: number | undefined;
  const maxCid = cidSet.length * 8;
  for (let cid = 1; cid < maxCid; cid += 1) {
    if (!hasCidSetBit(cidSet, cid)) continue;
    if (!validCids.has(cid)) {
      extraInCidSetCount += 1;
      firstExtraInCidSet ??= cid;
    }
  }
  if (extraInCidSetCount > 0 && firstExtraInCidSet !== undefined) {
    ws.violations.push({
      ruleId: 'R-FONT-MAPPING',
      message: `FontDescriptor /CIDSet marks CID ${firstExtraInCidSet} not present in embedded CFF font "${fontLabel}" (${extraInCidSetCount} extra bit(s))`,
      objectRef: `${location}/CIDSet`,
    });
  }
  let missingFromCidSetCount = 0;
  let firstMissingFromCidSet: number | undefined;
  for (const cid of validCids) {
    if (cid <= 0) continue;
    if (!hasCidSetBit(cidSet, cid)) {
      missingFromCidSetCount += 1;
      firstMissingFromCidSet ??= cid;
    }
  }
  if (missingFromCidSetCount > 0 && firstMissingFromCidSet !== undefined) {
    ws.violations.push({
      ruleId: 'R-FONT-MAPPING',
      message: `FontDescriptor /CIDSet omits embedded CFF CID ${firstMissingFromCidSet} in font "${fontLabel}" (${missingFromCidSetCount} missing CID(s))`,
      objectRef: `${location}/CIDSet`,
    });
  }
};

/**
 * Validates bidirectional `/CIDSet` consistency against an embedded TrueType
 * CIDFontType2 program and CIDToGIDMap.
 *
 * @param ws - Walk state.
 * @param fontLabel - Font label for diagnostics.
 * @param cidSet - CIDSet bitmap.
 * @param numGlyphs - `maxp.numGlyphs`.
 * @param cidToGid - Identity mapping or explicit CIDToGIDMap bytes.
 * @param fontFile2 - Embedded TrueType bytes (for optional `loca` non-empty glyph detection).
 * @param location - Font diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkCidSetAgainstTrueType = (
  ws: WalkState,
  fontLabel: string,
  cidSet: Uint8Array,
  numGlyphs: number,
  cidToGid: 'identity' | Uint8Array,
  fontFile2: Buffer | undefined,
  location: string,
): void => {
  if (ws.mode !== 'final') return;
  const resolveGid = (cid: number): number => {
    if (cidToGid === 'identity') return cid;
    const offset = cid * 2;
    return offset + 1 < cidToGid.length
      ? ((cidToGid[offset] ?? 0) << 8) | (cidToGid[offset + 1] ?? 0)
      : 0;
  };
  let invalidMarkedCount = 0;
  let firstInvalidMarked: { cid: number; gid: number } | undefined;
  const maxCid = cidSet.length * 8;
  for (let cid = 1; cid < maxCid; cid += 1) {
    if (!hasCidSetBit(cidSet, cid)) continue;
    const gid = resolveGid(cid);
    if (gid === 0 || gid >= numGlyphs) {
      invalidMarkedCount += 1;
      firstInvalidMarked ??= { cid, gid };
    }
  }
  if (invalidMarkedCount > 0 && firstInvalidMarked !== undefined) {
    ws.violations.push({
      ruleId: 'R-FONT-MAPPING',
      message: `FontDescriptor /CIDSet marks CID ${firstInvalidMarked.cid} mapped to absent glyph GID ${firstInvalidMarked.gid} in embedded CIDFontType2 "${fontLabel}" (${invalidMarkedCount} invalid bit(s))`,
      objectRef: `${location}/CIDSet`,
    });
  }
  let missingCount = 0;
  let firstMissingCid: number | undefined;
  const noteMissing = (cid: number): void => {
    missingCount += 1;
    firstMissingCid ??= cid;
  };
  const nonEmptyGlyphIds = fontFile2 === undefined ? undefined : readTtfNonEmptyGlyphIds(fontFile2);
  if (cidToGid !== 'identity') {
    const cidLimit = Math.floor(cidToGid.length / 2);
    for (let cid = 1; cid < cidLimit; cid += 1) {
      const gid = resolveGid(cid);
      if (
        gid > 0
        && gid < numGlyphs
        && (nonEmptyGlyphIds === undefined || nonEmptyGlyphIds.has(gid))
        && !hasCidSetBit(cidSet, cid)
      ) {
        noteMissing(cid);
      }
    }
  } else if (nonEmptyGlyphIds !== undefined) {
    for (const gid of nonEmptyGlyphIds) {
      if (!hasCidSetBit(cidSet, gid)) noteMissing(gid);
    }
  } else {
    for (let gid = 1; gid < numGlyphs; gid += 1) {
      if (!hasCidSetBit(cidSet, gid)) noteMissing(gid);
    }
  }
  if (missingCount > 0 && firstMissingCid !== undefined) {
    ws.violations.push({
      ruleId: 'R-FONT-MAPPING',
      message: `FontDescriptor /CIDSet omits embedded CIDFontType2 CID ${firstMissingCid} in font "${fontLabel}" (${missingCount} missing CID(s))`,
      objectRef: `${location}/CIDSet`,
    });
  }
};

/**
 * Builds the resolved font descriptor for a Font resource.
 *
 * @param ws - Walk state.
 * @param fontNode - Dereferenced font dictionary/stream node.
 * @param objectId - Unique font object identity for subset-tag checks.
 * @param location - Diagnostic location.
 * @returns Resolved font descriptor.
 * @throws This function does not throw.
 */
const buildResolvedFont = async (
  ws: WalkState,
  fontNode: RuleNode,
  objectId: string,
  location: string,
): Promise<ResolvedFont> => {
  checkNodeNameLimits(ws, fontNode, location);
  await inspectObjectMetadata(ws, fontNode, location);
  const entries = getRuleEntries(fontNode) ?? new Map<string, RuleNode>();
  let subtypeNode: RuleNode | undefined;
  try {
    subtypeNode = await derefEntry(ws.reader, entries, 'Subtype');
  } catch (error) {
    reportError(ws, 'R-FONT-EMBED', `Cannot resolve font /Subtype: ${formatErrorMessage(error, String(error))}`, location);
  }
  const subtype = getRuleName(subtypeNode) ?? 'unknown';
  let baseFontNode: RuleNode | undefined;
  try {
    baseFontNode = await derefEntry(ws.reader, entries, 'BaseFont');
  } catch (error) {
    reportError(ws, 'R-FONT-NAME', `Cannot resolve font /BaseFont: ${formatErrorMessage(error, String(error))}`, location);
  }
  let baseFontName: string | undefined;
  if (baseFontNode?.kind === 'name') {
    if (ws.mode === 'final') {
      const check = checkPdfNameRaw(baseFontNode.raw ?? baseFontNode.value, location);
      addViolations(ws, check.violations);
      baseFontName = check.decoded;
      addViolations(ws, checkSubsetFontName(check.decoded, objectId, ws.seenFontTags, location));
    } else {
      baseFontName = baseFontNode.value;
    }
  } else if (ws.mode === 'final' && baseFontNode !== undefined) {
    addViolations(ws, [{
      ruleId: 'R-FONT-NAME',
      message: `Font /BaseFont must be a name (got ${baseFontNode.kind})`,
      objectRef: location,
    }]);
  }

  const rawEncodingNode = entries.get('Encoding');
  let resolvedEncodingNode: RuleNode | undefined;
  if (rawEncodingNode !== undefined) {
    try {
      const topEncoding = await resolveDeref(ws.reader, rawEncodingNode);
      checkNodeNameLimits(ws, topEncoding, `${location}/Encoding`);
      resolvedEncodingNode = await derefSimpleEncoding(ws, topEncoding, `${location}/Encoding`);
    } catch (error) {
      reportError(ws, 'R-FONT-ENCODING', `Cannot resolve font /Encoding: ${formatErrorMessage(error, String(error))}`, location);
      resolvedEncodingNode = undefined;
    }
  }

  if (subtype === 'Type3') {
    // Type3 fonts have no default BaseEncoding (PDF 1.6 Table 5.9); leave
    // simpleEncoding undefined when /BaseEncoding is omitted so unmapped codes fail R-NOTDEF.
    const encoding = parseSimpleEncoding(resolvedEncodingNode, { isType3: true });
    let charProcNames: Set<string> | undefined;
    const charProcsNode = entries.get('CharProcs');
    if (charProcsNode !== undefined) {
      try {
        const charProcs = await resolveDeref(ws.reader, charProcsNode);
        checkNodeNameLimits(ws, charProcs, `${location}/CharProcs`);
        const charProcEntries = getRuleEntries(charProcs);
        if (charProcEntries !== undefined) {
          charProcNames = new Set(charProcEntries.keys());
        }
      } catch (error) {
        reportError(ws, 'R-OPERATOR', `Cannot resolve Type3 /CharProcs: ${formatErrorMessage(error, String(error))}`, location);
      }
    }
    return {
      key: '',
      objectId,
      subtype,
      ...(baseFontName !== undefined && { baseFontName }),
      embedded: true,
      encodingKind: 'simple',
      ...(encoding.simpleEncoding !== undefined && { simpleEncoding: encoding.simpleEncoding }),
      ...(encoding.differences !== undefined && { differences: encoding.differences }),
      ...(charProcNames !== undefined && { charProcNames }),
    };
  }

  if (subtype === 'Type0') {
    if (resolvedEncodingNode?.kind === 'stream') {
      await runStreamRules(ws, resolvedEncodingNode, `${location}/Encoding`);
    }
    const toUnicodeNode = entries.get('ToUnicode');
    if (toUnicodeNode !== undefined && !isExplicitNull(toUnicodeNode)) {
      try {
        const resolvedToUnicode = await resolveDeref(ws.reader, toUnicodeNode);
        checkNodeNameLimits(ws, resolvedToUnicode, `${location}/ToUnicode`);
        if (resolvedToUnicode.kind === 'stream') {
          await runStreamRules(ws, resolvedToUnicode, `${location}/ToUnicode`);
        } else if (ws.mode === 'final') {
          addViolations(ws, [{
            ruleId: 'R-FONT-MAPPING',
            message: `Type0 /ToUnicode must be a stream (got ${resolvedToUnicode.kind})`,
            objectRef: `${location}/ToUnicode`,
          }]);
        }
      } catch (error) {
        reportError(
          ws,
          'R-FONT-MAPPING',
          `Cannot resolve Type0 /ToUnicode: ${formatErrorMessage(error, String(error))}`,
          `${location}/ToUnicode`,
        );
      }
    }
    const descendantsNode = entries.get('DescendantFonts');
    let descendant: RuleNode | undefined;
    try {
      const descendants = descendantsNode === undefined ? undefined : await resolveDeref(ws.reader, descendantsNode);
      if (descendants?.kind === 'array') {
        if (ws.mode === 'final' && descendants.items.length !== 1) {
          addViolations(ws, [{
            ruleId: 'R-FONT-EMBED',
            message: `Type0 /DescendantFonts array must contain exactly 1 entry (got ${descendants.items.length})`,
            objectRef: location,
          }]);
        }
        const first = descendants.items[0];
        if (first !== undefined) descendant = await resolveDeref(ws.reader, first);
      } else if (ws.mode === 'final') {
        addViolations(ws, [{
          ruleId: 'R-FONT-EMBED',
          message: 'Type0 font must define a /DescendantFonts array with exactly 1 entry',
          objectRef: location,
        }]);
      }
    } catch (error) {
      reportError(ws, 'R-FONT-EMBED', `Cannot resolve /DescendantFonts: ${formatErrorMessage(error, String(error))}`, location);
      descendant = undefined;
    }
    const descEntries = getRuleEntries(descendant) ?? new Map<string, RuleNode>();
    let descendantSubtypeNode: RuleNode | undefined;
    try {
      descendantSubtypeNode = await derefEntry(ws.reader, descEntries, 'Subtype');
    } catch (error) {
      reportError(ws, 'R-FONT-EMBED', `Cannot resolve CIDFont /Subtype: ${formatErrorMessage(error, String(error))}`, `${location}/DescendantFonts[0]`);
    }
    const descendantSubtype = getRuleName(descendantSubtypeNode) ?? 'unknown';
    let descBaseFont: RuleNode | undefined;
    try {
      descBaseFont = await derefEntry(ws.reader, descEntries, 'BaseFont');
    } catch (error) {
      reportError(ws, 'R-FONT-NAME', `Cannot resolve CIDFont /BaseFont: ${formatErrorMessage(error, String(error))}`, `${location}/DescendantFonts[0]`);
    }
    let descBaseFontName: string | undefined;
    if (ws.mode === 'final' && descBaseFont !== undefined) {
      if (descBaseFont.kind === 'name') {
        const check = checkPdfNameRaw(descBaseFont.raw ?? descBaseFont.value, `${location}/DescendantFonts[0]`);
        addViolations(ws, check.violations);
        descBaseFontName = check.decoded;
        addViolations(ws, checkSubsetFontName(check.decoded, objectId, ws.seenFontTags, `${location}/DescendantFonts[0]`));
        if (baseFontName !== undefined) {
          // Strip only standard CMap suffixes (-Identity-H / -Identity-V), never style suffixes like -Bold.
          const expectedDesc = baseFontName.replace(/-(?:Identity-[HV])$/, '');
          if (check.decoded !== baseFontName && check.decoded !== expectedDesc) {
            addViolations(ws, [{
              ruleId: 'R-FONT-NAME',
              message: `CIDFont /BaseFont "${check.decoded}" does not match Type0 /BaseFont "${baseFontName}"`,
              objectRef: `${location}/DescendantFonts[0]`,
            }]);
          }
        }
      } else {
        addViolations(ws, [{
          ruleId: 'R-FONT-NAME',
          message: `CIDFont /BaseFont must be a name (got ${descBaseFont.kind})`,
          objectRef: `${location}/DescendantFonts[0]`,
        }]);
      }
    }
    const descriptorResult = await checkFontDescriptor(
      ws,
      descEntries.get('FontDescriptor'),
      descendantSubtype,
      objectId,
      `${location}/DescendantFonts[0]`,
      descBaseFontName ?? baseFontName,
    );
    if (ws.mode === 'final' && !descriptorResult.embedded) {
      addViolations(ws, [{
        ruleId: 'R-FONT-EMBED',
        message: `Font "${baseFontName ?? 'unknown'}" has no valid embedded font program`,
        objectRef: location,
      }]);
    }
    const descendantCidSystemInfo = await readDescendantCidSystemInfo(ws, descEntries);
    let type0EncodingKind: 'type0-identity' | 'type0-cmap' | 'type0-unsupported' = 'type0-unsupported';
    let type0Cmap: ParsedCmap | undefined;
    let type0UnsupportedReported = false;
    let type0UnsupportedReason: string | undefined;
    const encodingName = getRuleName(resolvedEncodingNode);
    if (encodingName === 'Identity-H' || encodingName === 'Identity-V') {
      type0EncodingKind = 'type0-identity';
    } else if (encodingName !== undefined) {
      if (PREDEFINED_CJK_CMAPS.has(encodingName)) {
        const loadedCmap = loadPredefinedCmap(encodingName);
        if (loadedCmap === undefined) {
          type0UnsupportedReason = `predefined CMap /${encodingName} is not supported`;
        } else {
          checkCmapCidSystemInfo(ws, baseFontName ?? 'unknown', loadedCmap, descendantCidSystemInfo, location);
          type0EncodingKind = 'type0-cmap';
          type0Cmap = loadedCmap;
        }
      } else {
        type0UnsupportedReason = `unsupported Type0 CMap /${encodingName}`;
      }
    } else if (resolvedEncodingNode?.kind === 'stream') {
      try {
        const cmapBytes = await ws.reader.decodeStream(resolvedEncodingNode);
        const parsedCmap = parseCmapBytes(cmapBytes, { resolveBaseCmap: loadPredefinedCmap });
        if (!parsedCmap.ok) {
          type0UnsupportedReason = `embedded CMap cannot be parsed: ${parsedCmap.error}`;
        } else {
          checkCmapCidSystemInfo(ws, baseFontName ?? 'unknown', parsedCmap.cmap, descendantCidSystemInfo, location);
          type0EncodingKind = 'type0-cmap';
          type0Cmap = parsedCmap.cmap;
        }
      } catch (error) {
        type0UnsupportedReason = `embedded CMap cannot be decoded: ${formatErrorMessage(error, String(error))}`;
      }
    } else {
      type0UnsupportedReason = 'Type0 font has no supported /Encoding CMap';
    }
    if (type0UnsupportedReason !== undefined && ws.mode === 'final') {
      ws.violations.push({
        ruleId: 'R-FONT-MAPPING',
        message: `Type0 font "${baseFontName ?? 'unknown'}" ${type0UnsupportedReason}`,
        objectRef: `${location}/Encoding`,
      });
      type0UnsupportedReported = true;
    }
    let cidToGid: 'identity' | Uint8Array = 'identity';
    let cidMapFailed = false;
    const cidToGidNode = descEntries.get('CIDToGIDMap');
    if (cidToGidNode !== undefined && !isExplicitNull(cidToGidNode)) {
      if (ws.mode === 'final' && descendantSubtype !== 'CIDFontType2') {
        addViolations(ws, [{
          ruleId: 'R-FONT-MAPPING',
          message: `CIDFont subtype "${descendantSubtype}" must not define /CIDToGIDMap`,
          objectRef: `${location}/CIDToGIDMap`,
        }]);
      }
      try {
        const resolvedCidMap = await resolveDeref(ws.reader, cidToGidNode);
        checkNodeNameLimits(ws, resolvedCidMap, `${location}/CIDToGIDMap`);
        if (getRuleName(resolvedCidMap) === 'Identity') {
          cidToGid = 'identity';
        } else if (resolvedCidMap.kind === 'stream') {
          await runStreamRules(ws, resolvedCidMap, `${location}/CIDToGIDMap`);
          const decodedCidMap = await ws.reader.decodeStream(resolvedCidMap);
          if (decodedCidMap.byteLength % CID_BYTE_STRIDE !== 0) {
            cidMapFailed = true;
            reportError(
              ws,
              'R-FONT-MAPPING',
              `Font "${baseFontName ?? 'unknown'}" CIDToGIDMap stream has odd byte length (${decodedCidMap.byteLength})`,
              `${location}/CIDToGIDMap`,
            );
          } else {
            cidToGid = new Uint8Array(decodedCidMap);
          }
        } else {
          cidMapFailed = true;
          reportError(ws, 'R-FONT-MAPPING', `Font "${baseFontName ?? 'unknown'}" CIDToGIDMap is not a stream`, `${location}/CIDToGIDMap`);
        }
      } catch (error) {
        cidMapFailed = true;
        reportError(
          ws,
          'R-FONT-MAPPING',
          `Font "${baseFontName ?? 'unknown'}" CIDToGIDMap stream cannot be decoded: ${formatErrorMessage(error, String(error))}`,
          `${location}/CIDToGIDMap`,
        );
      }
    }
    const numGlyphs = descendantSubtype === 'CIDFontType2' && descriptorResult.fontFile2 !== undefined
      ? readTtfMaxpNumGlyphs(descriptorResult.fontFile2)
      : undefined;
    if (
      ws.mode === 'final'
      && descendantSubtype === 'CIDFontType2'
      && descriptorResult.fontFile2 !== undefined
      && numGlyphs === undefined
    ) {
      const fontProgramLabel = descriptorResult.fontFile2Key === 'FontFile3'
        ? 'FontFile3 /OpenType'
        : 'FontFile2';
      addViolations(ws, [{
        ruleId: 'R-FONT-MAPPING',
        message: `CIDFontType2 "${baseFontName ?? 'unknown'}" ${fontProgramLabel} lacks a readable maxp.numGlyphs table`,
        objectRef: location,
      }]);
    }
    const parsedCff = descendantSubtype === 'CIDFontType0' && descriptorResult.fontFile3 !== undefined
      ? parseCffFont(descriptorResult.fontFile3)
      : undefined;
    const cidFontType0ParseFailed = descendantSubtype === 'CIDFontType0'
      && descriptorResult.fontFile3 !== undefined
      && parsedCff === undefined;
    const cidSet = descriptorResult.cidSet;
    if (cidSet !== undefined && ws.mode === 'final') {
      if (descendantSubtype === 'CIDFontType0' && parsedCff?.validCids !== undefined) {
        checkCidSetAgainstCff(ws, baseFontName ?? 'unknown', cidSet, parsedCff.validCids, location);
      } else if (descendantSubtype === 'CIDFontType2' && numGlyphs !== undefined && !cidMapFailed) {
        checkCidSetAgainstTrueType(
          ws,
          baseFontName ?? 'unknown',
          cidSet,
          numGlyphs,
          cidToGid,
          descriptorResult.fontFile2,
          location,
        );
      }
    }
    const widthSource = descendantSubtype === 'CIDFontType0'
      ? descriptorResult.fontFile3
      : descriptorResult.fontFile2;
    let embeddedGlyphWidths: number[] | undefined;
    if (widthSource !== undefined) {
      embeddedGlyphWidths = extractSfntGlyphWidths(widthSource) ?? extractCffGlyphWidths(widthSource);
    }
    const pdfWidths = await parseCidFontWidths(ws, descEntries);
    let widthGlyphIdForCode: ((code: number) => number | undefined) | undefined;
    if (descendantSubtype === 'CIDFontType2' && !cidMapFailed) {
      const map = cidToGid;
      widthGlyphIdForCode = (cid: number): number | undefined => {
        if (map === 'identity') return cid;
        const offset = cid * CID_BYTE_STRIDE;
        if (offset + 1 >= map.length) return undefined;
        return ((map[offset] ?? 0) << 8) | (map[offset + 1] ?? 0);
      };
    } else if (descendantSubtype === 'CIDFontType0' && widthSource !== undefined) {
      const cffCidToGid = parseCffCidToGid(widthSource);
      if (cffCidToGid !== undefined) {
        widthGlyphIdForCode = (cid: number): number | undefined => cffCidToGid.get(cid);
      }
    }
    return {
      key: '',
      objectId,
      subtype,
      ...(baseFontName !== undefined && { baseFontName }),
      embedded: descriptorResult.embedded,
      encodingKind: cidMapFailed ? 'type0-unsupported' : type0EncodingKind,
      ...(type0Cmap !== undefined && { cmap: type0Cmap }),
      ...(type0UnsupportedReported && { type0UnsupportedReported: true }),
      ...(cidSet !== undefined && { cidSet }),
      cidFontType0: descendantSubtype === 'CIDFontType0',
      ...(parsedCff?.validCids !== undefined && { cidFontType0ValidCids: parsedCff.validCids }),
      ...(parsedCff !== undefined && { cidFontType0NGlyphs: parsedCff.nGlyphs }),
      ...(cidFontType0ParseFailed && { cidFontType0ParseFailed: true }),
      cidToGid,
      ...(numGlyphs !== undefined && { numGlyphs }),
      ...(pdfWidths !== undefined && { pdfWidths }),
      ...(embeddedGlyphWidths !== undefined && { embeddedGlyphWidths }),
      ...(widthGlyphIdForCode !== undefined && { widthGlyphIdForCode }),
    };
  }

  // Simple fonts: Type1 / TrueType / MMType1 / others
  const descriptorResult = await checkFontDescriptor(
    ws,
    entries.get('FontDescriptor'),
    subtype,
    objectId,
    location,
    baseFontName,
  );
  if (ws.mode === 'final' && !descriptorResult.embedded) {
    addViolations(ws, [{
      ruleId: 'R-FONT-EMBED',
      message: `Font "${baseFontName ?? 'unknown'}" has no valid embedded font program`,
      objectRef: location,
    }]);
  }

  if (ws.mode === 'final' && subtype === 'TrueType') {
    const cmapEncodings = descriptorResult.fontFile2 === undefined
      ? undefined
      : readTtfCmapEncodings(descriptorResult.fontFile2);
    if (descriptorResult.fontFile2 !== undefined) {
      const fontProgramLabel = descriptorResult.fontFile2Key === 'FontFile3'
        ? 'FontFile3 /OpenType'
        : 'FontFile2';
      if (cmapEncodings === undefined) {
        addViolations(ws, [{
          ruleId: 'R-FONT-EMBED',
          message: `TrueType "${baseFontName ?? 'unknown'}" ${fontProgramLabel} lacks a valid SFNT cmap table`,
          objectRef: location,
        }]);
      }
      if (readTtfMaxpNumGlyphs(descriptorResult.fontFile2) === undefined) {
        addViolations(ws, [{
          ruleId: 'R-FONT-EMBED',
          message: `TrueType "${baseFontName ?? 'unknown'}" ${fontProgramLabel} lacks a valid SFNT maxp table`,
          objectRef: location,
        }]);
      }
    }
    if (rawEncodingNode === undefined || resolvedEncodingNode !== undefined) {
      const fontDictForEncoding: RuleNode = resolvedEncodingNode !== undefined && rawEncodingNode !== undefined
        ? {
            kind: 'dict',
            entries: new Map([...entries.entries()].map(([key, value]) => [
              key,
              key === 'Encoding' ? resolvedEncodingNode : value,
            ])),
          }
        : fontNode;
      addViolations(ws, evaluateTrueTypeEncoding({
        subtype,
        fontDict: fontDictForEncoding,
        flags: descriptorResult.flags,
        cmapEncodingCount: cmapEncodings?.length,
        ...(cmapEncodings !== undefined && { cmapEncodings }),
        location,
      }));
    }
  }

  let simpleGlyphSummary: ReturnType<typeof extractSimpleFontGlyphs> | undefined;
  let simpleGlyphProgramPresent = false;
  if (descriptorResult.embedded) {
    if (subtype === 'Type1' || subtype === 'MMType1') {
      if (descriptorResult.fontFile !== undefined) {
        simpleGlyphProgramPresent = true;
        simpleGlyphSummary = extractSimpleFontGlyphs({
          key: 'FontFile',
          fontSubtype: subtype,
          bytes: descriptorResult.fontFile,
        });
      } else if (descriptorResult.fontFile3 !== undefined) {
        simpleGlyphProgramPresent = true;
        simpleGlyphSummary = extractSimpleFontGlyphs({
          key: 'FontFile3',
          fontSubtype: subtype,
          ...(descriptorResult.fontFile3Subtype !== undefined && { fontFile3Subtype: descriptorResult.fontFile3Subtype }),
          bytes: descriptorResult.fontFile3,
        });
      }
    } else if (subtype === 'TrueType') {
      if (descriptorResult.fontFile2 !== undefined) {
        simpleGlyphProgramPresent = true;
        simpleGlyphSummary = extractSimpleFontGlyphs({
          key: descriptorResult.fontFile2Key ?? 'FontFile2',
          fontSubtype: subtype,
          ...(descriptorResult.fontFile3Subtype !== undefined && { fontFile3Subtype: descriptorResult.fontFile3Subtype }),
          bytes: descriptorResult.fontFile2,
        });
      } else if (descriptorResult.fontFile3 !== undefined) {
        simpleGlyphProgramPresent = true;
        simpleGlyphSummary = extractSimpleFontGlyphs({
          key: 'FontFile3',
          fontSubtype: subtype,
          ...(descriptorResult.fontFile3Subtype !== undefined && { fontFile3Subtype: descriptorResult.fontFile3Subtype }),
          bytes: descriptorResult.fontFile3,
        });
      }
    }
  }
  const embeddedGlyphParseFailed = simpleGlyphProgramPresent && simpleGlyphSummary === undefined;
  const encoding = parseSimpleEncoding(resolvedEncodingNode);
  let simpleEncoding = encoding.simpleEncoding ?? 'StandardEncoding';
  let differences = encoding.differences;
  if (rawEncodingNode === undefined) {
    const symbolic = descriptorResult.flags !== undefined && (descriptorResult.flags & FONT_FLAG_SYMBOLIC) !== 0;
    if (symbolic && (subtype === 'Type1' || subtype === 'MMType1')) {
      if (simpleGlyphSummary?.builtInEncoding !== undefined) {
        simpleEncoding = 'built-in';
        differences = new Map(simpleGlyphSummary.builtInEncoding);
      } else if (simpleGlyphSummary?.builtInEncodingStandard === true) {
        simpleEncoding = 'StandardEncoding';
      } else {
        simpleEncoding = 'unsupported';
      }
    } else if (subtype === 'TrueType' && symbolic) {
      simpleEncoding = 'unsupported';
    } else {
      simpleEncoding = 'StandardEncoding';
    }
  }
  const pdfWidths = await parseSimpleFontWidths(ws, entries, descriptorResult.missingWidth);
  let simpleWidthSource: Uint8Array | undefined;
  if (subtype === 'TrueType') {
    simpleWidthSource = descriptorResult.fontFile2 ?? descriptorResult.fontFile3;
  } else if (subtype === 'Type1' || subtype === 'MMType1') {
    simpleWidthSource = descriptorResult.fontFile3;
  }
  let embeddedGlyphWidths: number[] | undefined;
  let widthGlyphIdForCode: ((code: number) => number | undefined) | undefined;
  if (simpleWidthSource !== undefined) {
    embeddedGlyphWidths = extractSfntGlyphWidths(simpleWidthSource) ?? extractCffGlyphWidths(simpleWidthSource);
    if (embeddedGlyphWidths !== undefined) {
      const glyphNameToGid = parseCffSimpleGlyphNameToGid(simpleWidthSource)
        ?? parseTrueTypeGlyphNameToGid(simpleWidthSource);
      const resolveGlyphName = glyphNameToGid !== undefined
        ? (glyphName: string): number | undefined => glyphNameToGid.get(glyphName)
        : parseTrueTypeCmapGlyphNameLookup(simpleWidthSource);
      if (resolveGlyphName !== undefined) {
        widthGlyphIdForCode = (code: number): number | undefined => {
          const difference = differences?.get(code);
          if (difference !== undefined) {
            return difference === '.notdef' ? undefined : resolveGlyphName(difference);
          }
          if (simpleEncoding === 'built-in' || simpleEncoding === 'unsupported') return undefined;
          const glyphName = resolveSimpleEncodingGlyphName(simpleEncoding, code);
          return glyphName === undefined ? undefined : resolveGlyphName(glyphName);
        };
      }
    }
  }
  return {
    key: '',
    objectId,
    subtype,
    ...(baseFontName !== undefined && { baseFontName }),
    embedded: descriptorResult.embedded,
    encodingKind: simpleEncoding === 'unsupported' ? 'unsupported' : 'simple',
    simpleEncoding,
    ...(simpleGlyphSummary?.glyphNames !== undefined && { embeddedGlyphNames: simpleGlyphSummary.glyphNames }),
    ...(simpleGlyphSummary?.hasEmbeddedGlyph !== undefined && { hasEmbeddedGlyph: simpleGlyphSummary.hasEmbeddedGlyph }),
    ...(embeddedGlyphParseFailed && { embeddedGlyphParseFailed: true }),
    ...(differences !== undefined && { differences }),
    ...(pdfWidths !== undefined && { pdfWidths }),
    ...(embeddedGlyphWidths !== undefined && { embeddedGlyphWidths }),
    ...(widthGlyphIdForCode !== undefined && { widthGlyphIdForCode }),
  };
};

/**
 * Parses a dereferenced simple font `/Encoding` name or dictionary into a base
 * encoding name and `/Differences` code-to-glyph map.
 *
 * @param encodingNode - Dereferenced `/Encoding` node (with nested refs resolved).
 * @param options - Optional flags (`isType3` omits default `StandardEncoding`).
 * @returns Parsed simple encoding name and optional differences map.
 * @throws This function does not throw.
 */
const parseSimpleEncoding = (
  encodingNode: RuleNode | undefined,
  options: { isType3?: boolean } = {},
): { simpleEncoding?: string; differences?: Map<number, string> } => {
  const supported = new Set(['WinAnsiEncoding', 'MacRomanEncoding', 'StandardEncoding']);
  if (encodingNode === undefined) {
    return options.isType3 === true ? {} : { simpleEncoding: 'StandardEncoding' };
  }
  if (encodingNode.kind === 'name') {
    return { simpleEncoding: supported.has(encodingNode.value) ? encodingNode.value : 'unsupported' };
  }
  if (encodingNode.kind === 'dict') {
    const base = getRuleName(encodingNode.entries.get('BaseEncoding'));
    const simpleEncoding = base === undefined
      ? (options.isType3 === true ? undefined : 'StandardEncoding')
      : supported.has(base) ? base : 'unsupported';
    const differencesNode = encodingNode.entries.get('Differences');
    const differences = new Map<number, string>();
    if (differencesNode?.kind === 'array') {
      let currentCode: number | undefined;
      for (const item of differencesNode.items) {
        if (item.kind === 'number') {
          currentCode = Number.isInteger(item.value) && item.value >= 0 && item.value <= MAX_SIMPLE_ENCODING_CODE
            ? item.value
            : undefined;
        } else if (item.kind === 'name' && currentCode !== undefined && currentCode <= MAX_SIMPLE_ENCODING_CODE) {
          differences.set(currentCode, item.value);
          currentCode++;
        }
      }
    }
    return {
      ...(simpleEncoding !== undefined && { simpleEncoding }),
      ...(differences.size > 0 && { differences }),
    };
  }
  return { simpleEncoding: 'unsupported' };
};

/**
 * Builds a resolved XObject stream node with key header entries dereferenced
 * (`/Subtype`, `/ImageMask`, `/Intent`, `/Filter`) so rules see real values.
 *
 * @param reader - Object reader.
 * @param stream - XObject stream node.
 * @returns Copy of `stream` with header entries dereferenced.
 * @throws {Error} When indirect header resolution fails.
 */
const derefXObjectHeader = async (
  reader: PdfNodeReader,
  stream: RuleNodeStream,
): Promise<RuleNodeStream> => {
  const filtered = await derefStreamFilter(reader, stream);
  const entries = new Map(filtered.entries);
  for (const key of ['Subtype', 'ImageMask', 'Intent', 'BitsPerComponent'] as const) {
    const value = entries.get(key);
    if (value === undefined) continue;
    entries.set(key, await resolveDeref(reader, value));
  }
  for (const key of ['SMask', 'Matte', 'SMaskInData', 'Alternates', 'Ref', 'OPI'] as const) {
    const value = entries.get(key);
    if (value === undefined || value.kind !== 'ref') continue;
    try {
      const resolved = await resolveDeref(reader, value);
      if (isExplicitNull(resolved)) {
        entries.set(key, resolved);
      }
    } catch {
      // Preserve unresolved indirect ref so dedicated handlers report it cleanly.
    }
  }
  return { ...filtered, entries };
};

/**
 * Resolves the Image XObject `/Alternates` array and each entry's
 * `/DefaultForPrinting` boolean per ISO 15930-7 §6.16 (explicit PDF `null` is
 * treated as absent).
 *
 * @param ws - Walk state.
 * @param stream - Image XObject stream with dereferenced `/Alternates`.
 * @param location - Diagnostic location.
 * @returns Collected `/Alternates` structure.
 * @throws This function does not throw.
 */
const collectImageAlternates = async (
  ws: WalkState,
  stream: RuleNodeStream,
  location: string,
): Promise<ImageAlternatesInfo> => {
  const rawAlts = stream.entries.get('Alternates');
  if (rawAlts === undefined) return {};
  let resolvedAlts: RuleNode;
  try {
    resolvedAlts = await resolveDeref(ws.reader, rawAlts);
  } catch (error) {
    reportError(
      ws,
      'R-IMAGE-ALTERNATES',
      `Image /Alternates entry must be an array: ${formatErrorMessage(error, String(error))}`,
      location,
    );
    return { malformedAlternates: true };
  }
  if (isExplicitNull(resolvedAlts)) return {};
  if (resolvedAlts.kind !== 'array') return { malformedAlternates: true };
  const alternates: ImageAlternateEntryInfo[] = [];
  for (let index = 0; index < resolvedAlts.items.length; index += 1) {
    const rawItem = resolvedAlts.items[index];
    let item: RuleNode;
    try {
      item = rawItem === undefined ? { kind: 'null' } : await resolveDeref(ws.reader, rawItem);
    } catch {
      alternates.push({
        index,
        isValidDict: false,
        defaultForPrinting: false,
        malformedDefaultForPrinting: false,
      });
      continue;
    }
    if (item.kind !== 'dict') {
      alternates.push({
        index,
        isValidDict: false,
        defaultForPrinting: false,
        malformedDefaultForPrinting: false,
      });
      continue;
    }
    const rawDfp = item.entries.get('DefaultForPrinting');
    if (rawDfp === undefined) {
      alternates.push({
        index,
        isValidDict: true,
        defaultForPrinting: false,
        malformedDefaultForPrinting: false,
      });
      continue;
    }
    let dfp: RuleNode;
    try {
      dfp = await resolveDeref(ws.reader, rawDfp);
    } catch {
      alternates.push({
        index,
        isValidDict: true,
        defaultForPrinting: false,
        malformedDefaultForPrinting: true,
      });
      continue;
    }
    if (isExplicitNull(dfp)) {
      alternates.push({
        index,
        isValidDict: true,
        defaultForPrinting: false,
        malformedDefaultForPrinting: false,
      });
    } else if (dfp.kind === 'boolean') {
      alternates.push({
        index,
        isValidDict: true,
        defaultForPrinting: dfp.value,
        malformedDefaultForPrinting: false,
      });
    } else {
      alternates.push({
        index,
        isValidDict: true,
        defaultForPrinting: false,
        malformedDefaultForPrinting: true,
      });
    }
  }
  return { alternates };
};

const WRAPPER_FILTER_ALIASES: Readonly<Record<string, string>> = {
  Fl: 'FlateDecode',
  A85: 'ASCII85Decode',
  AHx: 'ASCIIHexDecode',
  RL: 'RunLengthDecode',
};

/**
 * Collects and dereferences OutputIntent `/DestOutputProfileRef` metadata for
 * PDF/X-4p Annex A validation (explicit PDF `null` is treated as absent).
 *
 * @param reader - Object reader used to resolve references.
 * @param intent - Resolved OutputIntent dictionary node.
 * @param location - Diagnostic location prefix.
 * @returns Collected `/DestOutputProfileRef` information.
 * @throws This function does not throw.
 */
export const collectOutputIntentProfileRef = async (
  reader: PdfNodeReader,
  intent: RuleNode,
  location = 'OutputIntent/DestOutputProfileRef',
): Promise<OutputIntentProfileRefInfo> => {
  const intentEntries = getRuleEntries(intent);
  const raw = intentEntries?.get('DestOutputProfileRef');
  if (raw === undefined) return { present: false, isDict: false, urls: [] };
  let refNode: RuleNode;
  try {
    refNode = await resolveDeref(reader, raw);
  } catch (error) {
    return {
      present: true,
      isDict: false,
      urls: [],
      collectionError: formatErrorMessage(error, String(error)),
    };
  }
  if (isExplicitNull(refNode)) return { present: false, isDict: false, urls: [] };
  if (refNode.kind !== 'dict') return { present: true, isDict: false, urls: [] };
  const entries = refNode.entries;
  const readText = async (key: string): Promise<string | undefined> => {
    const value = entries.get(key);
    if (value === undefined) return undefined;
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(reader, value);
    } catch {
      return undefined;
    }
    if (resolved.kind !== 'string') return undefined;
    try {
      return decodePdfTextBytes(resolved.bytes);
    } catch {
      return undefined;
    }
  };
  const readBytes = async (key: string): Promise<Buffer | undefined> => {
    const value = entries.get(key);
    if (value === undefined) return undefined;
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(reader, value);
    } catch {
      return undefined;
    }
    return resolved.kind === 'string' ? resolved.bytes : undefined;
  };
  const profileName = await readText('ProfileName');
  const profileCs = await readText('ProfileCS');
  const checkSumBytes = await readBytes('CheckSum');
  const iccVersionBytes = await readBytes('ICCVersion');
  const urls: Array<{ hasUrlFs: boolean; url?: string }> = [];
  let urlsMalformed = false;
  const rawUrls = entries.get('URLs');
  if (rawUrls !== undefined) {
    let resolvedUrls: RuleNode;
    try {
      resolvedUrls = await resolveDeref(reader, rawUrls);
    } catch {
      urlsMalformed = true;
      resolvedUrls = { kind: 'null' };
    }
    if (isExplicitNull(resolvedUrls)) {
      urlsMalformed = false;
    } else if (resolvedUrls.kind !== 'array') {
      urlsMalformed = true;
    } else {
      for (const rawItem of resolvedUrls.items) {
        let item: RuleNode;
        try {
          item = await resolveDeref(reader, rawItem);
        } catch {
          urls.push({ hasUrlFs: false });
          continue;
        }
        if (item.kind !== 'dict') {
          urls.push({ hasUrlFs: false });
          continue;
        }
        const fsRaw = item.entries.get('FS');
        let hasUrlFs = false;
        if (fsRaw !== undefined) {
          try {
            const fsNode = await resolveDeref(reader, fsRaw);
            hasUrlFs = fsNode.kind === 'name' && fsNode.value === 'URL';
          } catch {
            hasUrlFs = false;
          }
        }
        const fRaw = item.entries.get('F');
        let url: string | undefined;
        if (fRaw !== undefined) {
          try {
            const fNode = await resolveDeref(reader, fRaw);
            if (fNode.kind === 'string') url = decodePdfTextBytes(fNode.bytes);
          } catch {
            url = undefined;
          }
        }
        urls.push({ hasUrlFs, ...(url !== undefined && { url }) });
      }
    }
  }
  return {
    present: true,
    isDict: true,
    ...(profileName !== undefined && { profileName }),
    ...(profileCs !== undefined && { profileCs }),
    ...(checkSumBytes !== undefined && { checkSumBytes }),
    ...(iccVersionBytes !== undefined && { iccVersionBytes }),
    urls,
    ...(urlsMalformed && { urlsMalformed }),
  };
};

/**
 * Reads raw JPXDecode stream bytes and strips only the lossless wrapper
 * filters declared before JPXDecode in the PDF filter chain.
 *
 * @param ws - Walk state.
 * @param originalStream - Original stream node (for raw-byte reader lookup).
 * @param headerStream - Header stream copy with dereferenced `/Filter`.
 * @param filterNames - Ordered filter names from the stream dictionary.
 * @param jpxIndex - Index of JPXDecode in the filter chain.
 * @returns Pure JP2/JPX payload bytes.
 * @throws {Error} When raw bytes are unavailable or wrapper filter decoding fails.
 */
const extractJpxStreamBytes = async (
  ws: WalkState,
  originalStream: RuleNodeStream,
  headerStream: RuleNodeStream,
  filterNames: readonly string[],
  jpxIndex: number,
): Promise<Uint8Array> => {
  let raw: Buffer;
  if (ws.reader.readRawStream !== undefined) {
    raw = await ws.reader.readRawStream(originalStream);
  } else if (originalStream.rawBytes !== undefined) {
    raw = originalStream.rawBytes;
  } else {
    throw new Error('Stream reader does not provide raw stream bytes');
  }
  if (jpxIndex === 0) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  const prefixNames = filterNames.slice(0, jpxIndex).map((name) => WRAPPER_FILTER_ALIASES[name] ?? name);
  const filterNode: RuleNode = prefixNames.length === 1
    ? { kind: 'name', value: prefixNames[0] ?? '' }
    : { kind: 'array', items: prefixNames.map((value) => ({ kind: 'name' as const, value })) };
  const rawDecodeParms = headerStream.entries.get('DecodeParms');
  let decodeParmsNode: RuleNode | undefined;
  if (rawDecodeParms !== undefined && !isExplicitNull(rawDecodeParms)) {
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(ws.reader, rawDecodeParms);
    } catch {
      resolved = rawDecodeParms;
    }
    if (resolved.kind === 'array') {
      const items: RuleNode[] = [];
      for (let i = 0; i < Math.min(jpxIndex, resolved.items.length); i += 1) {
        const item = resolved.items[i];
        if (item === undefined) continue;
        try {
          items.push(await resolveDeref(ws.reader, item));
        } catch {
          items.push(item);
        }
      }
      decodeParmsNode = prefixNames.length === 1
        ? items[0]
        : { kind: 'array', items };
    } else if (prefixNames.length === 1) {
      decodeParmsNode = resolved;
    }
  }
  return decodePdfStreamBytes(filterNode, decodeParmsNode, raw);
};

/**
 * Builds and caches a {@link ResolvedScope} for a PDF `/Resources` dictionary.
 *
 * `parentScope` is used ONLY as a fallback when `resources` is `undefined`
 * (PDF 1.6 resource inheritance for Forms/Patterns/Type3 fonts that omit their
 * own `/Resources` dictionary); when `resources` is present, only its own
 * subdictionaries populate the returned scope.
 *
 * Static resource validation runs once per resolved resource dictionary
 * identity via `ws.formScopeCache`.
 *
 * @param ws - Walk state.
 * @param resources - Optional `/Resources` node.
 * @param location - Diagnostic location.
 * @param parentScope - Fallback scope used only when `resources` is omitted.
 * @returns Resolved (and cached) resource scope.
 * @throws {Error} When `resources` itself cannot be dereferenced.
 */
const buildScope = async (
  ws: WalkState,
  resources: RuleNode | undefined,
  location: string,
  parentScope?: ResolvedScope,
): Promise<ResolvedScope> => {
  if (resources === undefined) {
    if (parentScope !== undefined) return parentScope;
    return {
      scopeId: ++ws.nextScopeId,
      raw: EMPTY_RAW_SCOPE,
      location,
      colorSpaces: new Map(),
      fonts: new Map(),
      deferredFonts: [],
      deferredFontsByObjectId: new Map(),
      extGStates: new Map(),
      xObjects: new Map(),
      shadings: new Map(),
      canonicalColorSpaceCache: new Map(),
    };
  }
  const resourcesResolved = await resolveDeref(ws.reader, resources);
  const cachedScope = ws.formScopeCache.get(resourcesResolved);
  if (cachedScope !== undefined) return cachedScope;
  checkNodeNameLimits(ws, resourcesResolved, location);

  const rawColorSpaceEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'ColorSpace');
  const fontEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'Font');
  const extGStateEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'ExtGState');
  const xObjectEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'XObject');
  const patternEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'Pattern');
  const shadingEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'Shading');
  const propertyEntries = await readResourceSubdict(ws.reader, resourcesResolved, 'Properties');

  const raw: RawScope = {
    colorSpaceEntries: rawColorSpaceEntries,
    fontNodes: new Map([...fontEntries].map(([key, node]) => [key, {
      node,
      ...(node.kind === 'ref' ? { objectId: node.id } : {}),
    }])),
    extGStateNodes: new Map([...extGStateEntries].map(([key, node]) => [key, {
      node,
      ...(node.kind === 'ref' ? { objectId: node.id } : {}),
    }])),
    xObjectNodes: new Map([...xObjectEntries].map(([key, node]) => [key, {
      node,
      ...(node.kind === 'ref' ? { objectId: node.id } : {}),
    }])),
    patternNodes: new Map([...patternEntries].map(([key, node]) => [key, {
      node,
      ...(node.kind === 'ref' ? { objectId: node.id } : {}),
    }])),
    shadingNodes: new Map([...shadingEntries].map(([key, node]) => [key, {
      node,
      ...(node.kind === 'ref' ? { objectId: node.id } : {}),
    }])),
    propertyEntries,
  };

  const deferredFonts: DeferredFont[] = [];
  const deferredFontsByObjectId = new Map<string, DeferredFont>();
  const scope: ResolvedScope = {
    scopeId: ++ws.nextScopeId,
    raw,
    location,
    colorSpaces: new Map(),
    fonts: new Map(),
    deferredFonts,
    deferredFontsByObjectId,
    extGStates: new Map(),
    xObjects: new Map(),
    shadings: new Map(),
    canonicalColorSpaceCache: new Map(),
  };
  // Cache immediately by resource dict identity so recursive/repeated invocations skip static checks.
  ws.formScopeCache.set(resourcesResolved, scope);

  const registerDeferredFont = (entry: Omit<DeferredFont, 'ownerScope'>): void => {
    const owned: DeferredFont = { ...entry, ownerScope: scope };
    deferredFonts.push(owned);
    deferredFontsByObjectId.set(owned.objectId, owned);
    // Preserve the first declaring scope so a later nested Form declaring the
    // same indirect Type3 font cannot hijack fallback resource resolution.
    if (!ws.deferredFontsByObjectId.has(owned.objectId)) {
      ws.deferredFontsByObjectId.set(owned.objectId, owned);
    }
  };

  // ColourSpace resources (two-pass so DeviceN /Attributes /Colorants can resolve named alternates)
  const resolvedColorSpaceEntries: Array<{ name: string; cs: ResolvedColorSpace; csLocation: string }> = [];
  for (const [name, rawNode] of rawColorSpaceEntries) {
    const csLocation = `${location}/ColorSpace/${name}`;
    const cs = await resolveColorSpaceValue(
      ws,
      rawNode,
      rawColorSpaceEntries,
      scope.scopeId,
      csLocation,
      0,
      new Set([name]),
    );
    scope.colorSpaces.set(name, cs);
    resolvedColorSpaceEntries.push({ name, cs, csLocation });
  }
  for (const { name, cs, csLocation } of resolvedColorSpaceEntries) {
    if (ws.mode === 'final' && (name === 'DefaultRGB' || name === 'DefaultGray' || name === 'DefaultCMYK')) {
      addViolations(ws, [{
        ruleId: ws.profile === 'pdfx1a' ? 'R-X1A-CS-ALLOW' : 'R-CS-DEVICE',
        message: `${name} is not supported in v1`,
        objectRef: csLocation,
      }]);
      continue;
    }
    recordColorSpaceResult(ws, cs, csLocation, scope.colorSpaces);
  }

  // Fonts
  for (const [name, entry] of raw.fontNodes) {
    const fontLocation = `${location}/Font/${name}`;
    let fontNode: RuleNode;
    try {
      fontNode = await resolveDeref(ws.reader, entry.node);
    } catch (error) {
      reportError(ws, 'R-FONT-EMBED', `Cannot resolve font resource /${name}: ${formatErrorMessage(error, String(error))}`, fontLocation);
      continue;
    }
    const objectId = entry.objectId ?? fontLocation;
    if (fontNode.kind === 'dict' || fontNode.kind === 'stream') {
      const cachedFont = entry.objectId !== undefined ? ws.resolvedFontsByObjectId.get(entry.objectId) : undefined;
      const resolvedFont = cachedFont ?? await buildResolvedFont(ws, fontNode, objectId, fontLocation);
      if (cachedFont === undefined && entry.objectId !== undefined) {
        ws.resolvedFontsByObjectId.set(entry.objectId, resolvedFont);
      }
      scope.fonts.set(name, { ...resolvedFont, key: name });
      if (resolvedFont.subtype === 'Type3') {
        registerDeferredFont({ fontNode, objectId, location: fontLocation });
      }
    }
  }

  // ExtGStates
  for (const [name, entry] of raw.extGStateNodes) {
    const gsLocation = `${location}/ExtGState/${name}`;
    let gsNode: RuleNode;
    try {
      gsNode = await resolveDeref(ws.reader, entry.node);
    } catch (error) {
      reportError(ws, 'R-EXTGSTATE', `Cannot resolve ExtGState /${name}: ${formatErrorMessage(error, String(error))}`, gsLocation);
      continue;
    }
    const entries = getRuleEntries(gsNode);
    if (entries === undefined) continue;
    checkNodeNameLimits(ws, gsNode, gsLocation);
    await inspectObjectMetadata(ws, gsNode, gsLocation);
    const resolvedEntries = new Map<string, RuleNode>();
    for (const [key, value] of entries) {
      if (key === 'HT') {
        resolvedEntries.set(key, await resolveTreeDeep(ws, value, `${gsLocation}/HT`));
      } else if (key === 'BM') {
        try {
          const resolvedBm = await resolveDeref(ws.reader, value);
          checkNodeNameLimits(ws, resolvedBm, `${gsLocation}/BM`);
          if (resolvedBm.kind === 'array') {
            const bmItems: RuleNode[] = [];
            for (const item of resolvedBm.items) {
              const resolvedItem = await resolveDeref(ws.reader, item);
              checkNodeNameLimits(ws, resolvedItem, `${gsLocation}/BM`);
              bmItems.push(resolvedItem);
            }
            resolvedEntries.set(key, { kind: 'array', items: bmItems });
          } else {
            resolvedEntries.set(key, resolvedBm);
          }
        } catch (error) {
          reportError(ws, 'R-BLEND', `Cannot resolve ExtGState /BM: ${formatErrorMessage(error, String(error))}`, `${gsLocation}/BM`);
        }
      } else if (key === 'SMask') {
        try {
          const resolvedSmask = await resolveDeref(ws.reader, value);
          checkNodeNameLimits(ws, resolvedSmask, `${gsLocation}/SMask`);
          const smaskEntries = getRuleEntries(resolvedSmask);
          if (smaskEntries !== undefined && smaskEntries.has('TR')) {
            const rawTr = smaskEntries.get('TR');
            const resolvedTr = rawTr === undefined ? undefined : await resolveDeref(ws.reader, rawTr);
            if (resolvedTr !== undefined) {
              checkNodeNameLimits(ws, resolvedTr, `${gsLocation}/SMask/TR`);
              if (resolvedTr.kind === 'stream') {
                await runStreamRules(ws, resolvedTr, `${gsLocation}/SMask/TR`);
              }
            }
            const nextSmaskEntries = new Map(smaskEntries);
            if (resolvedTr !== undefined) nextSmaskEntries.set('TR', resolvedTr);
            resolvedEntries.set(
              key,
              resolvedSmask.kind === 'stream'
                ? { ...resolvedSmask, entries: nextSmaskEntries }
                : resolvedSmask.kind === 'dict'
                  ? {
                    kind: 'dict',
                    entries: nextSmaskEntries,
                    ...(resolvedSmask.rawKeys !== undefined && resolvedSmask.rawKeys.size > 0 && { rawKeys: resolvedSmask.rawKeys }),
                  }
                  : { kind: 'dict', entries: nextSmaskEntries },
            );
          } else {
            resolvedEntries.set(key, resolvedSmask);
          }
        } catch (error) {
          reportError(ws, 'R-EXTGSTATE', `Cannot resolve ExtGState /SMask: ${formatErrorMessage(error, String(error))}`, `${gsLocation}/SMask`);
        }
      } else if (key === 'TR' || key === 'HTP' || key === 'TR2' || key === 'RI' || key === 'Font' || key === 'OP' || key === 'op' || key === 'OPM') {
        try {
          const resolvedVal = await resolveDeref(ws.reader, value);
          checkNodeNameLimits(ws, resolvedVal, `${gsLocation}/${key}`);
          resolvedEntries.set(key, resolvedVal);
        } catch (error) {
          reportError(ws, 'R-EXTGSTATE', `Cannot resolve ExtGState /${key}: ${formatErrorMessage(error, String(error))}`, `${gsLocation}/${key}`);
        }
      } else {
        resolvedEntries.set(key, value);
      }
    }
    const resolvedGsNode: RuleNode = gsNode.kind === 'stream'
      ? { ...gsNode, entries: resolvedEntries }
      : { kind: 'dict', entries: resolvedEntries };
    if (ws.mode === 'final') {
      addViolations(ws, evaluateExtGState(resolvedGsNode, gsLocation, ws.profile, ws.pdfx1aVersion));
      if (gsNode.kind === 'stream') await runStreamRules(ws, gsNode, gsLocation);
    }
    const resolvedGs: ResolvedExtGState = {};
    const op = resolvedEntries.get('OP');
    if (op?.kind === 'boolean') resolvedGs.overprintStroke = op.value;
    const lowerOp = resolvedEntries.get('op');
    if (lowerOp?.kind === 'boolean') {
      resolvedGs.overprintFill = lowerOp.value;
    } else if (op?.kind === 'boolean') {
      // PDF 1.6 Table 4.8: when /op is omitted, it defaults to the value of /OP.
      resolvedGs.overprintFill = op.value;
    }
    const opm = getRuleNumber(resolvedEntries.get('OPM'));
    if (opm !== undefined) resolvedGs.overprintMode = opm;
    const fontArray = resolvedEntries.get('Font');
    if (fontArray?.kind === 'array') {
      const fontTarget = fontArray.items[0];
      if (fontTarget !== undefined) {
        if (fontTarget.kind === 'name') {
          const font = scope.fonts.get(fontTarget.value);
          if (font !== undefined) resolvedGs.font = font;
        } else {
          try {
            const fontDict = await resolveDeref(ws.reader, fontTarget);
            if (fontDict.kind === 'dict' || fontDict.kind === 'stream') {
              const fontObjId = fontTarget.kind === 'ref' ? fontTarget.id : `${gsLocation}/Font[0]`;
              const cachedFont = fontTarget.kind === 'ref' ? ws.resolvedFontsByObjectId.get(fontObjId) : undefined;
              const font = cachedFont ?? await buildResolvedFont(ws, fontDict, fontObjId, `${gsLocation}/Font[0]`);
              if (cachedFont === undefined && fontTarget.kind === 'ref') {
                ws.resolvedFontsByObjectId.set(fontObjId, font);
              }
              resolvedGs.font = { ...font, key: fontObjId };
              if (font.subtype === 'Type3' && !scope.deferredFontsByObjectId.has(fontObjId)) {
                registerDeferredFont({ fontNode: fontDict, objectId: fontObjId, location: `${gsLocation}/Font[0]` });
              }
            }
          } catch (error) {
            reportError(ws, 'R-FONT-EMBED', `Cannot resolve ExtGState /Font[0]: ${formatErrorMessage(error, String(error))}`, `${gsLocation}/Font[0]`);
          }
        }
      }
    }
    scope.extGStates.set(name, resolvedGs);
  }

  // XObjects (descriptors & Image metadata first; Form contents driven from execution sites)
  for (const [name, entry] of raw.xObjectNodes) {
    const xobjLocation = `${location}/XObject/${name}`;
    let xobjNode: RuleNode;
    try {
      xobjNode = await resolveDeref(ws.reader, entry.node);
    } catch (error) {
      reportError(ws, 'R-XOBJECT', `Cannot resolve XObject /${name}: ${formatErrorMessage(error, String(error))}`, xobjLocation);
      continue;
    }
    if (xobjNode.kind !== 'stream') {
      if (ws.mode === 'final') {
        addViolations(ws, [{ ruleId: 'R-XOBJECT', message: `XObject /${name} is not a stream`, objectRef: xobjLocation }]);
      }
      continue;
    }
    let headerStream: RuleNodeStream;
    try {
      headerStream = await derefXObjectHeader(ws.reader, xobjNode);
    } catch (error) {
      reportError(ws, 'R-XOBJECT', `Cannot resolve XObject /${name} header entries: ${formatErrorMessage(error, String(error))}`, xobjLocation);
      continue;
    }
    checkNodeNameLimits(ws, headerStream, xobjLocation);
    await inspectObjectMetadata(ws, xobjNode, xobjLocation);
    const xobjectOcNode = headerStream.entries.get('OC');
    if (xobjectOcNode !== undefined && !isExplicitNull(xobjectOcNode)) {
      await checkOcNodeReference(ws, xobjectOcNode, `${xobjLocation}/OC`);
    }
    if (ws.mode === 'final') {
      if (markStreamRulesEvaluated(ws, xobjNode, 'xobject')) {
        addViolations(ws, evaluateStreamRules(headerStream, xobjLocation, {
          resourceKind: 'xobject',
          profile: ws.profile,
          pdfx1aVersion: ws.pdfx1aVersion,
          allowJpxDecode: ws.allowJpxDecode,
        }));
      }
      if (ws.profile === 'pdfx1a') {
        addViolations(ws, evaluateX1aXObject(headerStream, xobjLocation));
      }
    }
    const subtype = getRuleName(headerStream.entries.get('Subtype'));
    if (subtype === 'Image') {
      if (ws.mode === 'final' && ws.profile === 'pdfx4' && !ws.evaluatedImageAlternateStreams.has(xobjNode)) {
        ws.evaluatedImageAlternateStreams.add(xobjNode);
        const alternatesInfo = await collectImageAlternates(ws, headerStream, xobjLocation);
        addViolations(ws, evaluateImageAlternates(alternatesInfo, xobjLocation));
      }
      if (ws.mode === 'final' && ws.profile === 'pdfx1a') {
        const imageBitsPerComponent = getRuleNumber(headerStream.entries.get('BitsPerComponent'));
        addViolations(ws, evaluateX1aImage(headerStream, xobjLocation, imageBitsPerComponent));
        addViolations(ws, evaluateX1aTransparency(
          await resolveGroupEntryForX1a(ws, headerStream, headerStream.entries.get('Group')),
          xobjLocation,
          'image',
          ws.pdfx1aVersion,
        ));
      }
      const imageMaskNode = headerStream.entries.get('ImageMask');
      if (imageMaskNode !== undefined && !isExplicitNull(imageMaskNode) && imageMaskNode.kind !== 'boolean') {
        reportError(
          ws,
          'R-XOBJECT',
          `Image /ImageMask must be a boolean (got ${imageMaskNode.kind})`,
          xobjLocation,
        );
      }
      const imageMask = imageMaskNode?.kind === 'boolean' && imageMaskNode.value;
      const imageFilterNames = extractFilterNames(headerStream.entries.get('Filter'));
      const jpxFilterIndex = imageFilterNames.findIndex((name) => name === 'JPXDecode' || name === 'JPX');
      const hasJpxFilter = jpxFilterIndex !== -1;
      const csNode = headerStream.entries.get('ColorSpace');
      let resolvedCs: ResolvedColorSpace | undefined;
      if (csNode !== undefined) {
        resolvedCs = await resolveColorSpaceValue(ws, csNode, rawColorSpaceEntries, scope.scopeId, `${xobjLocation}/ColorSpace`);
        recordColorSpaceResult(ws, resolvedCs, `${xobjLocation}/ColorSpace`, scope.colorSpaces);
      } else if (!imageMask) {
        if (ws.mode === 'artwork') {
          // JPEG 2000 (/JPXDecode) and other images omitting /ColorSpace cannot
          // be assumed CMYK/Gray in artwork RGB detection (AD-7, Plan §3.10.4).
          ws.undetermined.push({
            reason: 'Image XObject omits /ColorSpace; cannot verify absence of RGB',
            location: xobjLocation,
          });
        } else if (!(hasJpxFilter && ws.profile === 'pdfx4')) {
          addViolations(ws, [{
            ruleId: 'R-CS-UNKNOWN',
            message: 'Non-ImageMask Image XObject omits /ColorSpace',
            objectRef: xobjLocation,
          }]);
        }
      }
      const group = headerStream.entries.get('Group');
      const imageGroupTransparency = group !== undefined
        ? await groupNodeIsTransparency(ws, group)
        : false;
      const smask = headerStream.entries.get('SMask');
      let imageHasSmask = false;
      if (smask !== undefined && !isExplicitNull(smask)) {
        try {
          const resolvedSmask = await resolveDeref(ws.reader, smask);
          imageHasSmask = !isExplicitNull(resolvedSmask)
            && !(resolvedSmask.kind === 'name' && resolvedSmask.value === 'None');
        } catch {
          imageHasSmask = true;
        }
      }
      let jpxUsesTransparency = false;
      if (hasJpxFilter) {
        const malformedFilterChain = jpxFilterIndex < imageFilterNames.length - 1;
        let bytes: Uint8Array = new Uint8Array(0);
        let extractionError: string | undefined;
        if (!malformedFilterChain) {
          try {
            bytes = await extractJpxStreamBytes(ws, xobjNode, headerStream, imageFilterNames, jpxFilterIndex);
          } catch (error) {
            extractionError = formatErrorMessage(error, String(error));
          }
        }
        let smaskInData = 0;
        const smaskInDataRaw = headerStream.entries.get('SMaskInData');
        if (smaskInDataRaw !== undefined && !isExplicitNull(smaskInDataRaw)) {
          try {
            const resolvedSmaskInData = await resolveDeref(ws.reader, smaskInDataRaw);
            if (isExplicitNull(resolvedSmaskInData)) smaskInData = 0;
            else if (resolvedSmaskInData.kind === 'number') smaskInData = resolvedSmaskInData.value;
            else smaskInData = Number.NaN;
          } catch {
            smaskInData = Number.NaN;
          }
        }
        const bitsPerComponent = getRuleNumber(headerStream.entries.get('BitsPerComponent'));
        const parsedJpx = !malformedFilterChain && extractionError === undefined
          ? parseJpxStream(bytes)
          : undefined;
        const jpxInfo: JpxImageInfo = {
          bytes,
          ...(parsedJpx !== undefined && { parsed: parsedJpx }),
          malformedFilterChain,
          ...(extractionError !== undefined && { extractionError }),
          smaskInData,
          hasSmaskDict: imageHasSmask,
          ...(resolvedCs !== undefined && { pdfColorSpace: resolvedCs }),
          ...(bitsPerComponent !== undefined && { bitsPerComponent }),
        };
        ws.jpxImages.push(jpxInfo);
        if (ws.mode === 'final' && ws.profile === 'pdfx4') {
          addViolations(ws, evaluateJpxImage(jpxInfo, ws.outputIntentColorSpace, xobjLocation, ws.outputIntentProfileId));
        }
        if (
          parsedJpx?.ok === true
          && (smaskInData === 1 || smaskInData === 2)
          && parsedJpx.channelDefs.some((def) => def.channelType === 1 || def.channelType === 2)
        ) {
          jpxUsesTransparency = true;
        }
      }
      const desc: ResolvedContentXObject = {
        kind: 'image',
        ...(resolvedCs !== undefined && { colorSpace: resolvedCs }),
        ...(imageMask && { imageMask: true }),
        ...(imageHasSmask || imageGroupTransparency || jpxUsesTransparency ? { usesTransparency: true } : {}),
      };
      scope.xObjects.set(name, desc);

      if (group !== undefined) {
        if (ws.profile === 'pdfx1a') {
          // Image XObject /Group is already flagged by evaluateX1aTransparency(..., 'image') in final mode.
          if (ws.mode !== 'final') {
            addViolations(ws, evaluateX1aTransparency(
              await resolveGroupEntryForX1a(ws, headerStream, group),
              xobjLocation,
              'image',
              ws.pdfx1aVersion,
            ));
          }
        } else {
          await processGroupDict(ws, group, scope, `${xobjLocation}/Group`);
        }
      }
      if (smask !== undefined && !isExplicitNull(smask)) {
        try {
          const smaskStream = await resolveDeref(ws.reader, smask);
          if (isExplicitNull(smaskStream) || (smaskStream.kind === 'name' && smaskStream.value === 'None')) {
            // Explicit PDF null or /None on optional /SMask is treated as absent (ISO 32000-1 §7.3.7; ISO 15930-4 §6.16).
          } else if (smaskStream.kind === 'stream') {
            checkNodeNameLimits(ws, smaskStream, `${xobjLocation}/SMask`);
            await inspectObjectMetadata(ws, smaskStream, `${xobjLocation}/SMask`);
            const smaskHeader = await derefXObjectHeader(ws.reader, smaskStream);
            const smaskSubtype = getRuleName(smaskHeader.entries.get('Subtype'));
            if (smaskSubtype !== 'Image') {
              reportError(
                ws,
                'R-XOBJECT',
                `Image /SMask must have /Subtype /Image (got ${smaskSubtype ?? 'missing'})`,
                `${xobjLocation}/SMask`,
              );
            }
            const smaskOcNode = smaskHeader.entries.get('OC');
            if (smaskOcNode !== undefined && !isExplicitNull(smaskOcNode)) {
              await checkOcNodeReference(ws, smaskOcNode, `${xobjLocation}/SMask/OC`);
            }
            if (ws.mode === 'final' && markStreamRulesEvaluated(ws, smaskStream, 'xobject')) {
              addViolations(ws, evaluateStreamRules(smaskHeader, `${xobjLocation}/SMask`, {
                resourceKind: 'xobject',
                profile: ws.profile,
                pdfx1aVersion: ws.pdfx1aVersion,
                allowJpxDecode: ws.allowJpxDecode,
              }));
            }
            const nestedSmask = smaskHeader.entries.get('SMask');
            if (nestedSmask !== undefined && !isExplicitNull(nestedSmask)) {
              reportError(
                ws,
                'R-XOBJECT',
                'Image /SMask stream must not contain a nested /SMask entry',
                `${xobjLocation}/SMask/SMask`,
              );
            }
            const nestedMask = smaskHeader.entries.get('Mask');
            if (nestedMask !== undefined && !isExplicitNull(nestedMask)) {
              reportError(
                ws,
                'R-XOBJECT',
                'Image /SMask stream must not contain a /Mask entry',
                `${xobjLocation}/SMask/Mask`,
              );
            }
            const smaskCsNode = smaskStream.entries.get('ColorSpace');
            if (smaskCsNode !== undefined) {
              const cs = await resolveColorSpaceValue(ws, smaskCsNode, rawColorSpaceEntries, scope.scopeId, `${xobjLocation}/SMask/ColorSpace`);
              if (ws.mode === 'final' && !(cs.kind === 'device' && cs.name === 'DeviceGray')) {
                addViolations(ws, [{
                  ruleId: 'R-XOBJECT',
                  message: 'Image /SMask /ColorSpace must be /DeviceGray',
                  objectRef: `${xobjLocation}/SMask/ColorSpace`,
                }]);
              }
              recordColorSpaceResult(ws, cs, `${xobjLocation}/SMask/ColorSpace`, scope.colorSpaces);
            } else {
              reportError(
                ws,
                'R-XOBJECT',
                'Image /SMask must specify /ColorSpace /DeviceGray',
                `${xobjLocation}/SMask/ColorSpace`,
              );
            }
          } else {
            reportError(
              ws,
              'R-XOBJECT',
              `Image /SMask is not a stream (got ${smaskStream.kind})`,
              `${xobjLocation}/SMask`,
            );
          }
        } catch (error) {
          reportError(ws, 'R-XOBJECT', `Cannot resolve Image /SMask: ${formatErrorMessage(error, String(error))}`, `${xobjLocation}/SMask`);
        }
      }
      const mask = headerStream.entries.get('Mask');
      if (mask !== undefined && !isExplicitNull(mask)) {
        try {
          const maskNode = await resolveDeref(ws.reader, mask);
          if (isExplicitNull(maskNode)) {
            // Explicit PDF null on optional /Mask is treated as absent (ISO 32000-1 §7.3.7).
          } else if (maskNode.kind === 'stream') {
            await inspectObjectMetadata(ws, maskNode, `${xobjLocation}/Mask`);
            const maskHeader = await derefXObjectHeader(ws.reader, maskNode);
            const maskSubtype = getRuleName(maskHeader.entries.get('Subtype'));
            if (maskSubtype !== 'Image') {
              reportError(
                ws,
                'R-XOBJECT',
                `Image /Mask stream must have /Subtype /Image (got ${maskSubtype ?? 'missing'})`,
                `${xobjLocation}/Mask`,
              );
            }
            if (ws.mode === 'final' && markStreamRulesEvaluated(ws, maskNode, 'xobject')) {
              checkNodeNameLimits(ws, maskNode, `${xobjLocation}/Mask`);
              addViolations(ws, evaluateStreamRules(maskHeader, `${xobjLocation}/Mask`, {
                resourceKind: 'xobject',
                profile: ws.profile,
                pdfx1aVersion: ws.pdfx1aVersion,
                allowJpxDecode: ws.allowJpxDecode,
              }));
              const maskImageMask = maskHeader.entries.get('ImageMask');
              if (maskImageMask?.kind !== 'boolean' || !maskImageMask.value) {
                addViolations(ws, [{
                  ruleId: 'R-XOBJECT',
                  message: 'Image /Mask stream must specify /ImageMask true',
                  objectRef: `${xobjLocation}/Mask`,
                }]);
              }
              const maskBpcNode = await derefEntry(ws.reader, maskHeader.entries, 'BitsPerComponent');
              const maskBpc = getRuleNumber(maskBpcNode);
              if (maskBpc !== 1) {
                addViolations(ws, [{
                  ruleId: 'R-XOBJECT',
                  message: `Image /Mask stream must specify /BitsPerComponent 1 (got ${maskBpc ?? 'missing'})`,
                  objectRef: `${xobjLocation}/Mask`,
                }]);
              }
            }
          } else if (maskNode.kind !== 'array') {
            // PDF 1.6 Table 4.39: Image /Mask must be either a stream or a colour-key array.
            reportError(
              ws,
              'R-XOBJECT',
              `Image /Mask must be a stream or array (got ${maskNode.kind})`,
              `${xobjLocation}/Mask`,
            );
          }
        } catch (error) {
          reportError(ws, 'R-XOBJECT', `Cannot resolve Image /Mask: ${formatErrorMessage(error, String(error))}`, `${xobjLocation}/Mask`);
        }
      }
    } else if (subtype === 'Form') {
      scope.xObjects.set(name, { kind: 'form' });
    } else if (ws.mode === 'artwork') {
      ws.undetermined.push({
        reason: `XObject /${name} has unsupported or missing /Subtype (${subtype ?? 'missing'})`,
        location: xobjLocation,
      });
    }
  }

  // Shadings
  for (const [name, entry] of raw.shadingNodes) {
    const shadingLocation = `${location}/Shading/${name}`;
    let shadingNode: RuleNode;
    try {
      shadingNode = await resolveDeref(ws.reader, entry.node);
    } catch (error) {
      reportError(ws, 'R-CS-UNKNOWN', `Cannot resolve Shading /${name}: ${formatErrorMessage(error, String(error))}`, shadingLocation);
      continue;
    }
    checkNodeNameLimits(ws, shadingNode, shadingLocation);
    if (shadingNode.kind === 'stream') await runStreamRules(ws, shadingNode, shadingLocation);
    if (ws.profile === 'pdfx1a') {
      const resolvedShadingType = await resolveX1aShadingType(ws, shadingNode, shadingLocation);
      addViolations(ws, evaluateX1aShading(shadingNode, shadingLocation, resolvedShadingType));
    }
    const shadingEntries = getRuleEntries(shadingNode);
    if (shadingEntries === undefined) continue;
    const csNode = shadingEntries.get('ColorSpace');
    if (csNode !== undefined) {
      const cs = await resolveColorSpaceValue(ws, csNode, rawColorSpaceEntries, scope.scopeId, `${shadingLocation}/ColorSpace`);
      scope.shadings.set(name, cs);
      recordColorSpaceResult(ws, cs, `${shadingLocation}/ColorSpace`, scope.colorSpaces);
    } else {
      // PDF 1.6 Table 4.28: /ColorSpace is required in every shading dictionary.
      reportError(ws, 'R-CS-UNKNOWN', `Shading /${name} is missing required /ColorSpace`, shadingLocation);
    }
  }

  return scope;
};

/**
 * Traverses any resources in `scope` that were NOT reached by an execution
 * site (`Do`, `scn`/`SCN`, `Tj`, `gs`), evaluating them with default state.
 * Runs at most once per `ResolvedScope`.
 *
 * @param ws - Walk state.
 * @param scope - Resource scope whose unreferenced entries should be visited.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const processUnreferencedResources = async (ws: WalkState, scope: ResolvedScope): Promise<void> => {
  if (ws.processedUnrefScopes.has(scope)) return;
  ws.processedUnrefScopes.add(scope);
  ws.suppressPageTransparencyDepth += 1;
  try {
    const defaultState = createInitialContentGState();

    for (const deferred of scope.deferredFonts) {
      await processType3Font(ws, deferred, scope, defaultState, 0, true);
    }

    for (const [name, entry] of scope.raw.extGStateNodes) {
      const gsLocation = `${scope.location}/ExtGState/${name}`;
      await processExtGStateSmask(ws, entry.node, name, scope, gsLocation, true);
    }

    for (const [name, entry] of scope.raw.xObjectNodes) {
      const xobj = scope.xObjects.get(name);
      if (xobj?.kind !== 'form') continue;
      const xobjLocation = `${scope.location}/XObject/${name}`;
      const siteKey = entry.objectId !== undefined ? `form:${entry.objectId}` : `form:${xobjLocation}`;
      if (ws.visitedContentSites.has(siteKey)) continue;
      await processFormStream(ws, entry.node, scope, xobjLocation, siteKey, true, defaultState, 0);
    }

    for (const [name, entry] of scope.raw.patternNodes) {
      const patternLocation = `${scope.location}/Pattern/${name}`;
      const siteKey = entry.objectId !== undefined ? `pattern:${entry.objectId}` : `pattern:${patternLocation}`;
      if (ws.visitedContentSites.has(siteKey)) continue;
      await processPattern(ws, entry.node, entry.objectId, scope, patternLocation, defaultState, 0);
    }
  } finally {
    ws.suppressPageTransparencyDepth -= 1;
  }
};

/**
 * Processes execution sites recorded during a content stream, propagating
 * caller `GState` (`OP`/`op`/`OPM`, colour spaces, font) and `q`/`Q` depth.
 *
 * @param ws - Walk state.
 * @param scope - Active resource scope for resolving invoked resources.
 * @param invocations - Collected execution sites to dispatch.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const dispatchInvocations = async (
  ws: WalkState,
  scope: ResolvedScope,
  invocations: InvocationRequest[],
): Promise<void> => {
  for (const inv of invocations) {
    switch (inv.kind) {
      case 'form': {
        const entry = scope.raw.xObjectNodes.get(inv.name);
        if (entry === undefined) break;
        const xobjLocation = `${scope.location}/XObject/${inv.name}`;
        const siteKey = entry.objectId !== undefined ? `form:${entry.objectId}` : `form:${xobjLocation}`;
        await processFormStream(ws, entry.node, scope, xobjLocation, siteKey, true, inv.gstate, inv.qDepth);
        break;
      }
      case 'pattern': {
        const entry = scope.raw.patternNodes.get(inv.name);
        if (entry === undefined) break;
        const patternLocation = `${scope.location}/Pattern/${inv.name}`;
        await processPattern(ws, entry.node, entry.objectId, scope, patternLocation, inv.gstate, inv.qDepth);
        break;
      }
      case 'type3': {
        const deferred = inv.font.objectId !== undefined
          ? (scope.deferredFontsByObjectId.get(inv.font.objectId) ?? ws.deferredFontsByObjectId.get(inv.font.objectId))
          : undefined;
        if (deferred === undefined) break;
        await processType3Font(ws, deferred, deferred.ownerScope, inv.gstate, inv.qDepth, false, inv.glyphNames);
        break;
      }
      case 'smaskG': {
        const entry = scope.raw.extGStateNodes.get(inv.name);
        if (entry === undefined) break;
        const gsLocation = `${scope.location}/ExtGState/${inv.name}`;
        if (
          ws.mode === 'final'
          && ws.profile === 'pdfx4'
          && ws.suppressPageTransparencyDepth === 0
        ) {
          try {
            const gsNode = await resolveDeref(ws.reader, entry.node);
            if (await extGStateNodeUsesTransparency(ws, gsNode)) {
              ws.currentPageUsesTransparency = true;
            }
          } catch {
            // Resolution errors are reported by dedicated ExtGState validation.
          }
        }
        await processExtGStateSmask(ws, entry.node, inv.name, scope, gsLocation, false);
        break;
      }
    }
  }
};

/**
 * Executes a Type3 font's `/CharProcs` content streams and any unreferenced
 * resources in its own `/Resources` dictionary.
 *
 * When `targetGlyphNames` is supplied, only the referenced glyph streams run
 * under the caller's `inheritedGState`/`inheritedQDepth`; unreferenced glyphs
 * run later via {@link processUnreferencedResources} with default state.
 *
 * @param ws - Walk state.
 * @param deferred - Deferred Type3 font entry metadata.
 * @param scope - Parent resource scope.
 * @param inheritedGState - Graphics state inherited from caller.
 * @param inheritedQDepth - Graphics-state stack depth inherited from caller.
 * @param onlyIfUnvisited - When true, skips glyphs already executed from content streams.
 * @param targetGlyphNames - Optional set of glyph names referenced by the triggering text op.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const processType3Font = async (
  ws: WalkState,
  deferred: DeferredFont,
  scope: ResolvedScope,
  inheritedGState: ContentGState,
  inheritedQDepth: number,
  onlyIfUnvisited: boolean,
  targetGlyphNames?: ReadonlySet<string>,
): Promise<void> => {
  const fontEntries = getRuleEntries(deferred.fontNode);
  if (fontEntries === undefined) return;
  let subtypeNode: RuleNode | undefined;
  try {
    subtypeNode = await derefEntry(ws.reader, fontEntries, 'Subtype');
  } catch (error) {
    reportError(ws, 'R-FONT-EMBED', `Cannot resolve Type3 /Subtype: ${formatErrorMessage(error, String(error))}`, deferred.location);
    return;
  }
  if (getRuleName(subtypeNode) !== 'Type3') return;
  const charProcsNode = fontEntries.get('CharProcs');
  if (charProcsNode === undefined) {
    if (ws.mode === 'final') {
      reportError(ws, 'R-FONT-EMBED', 'Type3 font is missing required /CharProcs dictionary', deferred.location);
    }
    return;
  }
  let charProcs: RuleNode;
  try {
    charProcs = await resolveDeref(ws.reader, charProcsNode);
  } catch (error) {
    reportError(ws, 'R-OPERATOR', `Cannot resolve Type3 /CharProcs: ${formatErrorMessage(error, String(error))}`, deferred.location);
    return;
  }
  checkNodeNameLimits(ws, charProcs, `${deferred.location}/CharProcs`);
  const charProcEntries = getRuleEntries(charProcs);
  if (charProcEntries === undefined) {
    if (ws.mode === 'final') {
      reportError(ws, 'R-FONT-EMBED', 'Type3 /CharProcs must be a dictionary', deferred.location);
    }
    return;
  }
  const resourcesNode = fontEntries.get('Resources');
  const fontScope = resourcesNode !== undefined && !isExplicitNull(resourcesNode)
    ? await buildScope(ws, resourcesNode, `${deferred.location}/Resources`, scope)
    : scope;
  const gstateKey = serializeGStateKey(inheritedGState);
  for (const [glyphName, procNode] of charProcEntries) {
    if (targetGlyphNames !== undefined && !targetGlyphNames.has(glyphName)) continue;
    const procLocation = `${deferred.location}/CharProcs/${glyphName}`;
    const siteKey = `type3:${deferred.objectId}:${glyphName}`;
    if (onlyIfUnvisited && ws.visitedContentSites.has(siteKey)) continue;
    const memoKey = `${siteKey}|scope:${fontScope.scopeId}|${gstateKey}|${inheritedQDepth}`;
    if (ws.activeFormKeys.has(siteKey)) {
      reportError(ws, 'R-OPERATOR', `Cyclic Type3 CharProc invocation detected at ${procLocation}`, procLocation);
      continue;
    }
    if (ws.visitedInvocations.has(memoKey)) continue;
    ws.visitedContentSites.add(siteKey);
    ws.visitedInvocations.add(memoKey);
    ws.activeFormKeys.add(siteKey);
    try {
      const proc = await resolveDeref(ws.reader, procNode);
      if (proc.kind !== 'stream') {
        if (ws.mode === 'final') {
          reportError(
            ws,
            'R-FONT-EMBED',
            `Type3 CharProc /${glyphName} must be a stream (got ${proc.kind})`,
            procLocation,
          );
        }
        continue;
      }
      checkNodeNameLimits(ws, proc, procLocation);
      await runStreamRules(ws, proc, procLocation);
      await executeScopedContentStream(ws, proc, fontScope, fontScope, procLocation, inheritedGState, inheritedQDepth, true);
    } catch (error) {
      reportError(
        ws,
        'R-OPERATOR',
        `Type3 CharProc /${glyphName} decode/parse failure: ${formatErrorMessage(error, String(error))}`,
        procLocation,
      );
    } finally {
      ws.activeFormKeys.delete(siteKey);
    }
  }
  if (fontScope !== scope) {
    await processUnreferencedResources(ws, fontScope);
  }
};

/**
 * Validates the transparency soft-mask group stream (`/SMask /G`) referenced
 * by an ExtGState resource using an independent initial graphics state.
 *
 * @param ws - Walk state.
 * @param gsRef - ExtGState node or reference.
 * @param name - ExtGState resource key.
 * @param scope - Active resource scope.
 * @param gsLocation - Diagnostic location prefix.
 * @param onlyIfUnvisited - When true, skips groups already executed via `gs`.
 * @throws This function does not throw.
 */
const processExtGStateSmask = async (
  ws: WalkState,
  gsRef: RuleNode,
  name: string,
  scope: ResolvedScope,
  gsLocation: string,
  onlyIfUnvisited: boolean,
): Promise<void> => {
  // X-1a: an ExtGState /SMask is a transparency violation already reported by
  // evaluateExtGState; its group stream is not walked.
  if (ws.profile === 'pdfx1a') return;
  let gsNode: RuleNode;
  try {
    gsNode = await resolveDeref(ws.reader, gsRef);
  } catch (error) {
    reportError(ws, 'R-EXTGSTATE', `Cannot resolve ExtGState /${name}: ${formatErrorMessage(error, String(error))}`, gsLocation);
    return;
  }
  const entries = getRuleEntries(gsNode);
  const smask = entries?.get('SMask');
  if (smask === undefined) return;
  let smaskNode: RuleNode;
  try {
    smaskNode = await resolveDeref(ws.reader, smask);
  } catch (error) {
    reportError(ws, 'R-EXTGSTATE', `Cannot resolve ExtGState /${name} /SMask: ${formatErrorMessage(error, String(error))}`, `${gsLocation}/SMask`);
    return;
  }
  const smaskEntries = getRuleEntries(smaskNode);
  const g = smaskEntries?.get('G');
  if (g === undefined) return;
  const gLocation = `${gsLocation}/SMask/G`;
  const siteKey = g.kind === 'ref' ? `smaskg:${g.id}` : `smaskg:${gLocation}`;
  if (onlyIfUnvisited && ws.visitedContentSites.has(siteKey)) return;

  if (ws.mode === 'final') {
    const smaskSubtype = getRuleName(smaskEntries?.get('S'));
    try {
      const gNode = await resolveDeref(ws.reader, g);
      if (gNode.kind !== 'stream' || getRuleName(gNode.entries.get('Subtype')) !== 'Form') {
        ws.violations.push({
          ruleId: 'R-EXTGSTATE',
          message: `ExtGState /${name} /SMask /G must be a Form XObject stream`,
          objectRef: gLocation,
        });
      } else {
        const groupNode = gNode.entries.get('Group');
        const group = groupNode !== undefined ? await resolveDeref(ws.reader, groupNode) : undefined;
        const groupEntries = getRuleEntries(group);
        const groupSubtype = groupEntries !== undefined ? getRuleName(await derefEntry(ws.reader, groupEntries, 'S')) : undefined;
        if (groupSubtype !== 'Transparency') {
          ws.violations.push({
            ruleId: 'R-EXTGSTATE',
            message: `ExtGState /${name} /SMask /G must have /Group << /S /Transparency >>`,
            objectRef: gLocation,
          });
        } else {
          const csNode = groupEntries?.get('CS');
          if (smaskSubtype === 'Luminosity' && csNode === undefined) {
            ws.violations.push({
              ruleId: 'R-EXTGSTATE',
              message: `Luminosity ExtGState /${name} /SMask /G /Group must specify /CS`,
              objectRef: `${gLocation}/Group`,
            });
          } else if (csNode !== undefined && smaskEntries?.has('BC')) {
            const bcNode = await resolveDeref(ws.reader, smaskEntries.get('BC')!);
            const cs = await resolveColorSpaceValue(ws, csNode, scope.raw.colorSpaceEntries, scope.scopeId, `${gLocation}/Group/CS`);
            const expectedChannels = getColorSpaceComponentCount(cs);
            if (bcNode.kind === 'array' && expectedChannels !== undefined && bcNode.items.length !== expectedChannels) {
              ws.violations.push({
                ruleId: 'R-EXTGSTATE',
                message: `ExtGState /${name} /SMask /BC length (${bcNode.items.length}) does not match /G /Group /CS component count (${expectedChannels})`,
                objectRef: `${gsLocation}/SMask/BC`,
              });
            }
          }
        }
      }
    } catch (error) {
      reportError(ws, 'R-EXTGSTATE', `Cannot validate ExtGState /${name} /SMask /G: ${formatErrorMessage(error, String(error))}`, gLocation);
    }
  }

  // PDF 1.6 §7.5.4: soft-mask transparency groups execute with an independent initial graphics state.
  await processFormStream(ws, g, scope, gLocation, siteKey, false, createInitialContentGState(), 0);
};

/**
 * Collects named `/ColorSpace` resource references used as alternates inside
 * inline image `Separation`/`DeviceN` operands (and `DeviceN /Colorants`).
 *
 * @param operand - Inline image `/CS` or `/ColorSpace` operand.
 * @param out - Output set of non-device resource names.
 * @param inSpotAlternate - True once descending into a spot alternate space.
 * @param depth - Current recursion depth.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const collectInlineAlternateColorSpaceNames = (
  operand: ContentOperand | undefined,
  out: Set<string>,
  inSpotAlternate = false,
  depth = 0,
): void => {
  if (operand === undefined || depth > MAX_CS_DEPTH) return;
  if (operand.kind === 'name') {
    if (
      inSpotAlternate
      && operand.value !== 'Pattern'
      && normalizeDeviceColorSpaceName(operand.value, false) === undefined
    ) {
      out.add(operand.value);
    }
    return;
  }
  if (operand.kind !== 'array') return;
  const first = operand.items[0]?.kind === 'name' ? operand.items[0].value : undefined;
  if (first === 'Indexed' || first === 'I') {
    collectInlineAlternateColorSpaceNames(operand.items[1], out, inSpotAlternate, depth + 1);
    return;
  }
  if (first === 'Separation') {
    collectInlineAlternateColorSpaceNames(operand.items[2], out, true, depth + 1);
    return;
  }
  if (first === 'DeviceN') {
    collectInlineAlternateColorSpaceNames(operand.items[2], out, true, depth + 1);
    const attrs = operand.items[4];
    if (attrs?.kind === 'dict') {
      const colorants = attrs.entries.get('Colorants');
      if (colorants?.kind === 'dict') {
        for (const entry of colorants.entries.values()) {
          collectInlineAlternateColorSpaceNames(entry, out, false, depth + 1);
        }
      }
    }
  }
};

/**
 * Builds a synchronous `canonicalizeAlternate` hook for inline image
 * `Separation`/`DeviceN` validation in `preserve` mode.
 *
 * Only resolves colour spaces actually referenced as alternates by inline
 * `Separation`/`DeviceN` operands and caches results per {@link ResolvedScope}.
 *
 * @param ws - Walk state.
 * @param scope - Active resource scope.
 * @param ops - Parsed content stream operations.
 * @param location - Diagnostic location prefix.
 * @returns Canonicalization hook, or undefined when not needed.
 * @throws This function does not throw.
 */
const buildInlineCanonicalizer = async (
  ws: WalkState,
  scope: ResolvedScope,
  ops: readonly ContentOperation[],
  location: string,
): Promise<((node: RuleNode, loc: string) => RuleNode) | undefined> => {
  if (ws.mode !== 'final' || ws.spotColorPolicy !== 'preserve') return undefined;
  const referencedNames = new Set<string>();
  for (const op of ops) {
    if (op.kind !== 'inlineImage') continue;
    const csOperand = op.dict.get('CS') ?? op.dict.get('ColorSpace');
    collectInlineAlternateColorSpaceNames(csOperand, referencedNames);
  }
  if (referencedNames.size === 0) return undefined;
  const canonicalMap = scope.canonicalColorSpaceCache;
  for (const csName of referencedNames) {
    if (canonicalMap.has(csName)) continue;
    const rawNode = scope.raw.colorSpaceEntries.get(csName);
    if (rawNode === undefined) continue;
    canonicalMap.set(
      csName,
      await resolveAlternateNodeCanonical(ws, rawNode, scope.raw.colorSpaceEntries, `${location}/ColorSpace/${csName}`),
    );
  }
  const canonicalize = (node: RuleNode, depth = 0, seen = new Set<string>()): RuleNode => {
    if (depth > MAX_CS_DEPTH) return node;
    if (node.kind === 'name') {
      const target = canonicalMap.get(node.value);
      if (target === undefined || seen.has(node.value)) return node;
      seen.add(node.value);
      try {
        return canonicalize(target, depth + 1, seen);
      } finally {
        seen.delete(node.value);
      }
    }
    if (node.kind === 'array') {
      const first = getRuleName(node.items[0]);
      if ((first === 'Indexed' || first === 'Pattern') && node.items[1] !== undefined) {
        const items = [...node.items];
        items[1] = canonicalize(node.items[1], depth + 1, seen);
        return { kind: 'array', items };
      }
      if ((first === 'Separation' || first === 'DeviceN') && node.items[2] !== undefined) {
        const items = [...node.items];
        items[2] = canonicalize(node.items[2], depth + 1, seen);
        return { kind: 'array', items };
      }
    }
    return node;
  };
  return (node: RuleNode): RuleNode => canonicalize(node);
};

/**
 * Constructs a {@link ContentRuleContext} wired to invocation hooks for C1 propagation.
 *
 * @param ws - Walk state.
 * @param scope - Active resource scope.
 * @param location - Diagnostic location.
 * @param initialGState - Inherited graphics state snapshot.
 * @param initialQDepth - Inherited `q`/`Q` nesting depth.
 * @param invocations - Output list collecting nested invocation sites.
 * @param canonicalizeAlternate - Optional inline spot alternate canonicalizer.
 * @param inType3CharProc - True when executing inside a Type3 glyph `CharProcs` stream.
 * @returns Configured {@link ContentRuleContext}.
 * @throws This function does not throw.
 */
const contentContext = (
  ws: WalkState,
  scope: ResolvedScope,
  location: string,
  initialGState: ContentGState,
  initialQDepth: number,
  invocations: InvocationRequest[],
  canonicalizeAlternate?: (node: RuleNode, loc: string) => RuleNode,
  inType3CharProc = false,
): ContentRuleContext => ({
  location,
  fonts: scope.fonts,
  colorSpaces: scope.colorSpaces,
  extGStates: scope.extGStates,
  xObjects: scope.xObjects,
  shadings: scope.shadings,
  patterns: new Set(scope.raw.patternNodes.keys()),
  ...(inType3CharProc && { inType3CharProc: true }),
  ...(ws.outputIntentProfileId !== undefined && { outputIntentProfileId: ws.outputIntentProfileId }),
  outputIntentColorSpace: ws.outputIntentColorSpace,
  ...(ws.outputIntentConformance !== undefined && { outputIntentConformance: ws.outputIntentConformance }),
  spotColorPolicy: ws.spotColorPolicy,
  spotRegistry: ws.spotRegistry,
  initialGState,
  initialQDepth,
  ...(canonicalizeAlternate !== undefined && { canonicalizeAlternate }),
  onInvokeXObject: (name, gstate, qDepth): void => {
    invocations.push({ kind: 'form', name, gstate, qDepth });
  },
  onInvokePattern: (name, gstate, qDepth): void => {
    invocations.push({ kind: 'pattern', name, gstate, qDepth });
  },
  onInvokeFont: (font, gstate, qDepth, glyphNames): void => {
    invocations.push({
      kind: 'type3',
      font,
      gstate,
      qDepth,
      ...(glyphNames !== undefined && { glyphNames }),
    });
  },
  onInvokeExtGState: (name, gstate, qDepth): void => {
    invocations.push({ kind: 'smaskG', name, gstate, qDepth });
  },
  ...(ws.mode === 'final' && ws.profile === 'pdfx4'
    ? {
        onUsedGlyphs: (font: ResolvedFont, bytes: Buffer): void => {
          const codes = extractFontCodes(font, bytes);
          if (codes === undefined) return;
          const key = font.objectId ?? (() => {
            let existing = ws.fontObjectUsageKeys.get(font);
            if (existing === undefined) {
              existing = `font-object:${ws.nextFontUsageKey++}`;
              ws.fontObjectUsageKeys.set(font, existing);
            }
            return existing;
          })();
          let entry = ws.fontUsedCodes.get(key);
          if (entry === undefined) {
            entry = { font, codes: new Set<number>() };
            ws.fontUsedCodes.set(key, entry);
          }
          for (const code of codes) entry.codes.add(code);
        },
      }
    : {}),
  ...(ws.currentPageColorUsage !== undefined && ws.profile === 'pdfx4'
    ? {
        onPaintColorSpace: (colorSpace: ResolvedColorSpace): void => {
          const usage = ws.currentPageColorUsage;
          if (usage === undefined) return;
          if (colorSpace.kind === 'separation') {
            if (colorSpace.name !== 'All' && colorSpace.name !== 'None') {
              usage.separationPlates.add(colorSpace.name);
            }
          } else {
            usage.otherColorants = true;
          }
        },
      }
    : {}),
  ...(ws.mode === 'final' && ws.profile === 'pdfx4'
    ? {
        onTransparency: (): void => {
          if (ws.suppressPageTransparencyDepth === 0) {
            ws.currentPageUsesTransparency = true;
          }
        },
      }
    : {}),
});

/**
 * Inspects a transparency `/Group` dictionary's blending colour space (`/CS`).
 *
 * @param ws - Walk state.
 * @param groupNode - `/Group` dict node or reference.
 * @param scope - Active resource scope.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const processGroupDict = async (
  ws: WalkState,
  groupNode: RuleNode,
  scope: ResolvedScope,
  location: string,
  isPageGroup = false,
): Promise<void> => {
  let group: RuleNode;
  try {
    group = await resolveDeref(ws.reader, groupNode);
  } catch (error) {
    reportError(ws, 'R-CS-UNKNOWN', `Cannot resolve transparency /Group: ${formatErrorMessage(error, String(error))}`, location);
    return;
  }
  checkNodeNameLimits(ws, group, location);
  const entries = getRuleEntries(group);
  if (entries === undefined) return;
  let subtypeNode: RuleNode | undefined;
  try {
    subtypeNode = await derefEntry(ws.reader, entries, 'S');
  } catch (error) {
    reportError(ws, 'R-CS-UNKNOWN', `Cannot resolve /Group /S: ${formatErrorMessage(error, String(error))}`, location);
    return;
  }
  if (getRuleName(subtypeNode) !== 'Transparency') return;
  if (ws.mode === 'final') {
    for (const boolKey of ['I', 'K'] as const) {
      const valNode = entries.get(boolKey);
      if (valNode !== undefined && !isExplicitNull(valNode)) {
        try {
          const resolvedVal = await resolveDeref(ws.reader, valNode);
          if (resolvedVal.kind !== 'boolean') {
            ws.violations.push({
              ruleId: 'R-GROUP',
              message: `Transparency /Group /${boolKey} must be a boolean (got ${resolvedVal.kind})`,
              objectRef: location,
            });
          }
        } catch (error) {
          reportError(ws, 'R-GROUP', `Cannot resolve /Group /${boolKey}: ${formatErrorMessage(error, String(error))}`, location);
        }
      }
    }
  }
  const rawCsNode = entries.get('CS');
  let csNode: RuleNode | undefined;
  if (rawCsNode !== undefined) {
    try {
      csNode = await resolveDeref(ws.reader, rawCsNode);
    } catch (error) {
      reportError(
        ws,
        'R-CS-UNKNOWN',
        `Cannot resolve transparency /Group /CS: ${formatErrorMessage(error, String(error))}`,
        `${location}/CS`,
      );
      return;
    }
  }
  if (csNode === undefined || isExplicitNull(csNode)) {
    if (isPageGroup && ws.mode === 'final' && ws.profile === 'pdfx4') {
      ws.violations.push({
        ruleId: 'R-GROUP',
        message: 'Page transparency /Group must specify a /CS blending colour space (ISO 15930-7 §6.20)',
        objectRef: location,
      });
      ws.violations.push({
        ruleId: 'R-TRANSPARENCY-GROUP',
        message: 'Page transparency /Group must specify a /CS blending colour space (ISO 15930-7 §6.20)',
        objectRef: location,
      });
    }
    return;
  }
  const cs = await resolveColorSpaceValue(ws, csNode, scope.raw.colorSpaceEntries, scope.scopeId, `${location}/CS`);
  recordColorSpaceResult(ws, cs, `${location}/CS`, scope.colorSpaces);
  if (isPageGroup && ws.mode === 'final' && ws.profile === 'pdfx4') {
    const groupViolation = evaluateTransparencyGroupColorSpace(cs, ws.outputIntentColorSpace, `${location}/CS`);
    if (groupViolation !== undefined) ws.violations.push(groupViolation);
  }
};

const resolveScanEntry = async (
  ws: WalkState,
  entries: Map<string, RuleNode>,
  key: string,
): Promise<RuleNode | undefined> => {
  const raw = entries.get(key);
  if (raw === undefined) return undefined;
  try {
    return await resolveDeref(ws.reader, raw);
  } catch {
    return undefined;
  }
};

const extGStateNodeUsesTransparency = async (
  ws: WalkState,
  gsNode: RuleNode,
): Promise<boolean> => {
  const entries = getRuleEntries(gsNode);
  if (entries === undefined) return false;
  const ca = await resolveScanEntry(ws, entries, 'ca');
  if (ca !== undefined && !isExplicitNull(ca)) {
    if (ca.kind !== 'number' || !Number.isFinite(ca.value)) return true;
    if (ca.value < 1) return true;
  }
  const CA = await resolveScanEntry(ws, entries, 'CA');
  if (CA !== undefined && !isExplicitNull(CA)) {
    if (CA.kind !== 'number' || !Number.isFinite(CA.value)) return true;
    if (CA.value < 1) return true;
  }
  const bm = await resolveScanEntry(ws, entries, 'BM');
  if (bm !== undefined && !isExplicitNull(bm)) {
    if (bm.kind === 'name') {
      if (bm.value !== 'Normal' && bm.value !== 'Compatible') return true;
    } else if (bm.kind === 'array') {
      for (const item of bm.items) {
        let resolvedItem: RuleNode;
        try {
          resolvedItem = await resolveDeref(ws.reader, item);
        } catch {
          return true;
        }
        if (resolvedItem.kind !== 'name' || (resolvedItem.value !== 'Normal' && resolvedItem.value !== 'Compatible')) {
          return true;
        }
      }
    } else {
      return true;
    }
  }
  const smask = await resolveScanEntry(ws, entries, 'SMask');
  if (smask !== undefined && !isExplicitNull(smask)) {
    if (!(smask.kind === 'name' && smask.value === 'None')) return true;
  }
  return false;
};

const groupNodeIsTransparency = async (
  ws: WalkState,
  groupRaw: RuleNode | undefined,
): Promise<boolean> => {
  if (groupRaw === undefined || isExplicitNull(groupRaw)) return false;
  let group: RuleNode;
  try {
    group = await resolveDeref(ws.reader, groupRaw);
  } catch {
    return false;
  }
  const entries = getRuleEntries(group);
  if (entries === undefined) return false;
  const subtype = await resolveScanEntry(ws, entries, 'S');
  return getRuleName(subtype) === 'Transparency';
};

/**
 * Executes a scoped content stream (Form XObject or tiling Pattern) with
 * memoization, optional transparency `/Group` checks, nested invocation
 * dispatch, and unreferenced resource traversal when the stream owns its own
 * `/Resources` scope.
 *
 * @param ws - Walk state.
 * @param stream - Resolved Form or Pattern stream node.
 * @param scope - Active resource scope for the stream.
 * @param parentScope - Caller's resource scope (compared to avoid prematurely running parent unreferenced resources).
 * @param location - Diagnostic location.
 * @param inheritedGState - Graphics state inherited from caller.
 * @param inheritedQDepth - Graphics-state stack depth inherited from caller.
 * @param inType3CharProc - True when executing inside a Type3 glyph `CharProcs` stream.
 * @throws {Error} When stream decoding or content parsing fails.
 */
const executeScopedContentStream = async (
  ws: WalkState,
  stream: RuleNodeStream,
  scope: ResolvedScope,
  parentScope: ResolvedScope,
  location: string,
  inheritedGState: ContentGState,
  inheritedQDepth: number,
  inType3CharProc = false,
  transparencyKind: 'form' | 'pattern' = 'form',
): Promise<void> => {
  const group = stream.entries.get('Group');
  if (group !== undefined) {
    if (ws.profile === 'pdfx1a') {
      addViolations(ws, evaluateX1aTransparency(
        await resolveGroupEntryForX1a(ws, stream, group),
        location,
        transparencyKind,
        ws.pdfx1aVersion,
      ));
    } else {
      if (
        ws.mode === 'final'
        && ws.profile === 'pdfx4'
        && ws.suppressPageTransparencyDepth === 0
        && await groupNodeIsTransparency(ws, group)
      ) {
        ws.currentPageUsesTransparency = true;
      }
      await processGroupDict(ws, group, scope, `${location}/Group`);
    }
  }
  const bytes = await ws.reader.decodeStream(stream);
  const ops = readContentOperations(bytes);
  await checkContentOcBdc(ws, scope, ops, location);
  const nested: InvocationRequest[] = [];
  if (ws.mode === 'final') {
    const canonicalizeAlternate = await buildInlineCanonicalizer(ws, scope, ops, location);
    addViolations(
      ws,
      evaluateContentOperations(
        ops,
        contentContext(ws, scope, location, inheritedGState, inheritedQDepth, nested, canonicalizeAlternate, inType3CharProc),
        ws.profile,
        ws.pdfx1aVersion,
      ),
    );
  } else {
    evaluateArtworkOperations(ws, ops, scope, location, inheritedGState, inheritedQDepth, nested);
  }
  await dispatchInvocations(ws, scope, nested);
  if (scope !== parentScope) {
    await processUnreferencedResources(ws, scope);
  }
};

/**
 * Validates and executes a Form XObject stream with cycle protection and
 * graphics-state/depth propagation.
 *
 * @param ws - Walk state.
 * @param formRef - Form XObject stream node or reference.
 * @param parentScope - Caller's resource scope.
 * @param location - Diagnostic location.
 * @param explicitKey - Optional canonical memoization key.
 * @param streamRulesAlreadyChecked - True when stream rules already ran in `buildScope`.
 * @param inheritedGState - Caller graphics state.
 * @param inheritedQDepth - Caller `q`/`Q` depth.
 * @throws This function does not throw.
 */
const processFormStream = async (
  ws: WalkState,
  formRef: RuleNode,
  parentScope: ResolvedScope,
  location: string,
  explicitKey: string | undefined,
  streamRulesAlreadyChecked: boolean,
  inheritedGState: ContentGState,
  inheritedQDepth: number,
): Promise<void> => {
  const siteKey = explicitKey ?? (formRef.kind === 'ref' ? `form:${formRef.id}` : `form:${location}`);
  const initialMemoKey = `${siteKey}|scope:${parentScope.scopeId}|${serializeGStateKey(inheritedGState)}|${inheritedQDepth}`;
  if (ws.activeFormKeys.has(siteKey)) {
    reportError(ws, 'R-XOBJECT', `Cyclic Form XObject invocation detected (${siteKey})`, location);
    return;
  }
  if (ws.visitedInvocations.has(initialMemoKey)) return;
  ws.activeFormKeys.add(siteKey);
  try {
    let form: RuleNode;
    try {
      form = await resolveDeref(ws.reader, formRef);
    } catch (error) {
      reportError(ws, 'R-XOBJECT', `Cannot resolve Form XObject: ${formatErrorMessage(error, String(error))}`, location);
      return;
    }
    if (form.kind !== 'stream') {
      reportError(ws, 'R-XOBJECT', `Form XObject is not a stream (got ${form.kind})`, location);
      return;
    }
    checkNodeNameLimits(ws, form, location);
    await inspectObjectMetadata(ws, form, location);
    const subtypeNode = await derefEntry(ws.reader, form.entries, 'Subtype');
    const subtype = getRuleName(subtypeNode);
    if (subtype !== undefined && subtype !== 'Form') {
      reportError(ws, 'R-XOBJECT', `Expected Form XObject /Subtype /Form (got /${subtype})`, location);
      return;
    }
    const formOcNode = form.entries.get('OC');
    if (formOcNode !== undefined && !isExplicitNull(formOcNode)) {
      await checkOcNodeReference(ws, formOcNode, `${location}/OC`);
    }
    const formResources = form.entries.get('Resources');
    const scope = formResources !== undefined && !isExplicitNull(formResources)
      ? await buildScope(ws, formResources, `${location}/Resources`, parentScope)
      : parentScope;
    const effectiveMemoKey = `${siteKey}|scope:${scope.scopeId}|${serializeGStateKey(inheritedGState)}|${inheritedQDepth}`;
    if (ws.visitedInvocations.has(effectiveMemoKey)) return;
    ws.visitedContentSites.add(siteKey);
    ws.visitedInvocations.add(initialMemoKey);
    ws.visitedInvocations.add(effectiveMemoKey);
    if (ws.mode === 'final' && !streamRulesAlreadyChecked && markStreamRulesEvaluated(ws, form, 'xobject')) {
      const headerStream = await derefXObjectHeader(ws.reader, form);
      addViolations(ws, evaluateStreamRules(headerStream, location, {
        resourceKind: 'xobject',
        profile: ws.profile,
        pdfx1aVersion: ws.pdfx1aVersion,
        allowJpxDecode: ws.allowJpxDecode,
      }));
    }
    await executeScopedContentStream(ws, form, scope, parentScope, location, inheritedGState, inheritedQDepth);
  } catch (error) {
    reportError(
      ws,
      'R-OPERATOR',
      `Form XObject decode/parse failure: ${formatErrorMessage(error, String(error))}`,
      location,
    );
  } finally {
    ws.activeFormKeys.delete(siteKey);
  }
};

/**
 * Validates and executes a tiling Pattern stream (PatternType 1) or shading
 * Pattern dictionary (PatternType 2).
 *
 * @param ws - Walk state.
 * @param patternRef - Pattern node or reference.
 * @param objectId - Optional indirect object ID for memoization.
 * @param parentScope - Caller's resource scope.
 * @param location - Diagnostic location.
 * @param inheritedGState - Caller graphics state.
 * @param inheritedQDepth - Caller `q`/`Q` depth.
 * @throws This function does not throw.
 */
const processPattern = async (
  ws: WalkState,
  patternRef: RuleNode,
  objectId: string | undefined,
  parentScope: ResolvedScope,
  location: string,
  inheritedGState: ContentGState,
  inheritedQDepth: number,
): Promise<void> => {
  let pattern: RuleNode;
  try {
    pattern = await resolveDeref(ws.reader, patternRef);
  } catch (error) {
    reportError(ws, 'R-OPERATOR', `Cannot resolve Pattern: ${formatErrorMessage(error, String(error))}`, location);
    return;
  }
  await inspectObjectMetadata(ws, pattern, location);
  if (pattern.kind === 'stream') {
    const siteKey = objectId !== undefined ? `pattern:${objectId}` : `pattern:${location}`;
    const initialMemoKey = `${siteKey}|scope:${parentScope.scopeId}|${serializeGStateKey(inheritedGState)}|${inheritedQDepth}`;
    if (ws.activeFormKeys.has(siteKey)) {
      reportError(ws, 'R-OPERATOR', `Cyclic Pattern invocation detected at ${location}`, location);
      return;
    }
    if (ws.visitedInvocations.has(initialMemoKey)) return;
    ws.activeFormKeys.add(siteKey);
    try {
      checkNodeNameLimits(ws, pattern, location);
      if (ws.mode === 'final') await runStreamRules(ws, pattern, location);
      const patternOcNode = pattern.entries.get('OC');
      if (patternOcNode !== undefined && !isExplicitNull(patternOcNode)) {
        await checkOcNodeReference(ws, patternOcNode, `${location}/OC`);
      }
      const patternTypeNode = await derefEntry(ws.reader, pattern.entries, 'PatternType');
      const patternType = getRuleNumber(patternTypeNode);
      if (patternType === PATTERN_TYPE_SHADING) {
        reportError(ws, 'R-OPERATOR', 'Shading pattern (PatternType 2) must be a dictionary, not a stream', location);
        await processShadingRef(ws, pattern.entries.get('Shading'), parentScope, `${location}/Shading`);
        return;
      }
      if (patternType !== undefined && patternType !== PATTERN_TYPE_TILING) {
        reportError(ws, 'R-OPERATOR', `Invalid /PatternType ${patternType} in Pattern stream`, location);
        return;
      }
      const patternResources = pattern.entries.get('Resources');
      const scope = patternResources !== undefined
        ? await buildScope(ws, patternResources, `${location}/Resources`, parentScope)
        : parentScope;
      const effectiveMemoKey = `${siteKey}|scope:${scope.scopeId}|${serializeGStateKey(inheritedGState)}|${inheritedQDepth}`;
      if (ws.visitedInvocations.has(effectiveMemoKey)) return;
      ws.visitedContentSites.add(siteKey);
      ws.visitedInvocations.add(initialMemoKey);
      ws.visitedInvocations.add(effectiveMemoKey);
      await executeScopedContentStream(ws, pattern, scope, parentScope, location, inheritedGState, inheritedQDepth, false, 'pattern');
    } catch (error) {
      reportError(
        ws,
        'R-OPERATOR',
        `Pattern decode/parse failure: ${formatErrorMessage(error, String(error))}`,
        location,
      );
    } finally {
      ws.activeFormKeys.delete(siteKey);
    }
    return;
  }
  const entries = getRuleEntries(pattern);
  if (entries === undefined) return;
  checkNodeNameLimits(ws, pattern, location);
  const patternOcNode = entries.get('OC');
  if (patternOcNode !== undefined && !isExplicitNull(patternOcNode)) {
    await checkOcNodeReference(ws, patternOcNode, `${location}/OC`);
  }
  try {
    const patternTypeNode = await derefEntry(ws.reader, entries, 'PatternType');
    const patternType = getRuleNumber(patternTypeNode);
    if (patternType === PATTERN_TYPE_SHADING) {
      await processShadingRef(ws, entries.get('Shading'), parentScope, `${location}/Shading`);
    } else if (patternType === PATTERN_TYPE_TILING) {
      reportError(ws, 'R-OPERATOR', 'Tiling pattern (PatternType 1) must be a stream, not a dictionary', location);
    } else if (patternType !== undefined) {
      reportError(ws, 'R-OPERATOR', `Invalid /PatternType ${patternType} in Pattern dictionary`, location);
    }
  } catch (error) {
    reportError(ws, 'R-OPERATOR', `Cannot resolve Pattern /PatternType: ${formatErrorMessage(error, String(error))}`, location);
  }
};

/**
 * Resolves and validates a Shading dictionary/stream referenced by a shading Pattern.
 *
 * @param ws - Walk state.
 * @param shadingRef - Optional `/Shading` node or reference.
 * @param scope - Active resource scope.
 * @param location - Diagnostic location.
 * @throws This function does not throw.
 */
const processShadingRef = async (
  ws: WalkState,
  shadingRef: RuleNode | undefined,
  scope: ResolvedScope,
  location: string,
): Promise<void> => {
  if (shadingRef === undefined) return;
  let shading: RuleNode;
  try {
    shading = await resolveDeref(ws.reader, shadingRef);
  } catch (error) {
    reportError(ws, 'R-CS-UNKNOWN', `Cannot resolve Shading: ${formatErrorMessage(error, String(error))}`, location);
    return;
  }
  checkNodeNameLimits(ws, shading, location);
  await inspectObjectMetadata(ws, shading, location);
  if (shading.kind === 'stream') await runStreamRules(ws, shading, location);
  if (ws.profile === 'pdfx1a') {
    const resolvedShadingType = await resolveX1aShadingType(ws, shading, location);
    addViolations(ws, evaluateX1aShading(shading, location, resolvedShadingType));
  }
  const entries = getRuleEntries(shading);
  if (entries === undefined) return;
  const csNode = entries.get('ColorSpace');
  if (csNode !== undefined) {
    const cs = await resolveColorSpaceValue(ws, csNode, scope.raw.colorSpaceEntries, scope.scopeId, `${location}/ColorSpace`);
    recordColorSpaceResult(ws, cs, `${location}/ColorSpace`, scope.colorSpaces);
  } else {
    // PDF 1.6 Table 4.28: /ColorSpace is required in every shading dictionary.
    reportError(ws, 'R-CS-UNKNOWN', 'Shading dictionary is missing required /ColorSpace', location);
  }
};

/**
 * Evaluates content operations in artwork RGB detection mode (AD-7).
 *
 * Drives the shared {@link createGStateTracker} from `rules.ts` so `gs`
 * font/OP/op/OPM updates stay identical to final mode, reuses
 * {@link inspectInlineColorSpaceForRgb}, flags non-`ImageMask` inline images
 * omitting `/CS`, and avoids double-reporting named/Image/Shading colour
 * spaces already checked in `buildScope`.
 *
 * @param ws - Walk state.
 * @param operations - Parsed content operations.
 * @param scope - Active resource scope.
 * @param location - Diagnostic location.
 * @param initialGState - Inherited caller graphics state.
 * @param initialQDepth - Inherited caller `q`/`Q` depth.
 * @param invocations - Collected nested invocation requests.
 * @throws This function does not throw.
 */
const evaluateArtworkOperations = (
  ws: WalkState,
  operations: readonly ContentOperation[],
  scope: ResolvedScope,
  location: string,
  initialGState: ContentGState,
  initialQDepth: number,
  invocations: InvocationRequest[],
): void => {
  const tracker = createGStateTracker(initialGState, initialQDepth);

  for (const op of operations) {
    if (op.kind === 'inlineImage') {
      const csOperand = op.dict.get('CS') ?? op.dict.get('ColorSpace');
      const imOperand = op.dict.get('IM') ?? op.dict.get('ImageMask');
      const isImageMask = imOperand?.kind === 'boolean' && imOperand.value;
      if (csOperand === undefined && !isImageMask) {
        ws.undetermined.push({
          reason: 'Inline image omits /ColorSpace; cannot verify absence of RGB',
          location: `${location}/inlineImage`,
        });
        continue;
      }
      const finding = inspectInlineColorSpaceForRgb(csOperand, scope.colorSpaces);
      if (finding.rgb !== null) {
        ws.rgbFindings.push({ colorSpace: finding.rgb, location: `${location}/inlineImage` });
      }
      if (finding.undetermined !== null) {
        ws.undetermined.push({ reason: finding.undetermined, location: `${location}/inlineImage` });
      }
      const inlineDeviceName = csOperand?.kind === 'name'
        ? normalizeDeviceColorSpaceName(csOperand.value, true)
        : csOperand?.kind === 'array' && csOperand.items[0]?.kind === 'name'
          ? normalizeDeviceColorSpaceName(csOperand.items[0].value, true)
          : undefined;
      if (inlineDeviceName !== undefined) {
        ws.artworkDeviceColorSpaces.push({ colorSpace: inlineDeviceName, location: `${location}/inlineImage` });
      }
      continue;
    }
    switch (op.name) {
      case 'q': {
        tracker.push();
        break;
      }
      case 'Q': {
        tracker.pop();
        break;
      }
      case 'gs': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name !== undefined && tracker.applyExtGState(name, scope.extGStates)) {
          invocations.push({ kind: 'smaskG', name, gstate: { ...tracker.state }, qDepth: tracker.qDepth });
        }
        break;
      }
      case 'Tf': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        tracker.applyFont(name, scope.fonts);
        break;
      }
      case 'Tr': {
        const mode = op.operands[0]?.kind === 'number' ? op.operands[0].value : undefined;
        tracker.applyTextRenderMode(mode);
        break;
      }
      case 'rg':
      case 'RG': {
        ws.rgbFindings.push({ colorSpace: 'DeviceRGB', location });
        ws.artworkDeviceColorSpaces.push({ colorSpace: 'DeviceRGB', location });
        tracker.applyDeviceColorSpace('DeviceRGB', op.name === 'RG');
        break;
      }
      case 'g':
      case 'G': {
        ws.artworkDeviceColorSpaces.push({ colorSpace: 'DeviceGray', location });
        tracker.applyDeviceColorSpace('DeviceGray', op.name === 'G');
        break;
      }
      case 'k':
      case 'K': {
        ws.artworkDeviceColorSpaces.push({ colorSpace: 'DeviceCMYK', location });
        tracker.applyDeviceColorSpace('DeviceCMYK', op.name === 'K');
        break;
      }
      case 'cs':
      case 'CS': {
        const isStroke = op.name === 'CS';
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        if (name === undefined) {
          ws.undetermined.push({ reason: `${op.name} operand must be a colour space name`, location });
          break;
        }
        if (name === 'DeviceRGB' || name === 'DefaultRGB') {
          ws.rgbFindings.push({ colorSpace: 'DeviceRGB', location });
          ws.artworkDeviceColorSpaces.push({ colorSpace: 'DeviceRGB', location });
          tracker.applyDeviceColorSpace('DeviceRGB', isStroke);
        } else if (name === 'DeviceCMYK' || name === 'DeviceGray') {
          ws.artworkDeviceColorSpaces.push({ colorSpace: name, location });
          tracker.applyDeviceColorSpace(name, isStroke);
        } else {
          const resolved = tracker.applyColorSpaceName(name, isStroke, scope.colorSpaces);
          // Named colour spaces in scope.colorSpaces were already evaluated during buildScope.
          if (resolved.kind === 'unknown') {
            ws.undetermined.push({ reason: resolved.reason, location });
          }
        }
        break;
      }
      case 'scn':
      case 'SCN': {
        const activeCs = op.name === 'SCN' ? tracker.state.strokeCS : tracker.state.fillCS;
        if (activeCs.kind === 'pattern') {
          const last = op.operands[op.operands.length - 1];
          if (last?.kind === 'name') {
            invocations.push({ kind: 'pattern', name: last.value, gstate: { ...tracker.state }, qDepth: tracker.qDepth });
          }
        }
        break;
      }
      case 'Tj':
      case "'":
      case '"':
      case 'TJ': {
        if (tracker.state.font?.subtype === 'Type3') {
          const { strings } = extractTextOperandStrings(op);
          const glyphNames = collectType3GlyphNames(tracker.state.font, strings);
          invocations.push({
            kind: 'type3',
            font: tracker.state.font,
            gstate: { ...tracker.state },
            qDepth: tracker.qDepth,
            ...(glyphNames !== undefined && { glyphNames }),
          });
        }
        break;
      }
      case 'Do': {
        const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
        const xobj = name === undefined ? undefined : scope.xObjects.get(name);
        if (xobj?.kind === 'form' && name !== undefined) {
          invocations.push({ kind: 'form', name, gstate: { ...tracker.state }, qDepth: tracker.qDepth });
        }
        // Image XObject colour spaces are already recorded during buildScope (avoid duplicates).
        break;
      }
      default:
        break;
    }
  }
};

const isFilespecDictionary = async (
  ws: WalkState,
  entries: Map<string, RuleNode>,
  assumeFilespec = false,
): Promise<boolean> => {
  const typeRaw = entries.get('Type');
  if (typeRaw !== undefined && !isExplicitNull(typeRaw)) {
    try {
      const typeNode = await resolveDeref(ws.reader, typeRaw);
      return getRuleName(typeNode) === 'Filespec';
    } catch {
      return false;
    }
  }
  if (!assumeFilespec) return false;
  return ['F', 'UF', 'DOS', 'Mac', 'Unix'].some((key) => entries.has(key));
};

const checkFilespecDictionary = async (
  ws: WalkState,
  node: RuleNode,
  location: string,
  assumeFilespec = false,
): Promise<void> => {
  const entries = getRuleEntries(node);
  if (entries === undefined) return;
  if (!(await isFilespecDictionary(ws, entries, assumeFilespec))) return;
  const efRaw = entries.get('EF');
  if (efRaw === undefined || isExplicitNull(efRaw)) {
    ws.violations.push({
      ruleId: 'R-FILESPEC-EF',
      message: 'File specification dictionary must contain an /EF entry (ISO 15930-7 §6.7)',
      objectRef: location,
    });
    return;
  }
  try {
    const efNode = await resolveDeref(ws.reader, efRaw);
    const efEntries = getRuleEntries(efNode);
    if (efEntries === undefined || efEntries.size === 0) {
      ws.violations.push({
        ruleId: 'R-FILESPEC-EF',
        message: 'File specification dictionary /EF must be a non-empty dictionary (ISO 15930-7 §6.7)',
        objectRef: `${location}/EF`,
      });
    }
  } catch (error) {
    ws.violations.push({
      ruleId: 'R-FILESPEC-EF',
      message: `File specification dictionary /EF cannot be resolved: ${formatErrorMessage(error, String(error))}`,
      objectRef: `${location}/EF`,
    });
  }
};

const checkEmbeddedFilesNameTree = async (
  ws: WalkState,
  node: RuleNode,
  location: string,
  visitedRefs: Set<string>,
  depth: number,
): Promise<void> => {
  if (depth > MAX_OUTLINE_DEPTH) return;
  if (node.kind === 'ref') {
    if (visitedRefs.has(node.id)) return;
    visitedRefs.add(node.id);
  }
  let resolved: RuleNode;
  try {
    resolved = await resolveDeref(ws.reader, node);
  } catch (error) {
    ws.violations.push({
      ruleId: 'R-FILESPEC-EF',
      message: `Cannot resolve ${location}: ${formatErrorMessage(error, String(error))}`,
      objectRef: location,
    });
    return;
  }
  const entries = getRuleEntries(resolved);
  if (entries === undefined) return;
  const namesRaw = entries.get('Names');
  if (namesRaw !== undefined && !isExplicitNull(namesRaw)) {
    try {
      const names = await resolveDeref(ws.reader, namesRaw);
      if (names.kind === 'array') {
        for (let i = 1; i < names.items.length; i += 2) {
          const valueRaw = names.items[i];
          if (valueRaw === undefined || isExplicitNull(valueRaw)) continue;
          const value = await resolveDeref(ws.reader, valueRaw);
          await checkFilespecDictionary(ws, value, `${location}/Names[${Math.floor(i / 2)}]`, true);
        }
      }
    } catch (error) {
      ws.violations.push({
        ruleId: 'R-FILESPEC-EF',
        message: `Cannot resolve ${location}/Names: ${formatErrorMessage(error, String(error))}`,
        objectRef: `${location}/Names`,
      });
    }
  }
  const kidsRaw = entries.get('Kids');
  if (kidsRaw !== undefined && !isExplicitNull(kidsRaw)) {
    try {
      const kids = await resolveDeref(ws.reader, kidsRaw);
      if (kids.kind === 'array') {
        for (let i = 0; i < kids.items.length; i += 1) {
          const kid = kids.items[i];
          if (kid !== undefined) {
            await checkEmbeddedFilesNameTree(ws, kid, `${location}/Kids[${i}]`, visitedRefs, depth + 1);
          }
        }
      }
    } catch (error) {
      ws.violations.push({
        ruleId: 'R-FILESPEC-EF',
        message: `Cannot resolve ${location}/Kids: ${formatErrorMessage(error, String(error))}`,
        objectRef: `${location}/Kids`,
      });
    }
  }
};

const validateTrapNetAnnotation = async (
  ws: WalkState,
  aEntries: Map<string, RuleNode>,
  location: string,
): Promise<void> => {
  ws.hasTrapNetAnnotation = true;
  const fontFauxingRaw = aEntries.get('FontFauxing');
  if (fontFauxingRaw !== undefined && !isExplicitNull(fontFauxingRaw)) {
    try {
      const resolved = await resolveDeref(ws.reader, fontFauxingRaw);
      const nonEmpty = resolved.kind !== 'array' || resolved.items.length > 0;
      if (nonEmpty) {
        ws.violations.push({
          ruleId: 'R-TRAPNET',
          message: 'TrapNet annotation /FontFauxing must be absent or an empty array (ISO 15930-7 §6.9)',
          objectRef: `${location}/FontFauxing`,
        });
      }
    } catch (error) {
      reportError(
        ws,
        'R-TRAPNET',
        `Cannot resolve TrapNet /FontFauxing: ${formatErrorMessage(error, String(error))}`,
        `${location}/FontFauxing`,
      );
    }
  }

  const checkPcm = async (container: Map<string, RuleNode>, pcmLocation: string): Promise<void> => {
    const pcmRaw = container.get('PCM');
    if (pcmRaw === undefined || isExplicitNull(pcmRaw)) return;
    try {
      const resolved = await resolveDeref(ws.reader, pcmRaw);
      const name = getRuleName(resolved);
      if (name !== ws.outputIntentColorSpace) {
        ws.violations.push({
          ruleId: 'R-TRAPNET',
          message: `TrapNet /PCM must match OutputIntent colour space /${ws.outputIntentColorSpace} (got ${name !== undefined ? `/${name}` : resolved.kind}; ISO 15930-7 §6.9)`,
          objectRef: pcmLocation,
        });
      }
    } catch (error) {
      reportError(
        ws,
        'R-TRAPNET',
        `Cannot resolve TrapNet /PCM: ${formatErrorMessage(error, String(error))}`,
        pcmLocation,
      );
    }
  };

  await checkPcm(aEntries, `${location}/PCM`);
  const apRaw = aEntries.get('AP');
  if (apRaw === undefined || isExplicitNull(apRaw)) return;
  try {
    const ap = await resolveDeref(ws.reader, apRaw);
    const apEntries = getRuleEntries(ap);
    const nRaw = apEntries?.get('N');
    if (nRaw === undefined || isExplicitNull(nRaw)) return;
    const normal = await resolveDeref(ws.reader, nRaw);
    if (normal.kind === 'stream') {
      await checkPcm(normal.entries, `${location}/AP/N/PCM`);
      return;
    }
    const states = getRuleEntries(normal);
    if (states === undefined) return;
    for (const [stateName, stateRaw] of states) {
      if (isExplicitNull(stateRaw)) continue;
      const stateNode = await resolveDeref(ws.reader, stateRaw);
      if (stateNode.kind === 'stream') {
        await checkPcm(stateNode.entries, `${location}/AP/N/${stateName}/PCM`);
      }
    }
  } catch (error) {
    reportError(
      ws,
      'R-TRAPNET',
      `Cannot inspect TrapNet /AP /N: ${formatErrorMessage(error, String(error))}`,
      `${location}/AP/N`,
    );
  }
};

/**
 * Validates catalog-level interactive actions (`/OpenAction`, `/AA`,
 * `/AcroForm /XFA`, `/Names`, and `/Outlines` actions) in final mode.
 *
 * @param ws - Walk state.
 * @param catalog - Resolved catalog dictionary node.
 * @throws This function does not throw.
 */
const checkCatalogActions = async (ws: WalkState, catalog: RuleNode): Promise<void> => {
  const entries = getRuleEntries(catalog);
  if (entries === undefined) return;
  for (const key of CATALOG_PROHIBITED_ACTION_KEYS) {
    const val = entries.get(key);
    if (val !== undefined && !isExplicitNull(val)) {
      ws.violations.push({
        ruleId: 'R-ACTION',
        message: `Catalog must not contain /${key}`,
        objectRef: 'Catalog',
      });
    }
  }
  const permsNode = entries.get('Perms');
  if (permsNode !== undefined && !isExplicitNull(permsNode)) {
    try {
      const perms = await resolveDeref(ws.reader, permsNode);
      addViolations(ws, evaluateCatalogPerms(perms, 'Catalog/Perms'));
    } catch (error) {
      reportError(ws, 'R-PERMS', `Cannot resolve Catalog /Perms: ${formatErrorMessage(error, String(error))}`, 'Catalog/Perms');
    }
  }
  // PDF/X-4 §6.26: Catalog /NeedsRendering true is prohibited.
  const needsRenderingNode = entries.get('NeedsRendering');
  if (needsRenderingNode !== undefined && !isExplicitNull(needsRenderingNode)) {
    try {
      const nr = await resolveDeref(ws.reader, needsRenderingNode);
      if (nr.kind === 'boolean' && nr.value === true) {
        ws.violations.push({
          ruleId: 'R-ACTION',
          message: 'Catalog /NeedsRendering must not be true in PDF/X-4',
          objectRef: 'Catalog',
        });
      }
    } catch (error) {
      reportError(ws, 'R-ACTION', `Cannot resolve Catalog /NeedsRendering: ${formatErrorMessage(error, String(error))}`, 'Catalog');
    }
  }
  // PDF/X-4 §6.26: Catalog /AcroForm /XFA and /NeedAppearances true are prohibited;
  // widget fields must not contain /A or /AA actions.
  const acroFormNode = entries.get('AcroForm');
  if (acroFormNode !== undefined && !isExplicitNull(acroFormNode)) {
    try {
      const acroForm = await resolveDeref(ws.reader, acroFormNode);
      checkNodeNameLimits(ws, acroForm, 'Catalog/AcroForm');
      const acroEntries = getRuleEntries(acroForm);
      const xfa = acroEntries?.get('XFA');
      if (xfa !== undefined && !isExplicitNull(xfa)) {
        ws.violations.push({
          ruleId: 'R-ACTION',
          message: 'Catalog /AcroForm must not contain /XFA',
          objectRef: 'Catalog/AcroForm',
        });
      }
      const needAppearancesNode = acroEntries?.get('NeedAppearances');
      if (needAppearancesNode !== undefined && !isExplicitNull(needAppearancesNode)) {
        const na = await resolveDeref(ws.reader, needAppearancesNode);
        if (na.kind === 'boolean' && na.value === true) {
          ws.violations.push({
            ruleId: 'R-ACROFORM-APPEARANCE',
            message: 'Catalog /AcroForm /NeedAppearances must not be true in PDF/X-4',
            objectRef: 'Catalog/AcroForm',
          });
        }
      }
      const fieldsNode = acroEntries?.get('Fields');
      if (fieldsNode !== undefined && !isExplicitNull(fieldsNode)) {
        const visitedFields = new Set<string>();
        const walkFields = async (arrNode: RuleNode, depth: number): Promise<void> => {
          if (depth > MAX_OUTLINE_DEPTH) return;
          const arr = await resolveDeref(ws.reader, arrNode);
          if (arr.kind !== 'array') return;
          for (let i = 0; i < arr.items.length; i += 1) {
            const item = arr.items[i];
            if (item === undefined) continue;
            if (item.kind === 'ref') {
              if (visitedFields.has(item.id)) continue;
              visitedFields.add(item.id);
            }
            const field = await resolveDeref(ws.reader, item);
            const fEntries = getRuleEntries(field);
            if (fEntries === undefined) continue;
            for (const actKey of ['A', 'AA'] as const) {
              const act = fEntries.get(actKey);
              if (act !== undefined && !isExplicitNull(act)) {
                ws.violations.push({
                  ruleId: 'R-ACTION',
                  message: `AcroForm field must not contain /${actKey} action`,
                  objectRef: `Catalog/AcroForm/Fields[${i}]`,
                });
              }
            }
            const kids = fEntries.get('Kids');
            if (kids !== undefined && !isExplicitNull(kids)) {
              await walkFields(kids, depth + 1);
            }
          }
        };
        await walkFields(fieldsNode, 0);
      }
    } catch (error) {
      ws.violations.push({
        ruleId: 'R-ACTION',
        message: `Cannot resolve Catalog /AcroForm: ${formatErrorMessage(error, String(error))}`,
        objectRef: 'Catalog/AcroForm',
      });
    }
  }
  const namesNode = entries.get('Names');
  if (namesNode !== undefined && !isExplicitNull(namesNode)) {
    try {
      const names = await resolveDeref(ws.reader, namesNode);
      checkNodeNameLimits(ws, names, 'Catalog/Names');
      const namesEntries = getRuleEntries(names);
      for (const key of NAMES_PROHIBITED_KEYS) {
        const val = namesEntries?.get(key);
        if (val !== undefined && !isExplicitNull(val)) {
          ws.violations.push({
            ruleId: 'R-ACTION',
            message: `Catalog /Names must not contain /${key}`,
            objectRef: 'Catalog/Names',
          });
        }
      }
      const embeddedFilesNode = namesEntries?.get('EmbeddedFiles');
      if (embeddedFilesNode !== undefined && !isExplicitNull(embeddedFilesNode)) {
        await checkEmbeddedFilesNameTree(
          ws,
          embeddedFilesNode,
          'Catalog/Names/EmbeddedFiles',
          new Set<string>(),
          0,
        );
      }
    } catch (error) {
      ws.violations.push({
        ruleId: 'R-ACTION',
        message: `Cannot resolve Catalog /Names: ${formatErrorMessage(error, String(error))}`,
        objectRef: 'Catalog/Names',
      });
    }
  }
  const outlinesNode = entries.get('Outlines');
  if (outlinesNode !== undefined && !isExplicitNull(outlinesNode)) {
    const visited = new Set<string>();
    const visitOutline = async (node: RuleNode, depth: number, preResolved?: RuleNode): Promise<void> => {
      if (depth > MAX_OUTLINE_DEPTH) {
        ws.violations.push({
          ruleId: 'R-STRUCT-LIMIT',
          message: `Outline nesting depth exceeds ${MAX_OUTLINE_DEPTH}`,
          objectRef: 'Outlines',
        });
        return;
      }
      const key = node.kind === 'ref' ? node.id : undefined;
      if (key !== undefined) {
        if (visited.has(key)) {
          reportError(ws, 'R-ACTION', `Cyclic Outline item reference detected (${key})`, 'Outlines');
          return;
        }
        visited.add(key);
      }
      let item: RuleNode;
      if (preResolved !== undefined) {
        item = preResolved;
      } else {
        try {
          item = await resolveDeref(ws.reader, node);
        } catch (error) {
          ws.violations.push({
            ruleId: 'R-ACTION',
            message: `Cannot resolve Outline item: ${formatErrorMessage(error, String(error))}`,
            objectRef: 'Outlines',
          });
          return;
        }
      }
      checkNodeNameLimits(ws, item, 'Outlines');
      const itemEntries = getRuleEntries(item);
      if (itemEntries === undefined) return;
      const actionNode = itemEntries.get('A');
      if (actionNode !== undefined && !isExplicitNull(actionNode)) {
        ws.violations.push({
          ruleId: 'R-ACTION',
          message: 'Outline item must not contain /A action',
          objectRef: 'Outlines',
        });
      }
      const first = itemEntries.get('First');
      if (first !== undefined && !isExplicitNull(first)) {
        let current: RuleNode | undefined = first;
        const siblingSeen = new Set<string>();
        while (current !== undefined && !isExplicitNull(current)) {
          const sibKey = current.kind === 'ref' ? current.id : undefined;
          if (sibKey !== undefined) {
            if (siblingSeen.has(sibKey)) {
              reportError(ws, 'R-ACTION', `Cyclic Outline sibling reference detected (${sibKey})`, 'Outlines');
              break;
            }
            siblingSeen.add(sibKey);
          }
          let resolvedCurrent: RuleNode;
          try {
            resolvedCurrent = await resolveDeref(ws.reader, current);
          } catch (error) {
            ws.violations.push({
              ruleId: 'R-ACTION',
              message: `Cannot resolve Outline sibling: ${formatErrorMessage(error, String(error))}`,
              objectRef: 'Outlines',
            });
            break;
          }
          checkNodeNameLimits(ws, resolvedCurrent, 'Outlines');
          const curEntries = getRuleEntries(resolvedCurrent);
          if (curEntries === undefined) break;
          await visitOutline(current, depth + 1, resolvedCurrent);
          current = curEntries.get('Next');
        }
      }
    };
    await visitOutline(outlinesNode, 0);
  }
};

/** Returns the expected component count for a resolved colour space (used for `/SMask /BC` checks). */
const getColorSpaceComponentCount = (cs: ResolvedColorSpace): number | undefined => {
  switch (cs.kind) {
    case 'device':
      if (cs.name === 'DeviceGray') return 1;
      if (cs.name === 'DeviceRGB') return 3;
      if (cs.name === 'DeviceCMYK') return 4;
      return undefined;
    case 'calgray':
    case 'indexed':
    case 'separation':
      return 1;
    case 'calrgb':
    case 'lab':
      return 3;
    case 'icc':
      return cs.channels;
    case 'devicen':
      return cs.names.length;
    default:
      return undefined;
  }
};

/**
 * Collects indirect OCG references from nested arrays such as `/Order` and
 * `/RBGroups`, resolving indirect array references and ignoring string labels.
 *
 * @param ws - Walk state with a PDF node reader.
 * @param node - Optional array/ref node.
 * @param out - Output reference ID list.
 * @param visitedRefs - Cycle guard for indirect references.
 * @returns Resolves when traversal completes.
 * @throws This function does not throw.
 */
const collectNestedOcRefs = async (
  ws: WalkState,
  node: RuleNode | undefined,
  out: string[],
  visitedRefs: Set<string> = new Set(),
): Promise<void> => {
  if (node === undefined || isExplicitNull(node)) return;
  if (node.kind === 'ref') {
    if (visitedRefs.has(node.id)) return;
    visitedRefs.add(node.id);
    let resolved: RuleNode;
    try {
      resolved = await resolveDeref(ws.reader, node);
    } catch {
      return;
    }
    if (resolved.kind === 'array') {
      for (const item of resolved.items) {
        await collectNestedOcRefs(ws, item, out, visitedRefs);
      }
    } else if (resolved.kind === 'dict') {
      out.push(node.id);
    }
    return;
  }
  if (node.kind !== 'array') return;
  for (const item of node.items) {
    if (item.kind === 'ref' || item.kind === 'array') {
      await collectNestedOcRefs(ws, item, out, visitedRefs);
    }
  }
};

/**
 * Validates that an OMDC `/OCGs` entry or `/VE` operand references a
 * registered OCG.
 *
 * @param ws - Walk state (with `registeredOcgs` populated).
 * @param node - Reference node to validate.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkRegisteredOcgReference = (ws: WalkState, node: RuleNode, location: string): void => {
  if (node.kind !== 'ref') {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Optional content reference at ${location} must be an indirect OCG reference`,
      objectRef: location,
    });
    return;
  }
  const registered = ws.registeredOcgs;
  if (registered === undefined || !registered.has(node.id)) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Optional content group ${node.id} at ${location} is not registered in Catalog /OCProperties /OCGs`,
      objectRef: location,
    });
  }
};

/**
 * Recursively validates an OCMD `/VE` visibility expression per ISO 32000-1
 * §8.11.2.2.
 *
 * @param ws - Walk state.
 * @param node - Visibility expression node (array or indirect ref to array).
 * @param location - Diagnostic location.
 * @param depth - Current recursion depth.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateVisibilityExpression = async (
  ws: WalkState,
  node: RuleNode,
  location: string,
  depth: number,
): Promise<void> => {
  if (depth > MAX_OC_VISIBILITY_DEPTH) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Visibility expression nesting depth exceeds ${MAX_OC_VISIBILITY_DEPTH}`,
      objectRef: location,
    });
    return;
  }
  let expr = node;
  if (expr.kind === 'ref') {
    try {
      expr = await resolveDeref(ws.reader, expr);
    } catch (error) {
      reportError(ws, 'R-OCG-CONFIG', `Cannot resolve visibility expression: ${formatErrorMessage(error, String(error))}`, location);
      return;
    }
  }
  if (expr.kind !== 'array') {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Visibility expression at ${location} must be an array (got ${expr.kind})`,
      objectRef: location,
    });
    return;
  }
  const operator = getRuleName(expr.items[0]);
  if (operator !== 'And' && operator !== 'Or' && operator !== 'Not') {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Visibility expression at ${location} must start with /And, /Or, or /Not (got ${operator !== undefined ? `/${operator}` : 'invalid'})`,
      objectRef: location,
    });
    return;
  }
  const operands = expr.items.slice(1);
  if (operator === 'Not' && operands.length !== 1) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Visibility expression /Not at ${location} must have exactly one operand`,
      objectRef: location,
    });
    return;
  }
  if (operator !== 'Not' && operands.length === 0) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Visibility expression /${operator} at ${location} must have at least one operand`,
      objectRef: location,
    });
    return;
  }
  for (let i = 0; i < operands.length; i += 1) {
    const operand = operands[i];
    if (operand === undefined) continue;
    const operandLocation = `${location}[${i + 1}]`;
    if (operand.kind === 'ref') {
      checkRegisteredOcgReference(ws, operand, operandLocation);
    } else if (operand.kind === 'array') {
      await validateVisibilityExpression(ws, operand, operandLocation, depth + 1);
    } else if (operand.kind === 'dict' || operand.kind === 'stream') {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: `Visibility expression operand at ${operandLocation} must be a registered OCG reference or nested expression`,
        objectRef: operandLocation,
      });
    } else {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: `Visibility expression operand at ${operandLocation} has invalid type ${operand.kind}`,
        objectRef: operandLocation,
      });
    }
  }
};

/**
 * Validates an OCMD dictionary's `/OCGs` and `/VE` membership references.
 *
 * @param ws - Walk state.
 * @param entries - OCMD dictionary entries.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateOcmdEntries = async (
  ws: WalkState,
  entries: Map<string, RuleNode>,
  location: string,
): Promise<void> => {
  const ocgsNode = entries.get('OCGs');
  if (ocgsNode !== undefined && !isExplicitNull(ocgsNode)) {
    try {
      const resolvedOcgs = await resolveDeref(ws.reader, ocgsNode);
      if (resolvedOcgs.kind === 'array') {
        for (let i = 0; i < resolvedOcgs.items.length; i += 1) {
          const item = resolvedOcgs.items[i];
          if (item === undefined || isExplicitNull(item)) continue;
          checkRegisteredOcgReference(ws, item, `${location}/OCMD/OCGs[${i}]`);
        }
      } else {
        checkRegisteredOcgReference(ws, ocgsNode, `${location}/OCMD/OCGs`);
      }
    } catch (error) {
      reportError(ws, 'R-OCG-CONFIG', `Cannot resolve OCMD /OCGs: ${formatErrorMessage(error, String(error))}`, `${location}/OCMD/OCGs`);
    }
  }
  const veNode = entries.get('VE');
  if (veNode !== undefined && !isExplicitNull(veNode)) {
    await validateVisibilityExpression(ws, veNode, `${location}/OCMD/VE`, 0);
  }
};

/**
 * Validates an `/OC` usage node (OCG or OCMD, direct or indirect reference)
 * against registered Catalog `/OCProperties /OCGs` entries.
 *
 * @param ws - Walk state.
 * @param ocNode - `/OC`, `/Properties` value, or `/OCGs` target node.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkOcNodeReference = async (
  ws: WalkState,
  ocNode: RuleNode | undefined,
  location: string,
): Promise<void> => {
  if (ws.mode !== 'final' || ocNode === undefined) return;
  const dedupKey = `${location}|${ocNode.kind === 'ref' ? ocNode.id : 'inline'}`;
  if (ws.reportedOcUsageKeys.has(dedupKey)) return;
  ws.reportedOcUsageKeys.add(dedupKey);
  if (ws.registeredOcgs === undefined) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Optional content reference at ${location} used but Catalog /OCProperties is missing`,
      objectRef: location,
    });
    return;
  }
  let target: RuleNode;
  if (ocNode.kind === 'ref') {
    try {
      target = await resolveDeref(ws.reader, ocNode);
    } catch (error) {
      reportError(ws, 'R-OCG-CONFIG', `Cannot resolve optional content reference ${ocNode.id}: ${formatErrorMessage(error, String(error))}`, location);
      return;
    }
  } else {
    target = ocNode;
  }
  await inspectObjectMetadata(ws, target, location);
  const entries = getRuleEntries(target);
  if (entries === undefined) {
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `Optional content reference at ${location} must resolve to an /OCG or /OCMD dictionary (got ${target.kind})`,
      objectRef: location,
    });
    return;
  }
  let typeName: string | undefined;
  try {
    typeName = getRuleName(await derefEntry(ws.reader, entries, 'Type'));
  } catch (error) {
    reportError(ws, 'R-OCG-CONFIG', `Cannot resolve optional content /Type: ${formatErrorMessage(error, String(error))}`, location);
    return;
  }
  if (typeName === 'OCG') {
    if (ocNode.kind !== 'ref') {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: `OCG at ${location} must be an indirect reference registered in Catalog /OCProperties /OCGs`,
        objectRef: location,
      });
      return;
    }
    if (!ws.registeredOcgs.has(ocNode.id)) {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: `OCG ${ocNode.id} referenced at ${location} is not registered in Catalog /OCProperties /OCGs`,
        objectRef: location,
      });
    }
    return;
  }
  if (typeName === 'OCMD') {
    await validateOcmdEntries(ws, entries, location);
    return;
  }
  ws.violations.push({
    ruleId: 'R-OCG-CONFIG',
    message: `Optional content reference at ${location} must target /Type /OCG or /Type /OCMD (got ${typeName !== undefined ? `/${typeName}` : 'missing'})`,
    objectRef: location,
  });
};

/**
 * Checks `BDC /OC` marked-content operators against `/Resources /Properties`
 * and validates referenced OCG/OCMD nodes.
 *
 * @param ws - Walk state.
 * @param scope - Active resource scope containing `/Properties`.
 * @param operations - Parsed content operations.
 * @param location - Diagnostic location.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkContentOcBdc = async (
  ws: WalkState,
  scope: ResolvedScope,
  operations: readonly ContentOperation[],
  location: string,
): Promise<void> => {
  if (ws.mode !== 'final') return;
  for (let i = 0; i < operations.length; i += 1) {
    const op = operations[i];
    if (op === undefined || op.kind !== 'operator' || op.name !== 'BDC') continue;
    const tagOperand = op.operands[0];
    if (tagOperand?.kind !== 'name' || tagOperand.value !== 'OC') continue;
    const propOperand = op.operands[1];
    const bdcLocation = `${location}/BDC[${i}]/OC`;
    if (propOperand === undefined) {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: 'BDC /OC requires a Property resource name or dictionary operand',
        objectRef: bdcLocation,
      });
      continue;
    }
    if (propOperand.kind === 'name') {
      const propNode = scope.raw.propertyEntries.get(propOperand.value);
      if (propNode === undefined) {
        ws.violations.push({
          ruleId: 'R-OCG-CONFIG',
          message: `BDC /OC references missing /Properties resource /${propOperand.value}`,
          objectRef: `${location}/Properties/${propOperand.value}`,
        });
        continue;
      }
      await checkOcNodeReference(ws, propNode, `${location}/Properties/${propOperand.value}`);
      continue;
    }
    if (propOperand.kind === 'dict') {
      await checkOcNodeReference(ws, convertContentOperandToRuleNode(propOperand), bdcLocation);
      continue;
    }
    ws.violations.push({
      ruleId: 'R-OCG-CONFIG',
      message: `BDC /OC operand must be a Property name or dictionary (got ${propOperand.kind})`,
      objectRef: bdcLocation,
    });
  }
};

const readOcStringValue = (node: RuleNode | undefined): string | undefined => {
  if (node === undefined) return undefined;
  if (node.kind === 'string') return Buffer.from(node.bytes).toString('latin1');
  if (node.kind === 'name') return node.value;
  return undefined;
};

const resolveOcRefArray = (node: RuleNode | undefined): string[] => {
  if (node?.kind !== 'array') return [];
  const refs: string[] = [];
  for (const item of node.items) {
    if (item.kind === 'ref') refs.push(item.id);
  }
  return refs;
};

const resolveOcConfig = async (
  ws: WalkState,
  cfgNode: RuleNode,
  isDefault: boolean,
  location: string,
): Promise<OcConfigInfo | undefined> => {
  const cfg = await resolveDeref(ws.reader, cfgNode);
  const cfgEntries = getRuleEntries(cfg);
  if (cfgEntries === undefined) return undefined;
  const nameNode = await derefEntry(ws.reader, cfgEntries, 'Name');
  const baseStateNode = await derefEntry(ws.reader, cfgEntries, 'BaseState');
  const onNode = await derefEntry(ws.reader, cfgEntries, 'ON');
  const offNode = await derefEntry(ws.reader, cfgEntries, 'OFF');
  const lockedNode = await derefEntry(ws.reader, cfgEntries, 'Locked');
  const rbgroupsNode = await derefEntry(ws.reader, cfgEntries, 'RBGroups');
  const orderNode = await derefEntry(ws.reader, cfgEntries, 'Order');
  const rawAs = cfgEntries.get('AS');
  const asNode = rawAs !== undefined ? await resolveDeref(ws.reader, rawAs) : undefined;
  const hasAsKey = asNode !== undefined && !isExplicitNull(asNode);
  const asEvents: OcUsageEventInfo[] = [];
  const asOcgRefs: string[] = [];
  if (asNode?.kind === 'array') {
    for (const item of asNode.items) {
      const evNode = await resolveDeref(ws.reader, item);
      const evEntries = getRuleEntries(evNode);
      if (evEntries === undefined) continue;
      const eventNode = await derefEntry(ws.reader, evEntries, 'Event');
      const catNode = await derefEntry(ws.reader, evEntries, 'Category');
      const category = catNode?.kind === 'array'
        ? catNode.items.map((c) => getRuleName(c)).filter((c): c is string => c !== undefined)
        : undefined;
      asEvents.push({
        ...(eventNode !== undefined && getRuleName(eventNode) !== undefined && { event: getRuleName(eventNode)! }),
        ...(category !== undefined && { category }),
      });
      const rawAsOcgs = evEntries.get('OCGs');
      if (rawAsOcgs !== undefined && !isExplicitNull(rawAsOcgs)) {
        const resolvedAsOcgs = await resolveDeref(ws.reader, rawAsOcgs);
        if (resolvedAsOcgs.kind === 'array') {
          asOcgRefs.push(...resolveOcRefArray(resolvedAsOcgs));
        } else if (rawAsOcgs.kind === 'ref') {
          asOcgRefs.push(rawAsOcgs.id);
        }
      }
    }
  }
  const lockedRefs = resolveOcRefArray(lockedNode);
  const rbgroupRefs: string[] = [];
  await collectNestedOcRefs(ws, rbgroupsNode, rbgroupRefs);
  const orderRefs: string[] = [];
  await collectNestedOcRefs(ws, orderNode, orderRefs);
  const orderEntryCount = orderNode?.kind === 'array' ? orderNode.items.length : undefined;
  const name = readOcStringValue(nameNode);
  const baseState = getRuleName(baseStateNode);
  return {
    location,
    isDefault,
    ...(name !== undefined && { name }),
    ...(baseState !== undefined && { baseState }),
    onRefs: resolveOcRefArray(onNode),
    offRefs: resolveOcRefArray(offNode),
    ...(lockedRefs.length > 0 && { lockedRefs }),
    ...(rbgroupRefs.length > 0 && { rbgroupRefs }),
    ...(orderEntryCount !== undefined && { orderEntryCount }),
    ...(orderRefs.length > 0 && { orderRefs }),
    hasAsKey,
    ...(asOcgRefs.length > 0 && { asOcgRefs }),
    ...(asEvents.length > 0 && { asEvents }),
  };
};

/**
 * Validates Catalog `/OCProperties` per ISO 15930-7:2010 §6.24 and records
 * registered OCG ref IDs on `ws.registeredOcgs`.
 */
const checkCatalogOcProperties = async (ws: WalkState, catalog: RuleNode): Promise<void> => {
  const entries = getRuleEntries(catalog);
  const ocPropsNode = entries?.get('OCProperties');
  if (ocPropsNode === undefined || isExplicitNull(ocPropsNode)) return;
  try {
    const ocProps = await resolveDeref(ws.reader, ocPropsNode);
    const ocEntries = getRuleEntries(ocProps);
    if (ocEntries === undefined) {
      ws.violations.push({
        ruleId: 'R-OCG-CONFIG',
        message: 'Catalog /OCProperties must be a dictionary',
        objectRef: 'Catalog/OCProperties',
      });
      return;
    }
    const ocgsNode = await derefEntry(ws.reader, ocEntries, 'OCGs');
    const hasOcgs = ocgsNode !== undefined && !isExplicitNull(ocgsNode);
    const ocgsValidArray = ocgsNode?.kind === 'array';
    const ocgs: OcGroupInfo[] = [];
    const registered = new Set<string>();
    if (ocgsValidArray) {
      for (let i = 0; i < ocgsNode.items.length; i += 1) {
        const item = ocgsNode.items[i];
        if (item === undefined) continue;
        if (item.kind !== 'ref') {
          ws.violations.push({
            ruleId: 'R-OCG-CONFIG',
            message: `Catalog /OCProperties /OCGs[${i}] must be an indirect OCG reference (got ${item.kind})`,
            objectRef: `Catalog/OCProperties/OCGs[${i}]`,
          });
          continue;
        }
        const refKey = item.id;
        registered.add(refKey);
        const ocg = await resolveDeref(ws.reader, item);
        await inspectObjectMetadata(ws, ocg, `Catalog/OCProperties/OCGs[${i}]`);
        const gEntries = getRuleEntries(ocg);
        const typeNode = gEntries !== undefined ? await derefEntry(ws.reader, gEntries, 'Type') : undefined;
        const nameNode = gEntries !== undefined ? await derefEntry(ws.reader, gEntries, 'Name') : undefined;
        const typeName = getRuleName(typeNode);
        const name = readOcStringValue(nameNode);
        ocgs.push({
          refKey,
          ...(typeName !== undefined && { typeName }),
          ...(name !== undefined && { name }),
        });
      }
    }
    ws.registeredOcgs = registered;
    const dNode = ocEntries.get('D');
    const defaultConfig = dNode !== undefined && !isExplicitNull(dNode)
      ? await resolveOcConfig(ws, dNode, true, 'Catalog/OCProperties/D')
      : undefined;
    const configsNode = await derefEntry(ws.reader, ocEntries, 'Configs');
    const configs: OcConfigInfo[] = [];
    if (configsNode?.kind === 'array') {
      for (let i = 0; i < configsNode.items.length; i += 1) {
        const cItem = configsNode.items[i];
        if (cItem === undefined) continue;
        const resolvedCfg = await resolveOcConfig(ws, cItem, false, `Catalog/OCProperties/Configs[${i}]`);
        if (resolvedCfg !== undefined) configs.push(resolvedCfg);
      }
    }
    addViolations(
      ws,
      evaluateOcProperties({
        hasOcgs,
        ocgsValidArray,
        ocgs,
        ...(defaultConfig !== undefined && { defaultConfig }),
        ...(configs.length > 0 && { configs }),
      }),
    );
  } catch (error) {
    reportError(
      ws,
      'R-OCG-CONFIG',
      `Cannot validate Catalog /OCProperties: ${formatErrorMessage(error, String(error))}`,
      'Catalog/OCProperties',
    );
  }
};

/** Normalized axis-aligned PDF page/annotation box (`[minX, minY, maxX, maxY]`). */
type NormalizedPdfBox = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

/**
 * Resolves a PDF rectangle array (`[x0 y0 x1 y1]`) into normalized min/max bounds.
 *
 * @param ws - Walk state.
 * @param node - Optional rectangle node/reference.
 * @returns Normalized finite box, or `undefined` when absent/invalid.
 * @throws This function does not throw.
 */
const resolveNormalizedPdfBox = async (
  ws: WalkState,
  node: RuleNode | undefined,
): Promise<NormalizedPdfBox | undefined> => {
  if (node === undefined || isExplicitNull(node)) return undefined;
  let resolved: RuleNode;
  try {
    resolved = await resolveDeref(ws.reader, node);
  } catch {
    return undefined;
  }
  if (resolved.kind !== 'array' || resolved.items.length !== 4) return undefined;
  const coords: number[] = [];
  for (const item of resolved.items) {
    let valueNode = item;
    if (valueNode.kind === 'ref') {
      try {
        valueNode = await resolveDeref(ws.reader, valueNode);
      } catch {
        return undefined;
      }
    }
    if (valueNode.kind !== 'number' || !Number.isFinite(valueNode.value)) return undefined;
    coords.push(valueNode.value);
  }
  const [x0, y0, x1, y1] = coords;
  if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined) return undefined;
  return {
    minX: Math.min(x0, x1),
    minY: Math.min(y0, y1),
    maxX: Math.max(x0, x1),
    maxY: Math.max(y0, y1),
  };
};

/**
 * Computes the bounding union of two normalized PDF boxes.
 *
 * @param a - First box.
 * @param b - Second box.
 * @returns Union box.
 * @throws This function does not throw.
 */
const unionPdfBoxes = (a: NormalizedPdfBox, b: NormalizedPdfBox): NormalizedPdfBox => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});

/**
 * Resolves the ISO 15930-7 §6.17 comparison box as the union of present
 * BleedBox/TrimBox/ArtBox values, falling back to CropBox then MediaBox.
 *
 * @param ws - Walk state.
 * @param effectiveEntries - Collected page effective entries (inherited + page boxes).
 * @returns Normalized comparison box, or `undefined` when no valid page box exists.
 * @throws This function does not throw.
 */
const resolveEffectiveClipBox = async (
  ws: WalkState,
  effectiveEntries: Map<string, RuleNode>,
): Promise<NormalizedPdfBox | undefined> => {
  const bleedBox = await resolveNormalizedPdfBox(ws, effectiveEntries.get('BleedBox'));
  const trimBox = await resolveNormalizedPdfBox(ws, effectiveEntries.get('TrimBox'));
  const artBox = await resolveNormalizedPdfBox(ws, effectiveEntries.get('ArtBox'));
  const cropBox = await resolveNormalizedPdfBox(ws, effectiveEntries.get('CropBox'));
  const mediaBox = await resolveNormalizedPdfBox(ws, effectiveEntries.get('MediaBox'));
  const contentBoxes = [bleedBox, trimBox, artBox].filter(
    (box): box is NormalizedPdfBox => box !== undefined,
  );
  if (contentBoxes.length > 0) {
    return contentBoxes.reduce((accumulator, box) => unionPdfBoxes(accumulator, box));
  }
  return cropBox ?? mediaBox;
};

/**
 * Returns whether an annotation rectangle is completely separated from a page box.
 *
 * @param rect - Normalized annotation rectangle.
 * @param box - Normalized comparison page box.
 * @returns True when the rectangle lies entirely outside the box (touching edges excluded).
 * @throws This function does not throw.
 */
const isAnnotationRectOutsideBox = (rect: NormalizedPdfBox, box: NormalizedPdfBox): boolean =>
  rect.maxX <= box.minX
  || rect.minX >= box.maxX
  || rect.maxY <= box.minY
  || rect.minY >= box.maxY;

/**
 * Validates and resource-walks annotation appearance streams (`/AP /N`).
 *
 * @param ws - Walk state.
 * @param annotEntries - Annotation dictionary entries.
 * @param pageScope - Active page resource scope for appearance fallback resources.
 * @param location - Annotation diagnostic location.
 * @param requireAppearance - When true, missing/invalid `/AP /N` is an `R-ANNOT` violation.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const processAnnotationAppearance = async (
  ws: WalkState,
  annotEntries: Map<string, RuleNode>,
  pageScope: ResolvedScope,
  location: string,
  requireAppearance: boolean,
): Promise<void> => {
  const apNode = annotEntries.get('AP');
  if (apNode === undefined || isExplicitNull(apNode)) {
    if (requireAppearance) {
      ws.violations.push({
        ruleId: 'R-ANNOT',
        message: 'PrinterMark annotation must contain /AP /N appearance stream',
        objectRef: `${location}/AP`,
      });
    }
    return;
  }
  let apNodeResolved: RuleNode;
  try {
    apNodeResolved = await resolveDeref(ws.reader, apNode);
  } catch (error) {
    ws.violations.push({
      ruleId: 'R-ANNOT',
      message: `Cannot resolve annotation /AP: ${formatErrorMessage(error, String(error))}`,
      objectRef: `${location}/AP`,
    });
    return;
  }
  const apEntries = getRuleEntries(apNodeResolved);
  if (apEntries === undefined) {
    ws.violations.push({
      ruleId: 'R-ANNOT',
      message: `Annotation /AP must be a dictionary (got ${apNodeResolved.kind})`,
      objectRef: `${location}/AP`,
    });
    return;
  }
  const normalNode = apEntries.get('N');
  if (normalNode === undefined || isExplicitNull(normalNode)) {
    if (requireAppearance) {
      ws.violations.push({
        ruleId: 'R-ANNOT',
        message: 'PrinterMark annotation /AP must contain /N appearance stream',
        objectRef: `${location}/AP/N`,
      });
    }
    return;
  }
  let normalResolved: RuleNode;
  try {
    normalResolved = await resolveDeref(ws.reader, normalNode);
  } catch (error) {
    ws.violations.push({
      ruleId: 'R-ANNOT',
      message: `Cannot resolve annotation /AP /N: ${formatErrorMessage(error, String(error))}`,
      objectRef: `${location}/AP/N`,
    });
    return;
  }
  const appearanceStreams: Array<{ stream: RuleNodeStream; location: string }> = [];
  if (normalResolved.kind === 'stream') {
    appearanceStreams.push({ stream: normalResolved, location: `${location}/AP/N` });
  } else if (normalResolved.kind === 'dict') {
    for (const [stateName, stateNode] of normalResolved.entries) {
      if (isExplicitNull(stateNode)) continue;
      try {
        const resolvedState = await resolveDeref(ws.reader, stateNode);
        if (resolvedState.kind === 'stream') {
          appearanceStreams.push({ stream: resolvedState, location: `${location}/AP/N/${stateName}` });
        } else {
          ws.violations.push({
            ruleId: 'R-ANNOT',
            message: `Annotation /AP /N/${stateName} must be a Form XObject stream (got ${resolvedState.kind})`,
            objectRef: `${location}/AP/N/${stateName}`,
          });
        }
      } catch (error) {
        ws.violations.push({
          ruleId: 'R-ANNOT',
          message: `Cannot resolve annotation /AP /N/${stateName}: ${formatErrorMessage(error, String(error))}`,
          objectRef: `${location}/AP/N/${stateName}`,
        });
      }
    }
    if (appearanceStreams.length === 0) {
      ws.violations.push({
        ruleId: 'R-ANNOT',
        message: 'Annotation /AP /N appearance-state dictionary contains no stream',
        objectRef: `${location}/AP/N`,
      });
      return;
    }
  } else {
    ws.violations.push({
      ruleId: 'R-ANNOT',
      message: `Annotation /AP /N must be a stream or appearance-state dictionary (got ${normalResolved.kind})`,
      objectRef: `${location}/AP/N`,
    });
    return;
  }
  for (const candidate of appearanceStreams) {
    let subtype: string | undefined;
    try {
      subtype = getRuleName(await derefEntry(ws.reader, candidate.stream.entries, 'Subtype'));
    } catch (error) {
      ws.violations.push({
        ruleId: 'R-ANNOT',
        message: `Cannot resolve annotation appearance stream /Subtype: ${formatErrorMessage(error, String(error))}`,
        objectRef: candidate.location,
      });
      continue;
    }
    if (subtype !== 'Form') {
      ws.violations.push({
        ruleId: 'R-ANNOT',
        message: `Annotation appearance stream must have /Subtype /Form (got ${subtype ?? 'missing'})`,
        objectRef: candidate.location,
      });
      continue;
    }
    await processFormStream(
      ws,
      candidate.stream,
      pageScope,
      candidate.location,
      undefined,
      false,
      createInitialContentGState(),
      0,
    );
  }
};

/**
 * Walks a PDF document (catalog, pages, resources, content) and returns
 * violations (final mode) or RGB findings / undetermined colour spaces
 * (artwork mode).
 *
 * @param catalog - Resolved catalog dictionary node.
 * @param reader - Object reader.
 * @param options - Walk mode and policy.
 * @returns {@link WalkPdfResult}.
 * @throws {Error} When the page tree cannot be read or is malformed.
 */
export const walkPdfDocument = async (
  catalog: RuleNode,
  reader: PdfNodeReader,
  options: WalkPdfOptions,
): Promise<WalkPdfResult> => {
  const ws: WalkState = {
    reader,
    mode: options.mode,
    profile: options.profile ?? 'pdfx4',
    pdfx1aVersion: options.pdfx1aVersion ?? '2001',
    violations: [],
    rgbFindings: [],
    undetermined: [],
    artworkDeviceColorSpaces: [],
    jpxImages: [],
    allowJpxDecode: options.allowJpxDecode === true,
    spotRegistry: createSpotColorRegistry(),
    ...(options.outputIntentProfileId !== undefined && { outputIntentProfileId: options.outputIntentProfileId }),
    outputIntentColorSpace: options.outputIntentColorSpace ?? 'DeviceCMYK',
    ...(options.outputIntentConformance !== undefined && { outputIntentConformance: options.outputIntentConformance }),
    spotColorPolicy: options.spotColorPolicy ?? 'convert-to-process',
    seenFontTags: new Map(),
    activeFormKeys: new Set(),
    visitedInvocations: new Set(),
    visitedContentSites: new Set(),
    formScopeCache: new WeakMap(),
    processedUnrefScopes: new WeakSet(),
    checkedNameNodes: new WeakSet(),
    evaluatedIccAlternateIds: new Map(),
    evaluatedIccAlternateStreams: new WeakMap(),
    reportedStandaloneIccAlts: new WeakSet(),
    resolvedFontsByObjectId: new Map(),
    evaluatedStreamRules: new WeakSet(),
    evaluatedXObjectStreamRules: new WeakSet(),
    evaluatedImageAlternateStreams: new WeakSet(),
    evaluatedStreamRuleIds: new Set(),
    deferredFontsByObjectId: new Map(),
    reportedOcUsageKeys: new Set(),
    fontUsedCodes: new Map(),
    fontObjectUsageKeys: new WeakMap(),
    nextFontUsageKey: 0,
    documentPageColorUsages: [],
    currentPageUsesTransparency: false,
    suppressPageTransparencyDepth: 0,
    hasTrapNetAnnotation: false,
    nextScopeId: 0,
    inspectedMetadataRefs: new Set(),
  };

  if (options.mode === 'final') {
    if (options.skipCatalogActions !== true) {
      checkNodeNameLimits(ws, catalog, 'Catalog');
      await checkCatalogActions(ws, catalog);
    }
    await checkCatalogOcProperties(ws, catalog);
  }

  const pages = await collectPdfPages(reader, catalog);
  const selectedPages = options.firstPageOnly === true ? pages.slice(0, 1) : pages;
  for (const page of selectedPages) {
    checkNodeNameLimits(ws, page.page, page.location);
    await inspectObjectMetadata(ws, page.page, page.location);
    const entries = getRuleEntries(page.page);
    ws.currentPageColorUsage = { separationPlates: new Set<string>(), otherColorants: false };
    ws.currentPageUsesTransparency = false;
    const scope = await buildScope(ws, page.resources, `${page.location}/Resources`);
    if (options.mode === 'final' && entries !== undefined) {
      if (entries.has('Annots')) {
        const annotsNode = entries.get('Annots');
        let annots: RuleNode | undefined;
        try {
          annots = annotsNode === undefined ? undefined : await resolveDeref(reader, annotsNode);
        } catch (error) {
          ws.violations.push({
            ruleId: 'R-ANNOT',
            message: `Cannot resolve page /Annots: ${formatErrorMessage(error, String(error))}`,
            objectRef: page.location,
          });
          annots = undefined;
        }
        const isEmptyArray = annots?.kind === 'array' && annots.items.length === 0;
        if (annots !== undefined && !isEmptyArray && !isExplicitNull(annots)) {
          if (options.allowNonPrintingAnnots === true && ws.profile !== 'pdfx1a' && annots.kind === 'array') {
            const clipBox = await resolveEffectiveClipBox(ws, page.effectiveEntries);
            for (let i = 0; i < annots.items.length; i += 1) {
              const annotItem = annots.items[i];
              if (annotItem === undefined) continue;
              const annotLocation = `${page.location}/Annots[${i}]`;
              let annot: RuleNode;
              try {
                annot = await resolveDeref(reader, annotItem);
              } catch (error) {
                ws.violations.push({
                  ruleId: 'R-ANNOT',
                  message: `Cannot resolve page annotation [${i}]: ${formatErrorMessage(error, String(error))}`,
                  objectRef: annotLocation,
                });
                continue;
              }
              const aEntries = getRuleEntries(annot);
              if (aEntries === undefined) {
                ws.violations.push({
                  ruleId: 'R-ANNOT',
                  message: `Page annotation [${i}] must be a dictionary (got ${annot.kind})`,
                  objectRef: annotLocation,
                });
                continue;
              }
              const hasAction = (aEntries.has('A') && !isExplicitNull(aEntries.get('A')))
                || (aEntries.has('AA') && !isExplicitNull(aEntries.get('AA')));
              if (hasAction) {
                ws.violations.push({
                  ruleId: 'R-ACTION',
                  message: `Page annotation [${i}] must not contain /A or /AA action`,
                  objectRef: annotLocation,
                });
              }
              await checkFilespecDictionary(ws, annot, annotLocation);
              const fsRaw = aEntries.get('FS');
              if (fsRaw !== undefined && !isExplicitNull(fsRaw)) {
                try {
                  const fsNode = await resolveDeref(reader, fsRaw);
                  await checkFilespecDictionary(ws, fsNode, `${annotLocation}/FS`, true);
                } catch (error) {
                  ws.violations.push({
                    ruleId: 'R-FILESPEC-EF',
                    message: `Cannot resolve page annotation [${i}] /FS: ${formatErrorMessage(error, String(error))}`,
                    objectRef: `${annotLocation}/FS`,
                  });
                }
              }
              let aSubtype: string | undefined;
              const subtypeNode = aEntries.get('Subtype');
              if (subtypeNode !== undefined && !isExplicitNull(subtypeNode)) {
                try {
                  aSubtype = getRuleName(await resolveDeref(reader, subtypeNode));
                } catch (error) {
                  ws.violations.push({
                    ruleId: 'R-ANNOT',
                    message: `Cannot resolve page annotation [${i}] /Subtype: ${formatErrorMessage(error, String(error))}`,
                    objectRef: `${annotLocation}/Subtype`,
                  });
                  continue;
                }
              }
              if (aSubtype !== undefined && PROHIBITED_ANNOT_SUBTYPES.has(aSubtype)) {
                ws.violations.push({
                  ruleId: 'R-ANNOT',
                  message: `Page annotation [${i}] subtype /${aSubtype} is prohibited in PDF/X-4`,
                  objectRef: annotLocation,
                });
                continue;
              }
              const isPrinterMark = aSubtype === 'PrinterMark';
              const isTrapNet = aSubtype === 'TrapNet';
              if (!isPrinterMark && !isTrapNet) {
                const rect = await resolveNormalizedPdfBox(ws, aEntries.get('Rect'));
                if (rect === undefined) {
                  ws.violations.push({
                    ruleId: 'R-ANNOT',
                    message: `Page annotation [${i}] has missing or invalid /Rect`,
                    objectRef: `${annotLocation}/Rect`,
                  });
                  continue;
                }
                if (clipBox === undefined) {
                  ws.violations.push({
                    ruleId: 'R-ANNOT',
                    message: `Page annotation [${i}] cannot be verified without a valid page box`,
                    objectRef: annotLocation,
                  });
                  continue;
                }
                if (!isAnnotationRectOutsideBox(rect, clipBox)) {
                  ws.violations.push({
                    ruleId: 'R-ANNOT',
                    message: `Page annotation [${i}] subtype /${aSubtype ?? 'missing'} must lie outside the page BleedBox/TrimBox/ArtBox/MediaBox`,
                    objectRef: annotLocation,
                  });
                  continue;
                }
              }
              await inspectObjectMetadata(ws, annot, annotLocation);
              const annotOcNode = aEntries.get('OC');
              if (annotOcNode !== undefined && !isExplicitNull(annotOcNode)) {
                await checkOcNodeReference(ws, annotOcNode, `${annotLocation}/OC`);
              }
              if (isPrinterMark) {
                await processAnnotationAppearance(ws, aEntries, scope, annotLocation, true);
              } else {
                if (isTrapNet) await validateTrapNetAnnotation(ws, aEntries, annotLocation);
                let flags: number | undefined;
                const flagNode = aEntries.get('F');
                if (flagNode !== undefined && !isExplicitNull(flagNode)) {
                  try {
                    flags = getRuleNumber(await resolveDeref(reader, flagNode));
                  } catch (error) {
                    ws.violations.push({
                      ruleId: 'R-ANNOT',
                      message: `Cannot resolve page annotation [${i}] /F: ${formatErrorMessage(error, String(error))}`,
                      objectRef: `${annotLocation}/F`,
                    });
                  }
                }
                if (flags !== undefined && (flags & ANNOT_FLAG_PRINT) !== 0) {
                  await processAnnotationAppearance(ws, aEntries, scope, annotLocation, false);
                }
              }
            }
          } else {
            ws.violations.push({
              ruleId: 'R-ANNOT',
              message: ws.profile === 'pdfx1a'
                ? 'Page must not contain /Annots in PDF/X-1a:2001'
                : 'Page must not contain /Annots in PDF/X-4 v1',
              objectRef: page.location,
            });
          }
        }
      }
      const presSteps = entries.get('PresSteps');
      if (presSteps !== undefined && !isExplicitNull(presSteps)) {
        ws.violations.push({
          ruleId: 'R-PRESSTEPS',
          message: 'Page must not contain /PresSteps',
          objectRef: page.location,
        });
      }
      const pageAa = entries.get('AA');
      if (pageAa !== undefined && !isExplicitNull(pageAa)) {
        ws.violations.push({
          ruleId: 'R-ACTION',
          message: 'Page must not contain /AA additional actions',
          objectRef: page.location,
        });
      }
    }

    const pageGroup = entries?.get('Group');
    let hasPageGroup = pageGroup !== undefined && !isExplicitNull(pageGroup);
    if (hasPageGroup && pageGroup !== undefined) {
      try {
        const resolvedPageGroup = await resolveDeref(ws.reader, pageGroup);
        if (isExplicitNull(resolvedPageGroup)) hasPageGroup = false;
      } catch {
        hasPageGroup = true;
      }
    }
    if (hasPageGroup && pageGroup !== undefined) {
      if (ws.profile === 'pdfx1a') {
        addViolations(ws, evaluateX1aTransparency(
          await resolveGroupEntryForX1a(ws, page.page, pageGroup),
          page.location,
          'page',
          ws.pdfx1aVersion,
        ));
      } else {
        await processGroupDict(ws, pageGroup, scope, `${page.location}/Group`, true);
      }
    }

    const contentsNode = entries?.get('Contents');
    const contentLocations: RuleNodeStream[] = [];
    if (contentsNode !== undefined && !isExplicitNull(contentsNode)) {
      try {
        const resolvedContents = await resolveDeref(ws.reader, contentsNode);
        if (isExplicitNull(resolvedContents)) {
          // Explicit PDF null on optional /Contents is treated as absent (ISO 32000-1 §7.3.7).
        } else if (resolvedContents.kind === 'stream') {
          contentLocations.push(resolvedContents);
        } else if (resolvedContents.kind === 'array') {
          for (let i = 0; i < resolvedContents.items.length; i++) {
            const item = resolvedContents.items[i];
            if (item === undefined) continue;
            const resolved = await resolveDeref(ws.reader, item);
            if (resolved.kind === 'stream') {
              contentLocations.push(resolved);
            } else {
              reportError(
                ws,
                'R-OPERATOR',
                `Page /Contents[${i}] is not a stream (got ${resolved.kind})`,
                `${page.location}/Contents[${i}]`,
              );
            }
          }
        } else {
          reportError(
            ws,
            'R-OPERATOR',
            `Page /Contents must be a stream or stream array (got ${resolvedContents.kind})`,
            `${page.location}/Contents`,
          );
        }
      } catch (error) {
        reportError(
          ws,
          'R-OPERATOR',
          `Page /Contents reference cannot be resolved: ${formatErrorMessage(error, String(error))}`,
          `${page.location}/Contents`,
        );
      }
    }
    const parts: Buffer[] = [];
    let contentDecodeFailed = false;
    let totalContentBytes = 0;
    for (const stream of contentLocations) {
      checkNodeNameLimits(ws, stream, `${page.location}/Contents`);
      await runStreamRules(ws, stream, `${page.location}/Contents`);
      try {
        const chunk = await ws.reader.decodeStream(stream);
        totalContentBytes += chunk.byteLength + LF_BUFFER.byteLength;
        if (totalContentBytes > MAX_PAGE_CONTENTS_BYTES) {
          contentDecodeFailed = true;
          reportError(
            ws,
            'R-STRUCT-LIMIT',
            `Page decoded /Contents size exceeds limit (${MAX_PAGE_CONTENTS_BYTES} bytes)`,
            `${page.location}/Contents`,
          );
          break;
        }
        parts.push(chunk, LF_BUFFER);
      } catch (error) {
        contentDecodeFailed = true;
        reportError(
          ws,
          'R-OPERATOR',
          `cannot decode page content stream: ${formatErrorMessage(error, String(error))}`,
          `${page.location}/Contents`,
        );
        break;
      }
    }
    if (!contentDecodeFailed && parts.length > 0) {
      let operations: ContentOperation[] | undefined;
      try {
        operations = readContentOperations(Buffer.concat(parts));
      } catch (error) {
        reportError(
          ws,
          'R-OPERATOR',
          `Content stream parse failure: ${formatErrorMessage(error, String(error))}`,
          `${page.location}/Contents`,
        );
      }
      if (operations !== undefined) {
        await checkContentOcBdc(ws, scope, operations, page.location);
        const invocations: InvocationRequest[] = [];
        const initialGState = createInitialContentGState();
        if (ws.mode === 'final') {
          const canonicalizeAlternate = await buildInlineCanonicalizer(ws, scope, operations, page.location);
          addViolations(
            ws,
            evaluateContentOperations(
              operations,
              contentContext(ws, scope, page.location, initialGState, 0, invocations, canonicalizeAlternate),
              ws.profile,
              ws.pdfx1aVersion,
            ),
          );
        } else {
          evaluateArtworkOperations(ws, operations, scope, page.location, initialGState, 0, invocations);
        }
        await dispatchInvocations(ws, scope, invocations);
      }
    }
    await processUnreferencedResources(ws, scope);
    if (ws.currentPageUsesTransparency && !hasPageGroup) {
      ws.violations.push({
        ruleId: 'R-GROUP',
        message: 'Page uses transparency without a page-level /Group /CS blending colour space',
        objectRef: `${page.location}/Group`,
      });
      ws.violations.push({
        ruleId: 'R-TRANSPARENCY-GROUP',
        message: 'Page uses transparency without a page-level /Group /CS blending colour space',
        objectRef: `${page.location}/Group`,
      });
    }
    if (ws.currentPageColorUsage !== undefined) {
      ws.documentPageColorUsages.push(ws.currentPageColorUsage);
    }
    delete ws.currentPageColorUsage;
  }

  if (ws.mode === 'final' && ws.profile === 'pdfx4') {
    if (ws.documentPageColorUsages.length >= 2) {
      const allSingleSeparation = ws.documentPageColorUsages.every(
        (usage) => usage.separationPlates.size === 1 && !usage.otherColorants,
      );
      if (allSingleSeparation) {
        const plateNames = new Set<string>();
        for (const usage of ws.documentPageColorUsages) {
          for (const plate of usage.separationPlates) plateNames.add(plate);
        }
        if (plateNames.size >= 2) {
          ws.violations.push({
            ruleId: 'R-PRESEPARATED',
            message: `Pre-separated PDF detected: pages paint only single Separation colorants (${[...plateNames].map((p) => `/${p}`).join(', ')}) (ISO 15930-7 §6.1.2)`,
            objectRef: 'Catalog',
          });
        }
      }
    }
    for (const { font, codes } of ws.fontUsedCodes.values()) {
      if (font.subtype === 'Type3') continue;
      if (
        font.pdfWidths === undefined
        || font.embeddedGlyphWidths === undefined
        || font.widthGlyphIdForCode === undefined
      ) {
        continue;
      }
      addViolations(
        ws,
        evaluateFontGlyphWidths({
          fontLabel: font.baseFontName ?? font.key,
          location: font.objectId ?? font.key,
          declared: font.pdfWidths,
          embeddedWidths: font.embeddedGlyphWidths,
          usedCodes: [...codes],
          resolveGlyphId: font.widthGlyphIdForCode,
        }),
      );
    }
  }

  return {
    violations: ws.violations,
    rgbFindings: ws.rgbFindings,
    undetermined: ws.undetermined,
    artworkDeviceColorSpaces: ws.artworkDeviceColorSpaces,
    jpxImages: ws.jpxImages,
    spotRegistry: ws.spotRegistry,
    hasTrapNetAnnotation: ws.hasTrapNetAnnotation,
    inspectedMetadataRefs: ws.inspectedMetadataRefs,
  };
};
