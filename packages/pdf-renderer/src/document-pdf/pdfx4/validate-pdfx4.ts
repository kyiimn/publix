/**
 * Final PDF/X-4 validator (streaming, classic xref input).
 *
 * Reads objects/streams on demand from a file handle, applies pure rules via
 * the shared resource walker, and performs document-level checks (header,
 * xref/ID, OutputIntent/ICC, XMP metadata, Info crosswalk and boxes).
 *
 * @module pdfx4/validate-pdfx4
 */

import { open } from 'node:fs/promises';
import { SaxesParser, type SaxesAttributeNS, type SaxesTagNS } from 'saxes';
import { createLogger } from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { getIccProfileId, inspectIccProfile } from '@publix/imaging';
import {
  isPdfEncryptError,
  readClassicXrefStreaming,
  readExact,
  type ClassicXrefInfo,
} from '../classic-xref-reader.js';
import {
  BYTE_BOM_UTF16BE_HI,
  BYTE_BOM_UTF16BE_LO,
  BYTE_CR,
  BYTE_LF,
} from '../xref-tokenizer.js';
import {
  UTF8_FATAL_DECODER,
} from '../pdf-object-tree.js';
import {
  buildUtcIsoFromParts,
  createStreamingPdfReader,
  parsePdfDateToIso,
  parseTimezoneOffsetMinutes,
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
  GTS_PDFX_VERSION,
  ICC_REGISTRY_URL,
  UUID_RE,
  type Pdfx4ConformanceMode,
  type SpotColorPolicy,
} from './types.js';
import { collectOutputIntentProfileRef, walkPdfDocument, type PdfNodeReader } from '../pdf-resource-walker.js';
import {
  evaluateMetadataStreamDict,
  evaluatePdfx4pProfileRef,
  evaluateStreamRules,
  evaluateViewerPreferences,
  getRuleEntries,
  getRuleEntry,
  getRuleName,
  getRuleNumber,
  VIEWER_PREF_BOX_KEYS,
  type RuleNode,
  type RuleViolation,
} from './rules.js';

const logger = createLogger('ValidatePdfx4');

/** PDF/X-4 validation violation. */
export type Pdfx4Violation = RuleViolation;

/** Result of validating a final PDF/X-4 file. */
export type Pdfx4ValidationReport = {
  passed: boolean;
  violations: Pdfx4Violation[];
};

/**
 * Formats validation violations into a single error message.
 *
 * @param violations - Violations from {@link validatePdfx4}.
 * @returns Human-readable summary including rule IDs and locations.
 * @throws This function does not throw.
 */
export const formatPdfx4Violations = (violations: readonly Pdfx4Violation[]): string =>
  `Pdfx4 validation failed: ${violations
    .map((v) => `${v.ruleId}: ${v.message}${v.objectRef !== undefined ? ` (${v.objectRef})` : ''}`)
    .join('; ')}`;

/** Options accepted by {@link validatePdfx4}. */
export type ValidatePdfx4Options = {
  /** Run `qpdf --check` auxiliary structural check (default: `false`; hosts inject env config per AD-11). */
  qpdfCheck?: boolean;
  /** Spot-colour policy used for validation (default: convert-to-process). */
  spotColorPolicy?: SpotColorPolicy;
  /** Permit ISO 15930-7 §6.17 compliant non-action annotations (default: strict zero annotations). */
  allowNonPrintingAnnots?: boolean;
  /** Explicit opt-in for JPXDecode image streams (§6.27). Default false. */
  allowJpxDecode?: boolean;
  /** Injectable executor for qpdf tests. */
  qpdfExecFile?: (command: string, args: string[]) => Promise<unknown>;
};

const HEADER_16 = '%PDF-1.6';
const HEADER_VERSION_BYTES = HEADER_16.length;
const HEADER_CHECK_BYTES = HEADER_VERSION_BYTES + 1;
/** XML whitespace pattern per XMP packet rules (`SP`, `HT`, `CR`, `LF`). */
const XML_WHITESPACE_ONLY_RE = /^[ \t\r\n]*$/;

/**
 * Parses an ISO 8601 date-time with `Z` or `±HH:MM` offset into UTC ISO string
 * (`YYYY-MM-DDThh:mm:ssZ`), enforcing strict calendar and timezone bounds.
 *
 * Accepts the pipeline §3.8 contract format (`YYYY-MM-DDThh:mm:ss(Z|±HH:MM)`)
 * and optional ISO 8601 fractional seconds (`(?:\.\d+)?`).
 *
 * @param value - Candidate XMP timestamp string.
 * @returns Normalized UTC ISO string, or `undefined` when invalid.
 * @throws This function does not throw.
 */
const parseXmpDateToIsoUtc = (value: string): string | undefined => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (match === null) return undefined;
  const offsetMinutes = parseTimezoneOffsetMinutes(match[7]);
  if (offsetMinutes === undefined) return undefined;
  return buildUtcIsoFromParts(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    offsetMinutes,
  );
};

/**
 * Checks whether a string is a valid ISO 8601 timestamp (`Z` or `±HH:MM`).
 *
 * @param value - Candidate timestamp string.
 * @returns True when valid.
 * @throws This function does not throw.
 */
const isValidIsoUtcDate = (value: string): boolean =>
  parseXmpDateToIsoUtc(value) !== undefined;

type XmpProperties = {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  producer?: string;
  creatorTool?: string;
  createDate?: string;
  modifyDate?: string;
  metadataDate?: string;
  trapped?: string;
  documentId?: string;
  instanceId?: string;
  versionId?: string;
  renditionClass?: string;
  gtsPdfxVersion?: string;
};

const NS = {
  x: 'adobe:ns:meta/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  pdf: 'http://ns.adobe.com/pdf/1.3/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  xmpMM: 'http://ns.adobe.com/xap/1.0/mm/',
  pdfxid: 'http://www.npes.org/pdfx/ns/id/',
  pdfxForbidden: 'http://ns.adobe.com/pdfx/1.3/',
  xml: 'http://www.w3.org/XML/1998/namespace',
  pdfaExtension: 'http://www.aiim.org/pdfa/ns/extension/',
  pdfaSchema: 'http://www.aiim.org/pdfa/ns/schema#',
  pdfaProperty: 'http://www.aiim.org/pdfa/ns/property#',
} as const;

const VALID_PDFA_PROPERTY_CATEGORIES: ReadonlySet<string> = new Set(['internal', 'external']);
const NCNAME_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/;
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/;
const MAX_XMP_EXTENSION_BAG_ITEMS = 4096;
const MAX_XMP_EXTENSION_PROPERTIES = 4096;

const REQUIRED_PREFIX_BY_URI: ReadonlyMap<string, string> = new Map([
  [NS.x, 'x'],
  [NS.rdf, 'rdf'],
  [NS.dc, 'dc'],
  [NS.pdf, 'pdf'],
  [NS.xmp, 'xmp'],
  [NS.xmpMM, 'xmpMM'],
  [NS.pdfxid, 'pdfxid'],
]);

const REQUIRED_URI_BY_PREFIX: ReadonlyMap<string, string> = new Map(
  [...REQUIRED_PREFIX_BY_URI.entries()].map(([uri, prefix]) => [prefix, uri]),
);

const ALLOWED_XMP_URIS: ReadonlySet<string> = new Set([
  NS.x,
  NS.rdf,
  NS.dc,
  NS.pdf,
  NS.xmp,
  NS.xmpMM,
  NS.pdfxid,
  NS.xml,
  // Standard XMP schemas permitted alongside PDF/X-4 metadata (ISO 15930-7:2010).
  // Legacy Adobe `pdfx:` (http://ns.adobe.com/pdfx/1.3/) remains explicitly forbidden.
  'http://ns.adobe.com/photoshop/1.0/',
  'http://ns.adobe.com/xap/1.0/rights/',
  'http://ns.adobe.com/xap/1.0/sType/ResourceEvent#',
  'http://ns.adobe.com/xap/1.0/sType/ResourceRef#',
  'http://ns.adobe.com/xap/1.0/sType/Dimensions#',
  'http://ns.adobe.com/xap/1.0/sType/Font#',
  'http://ns.adobe.com/xap/1.0/bj/',
  'http://ns.adobe.com/xap/1.0/t/pg/',
  'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/',
  'http://www.aiim.org/pdfa/ns/extension/',
  'http://www.aiim.org/pdfa/ns/schema#',
  'http://www.aiim.org/pdfa/ns/property#',
  'http://www.aiim.org/pdfa/ns/type#',
  'http://www.aiim.org/pdfa/ns/field#',
  'http://ns.adobe.com/camera-raw-settings/1.0/',
  'http://ns.adobe.com/exif/1.0/',
  'http://ns.adobe.com/tiff/1.0/',
]);

type XmpNode = {
  name: string;
  prefix: string;
  local: string;
  uri: string;
  attrs: SaxesAttributeNS[];
  children: XmpNode[];
  text: string;
};

/**
 * Assigns a parsed scalar XMP property onto {@link XmpProperties}.
 *
 * @param props - Target property accumulator.
 * @param uri - Namespace URI of the attribute/element.
 * @param local - Local property name.
 * @param value - Property text value.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const assignXmpProperty = (
  props: XmpProperties,
  uri: string,
  local: string,
  value: string,
): void => {
  if (uri === NS.pdf && local === 'Producer') props.producer = value;
  else if (uri === NS.pdf && local === 'Keywords') props.keywords = value;
  else if (uri === NS.xmp && local === 'CreatorTool') props.creatorTool = value;
  else if (uri === NS.xmp && local === 'CreateDate') props.createDate = value;
  else if (uri === NS.xmp && local === 'ModifyDate') props.modifyDate = value;
  else if (uri === NS.xmp && local === 'MetadataDate') props.metadataDate = value;
  else if (uri === NS.pdf && local === 'Trapped') props.trapped = value;
  else if (uri === NS.xmpMM && local === 'DocumentID') props.documentId = value;
  else if (uri === NS.xmpMM && local === 'InstanceID') props.instanceId = value;
  else if (uri === NS.xmpMM && local === 'VersionID') props.versionId = value;
  else if (uri === NS.xmpMM && local === 'RenditionClass') props.renditionClass = value;
  else if (uri === NS.pdfxid && local === 'GTS_PDFXVersion') props.gtsPdfxVersion = value;
};

/**
 * Checks whether an XMP node contains non-whitespace direct text.
 *
 * @param node - Parsed XMP container node.
 * @returns True when direct text contains non-whitespace characters.
 * @throws This function does not throw.
 */
const hasStrayText = (node: XmpNode): boolean =>
  node.text.trim().length > 0;

/**
 * Extracts a single `rdf:Alt` / `rdf:li[@xml:lang="x-default"]` value, checking
 * for illegal sibling children, stray text, and duplicate `x-default` entries.
 *
 * @param propertyNode - XMP element expected to contain an `rdf:Alt` child.
 * @param propertyName - Display name for violation messages.
 * @param addViolation - Violation reporter.
 * @returns Extracted `x-default` text value, or `undefined` when invalid.
 * @throws This function does not throw.
 */
const extractAltXDefault = (
  propertyNode: XmpNode,
  propertyName: string,
  addViolation: (message: string) => void,
): string | undefined => {
  if (hasStrayText(propertyNode)) {
    addViolation(`${propertyName} must not contain direct text outside rdf:Alt`);
  }
  const alts = propertyNode.children.filter((c) => c.uri === NS.rdf && c.local === 'Alt');
  if (alts.length !== 1 || propertyNode.children.length !== 1) {
    addViolation(`${propertyName} must contain a single rdf:Alt element`);
    return undefined;
  }
  const alt = alts[0];
  if (alt === undefined) return undefined;
  if (hasStrayText(alt)) {
    addViolation(`${propertyName} rdf:Alt must not contain direct text outside rdf:li`);
  }
  const nonLi = alt.children.filter((c) => c.uri !== NS.rdf || c.local !== 'li');
  if (nonLi.length > 0) {
    addViolation(`${propertyName} rdf:Alt must contain only rdf:li elements`);
    return undefined;
  }
  const xDefaults = alt.children.filter((li) =>
    li.attrs.some((a) => a.uri === NS.xml && a.local === 'lang' && a.value === 'x-default'),
  );
  if (xDefaults.length !== 1) {
    addViolation(`${propertyName} must contain exactly one rdf:Alt/rdf:li xml:lang="x-default"`);
    return undefined;
  }
  const xDefault = xDefaults[0];
  if (xDefault === undefined) return undefined;
  if (xDefault.children.length > 0) {
    addViolation(`${propertyName} rdf:li must not contain nested elements`);
    return undefined;
  }
  return xDefault.text;
};

/**
 * Reads one `pdfaSchema`/`pdfaProperty` field from an `rdf:li` declaration as
 * either a direct child element (preferred) or a namespaced attribute.
 *
 * @param node - Declaration `rdf:li` node.
 * @param ns - Expected namespace URI.
 * @param local - Expected local name.
 * @returns Trimmed field text, or `undefined` when absent or empty.
 * @throws This function does not throw.
 */
const readXmpExtensionField = (node: XmpNode, ns: string, local: string): string | undefined => {
  const child = node.children.find((candidate) => candidate.uri === ns && candidate.local === local);
  if (child !== undefined) {
    const value = child.text.trim();
    return value.length > 0 ? value : undefined;
  }
  const attr = node.attrs.find((candidate) => candidate.uri === ns && candidate.local === local);
  if (attr === undefined) return undefined;
  const value = attr.value.trim();
  return value.length > 0 ? value : undefined;
};

/**
 * Structurally validates `pdfaExtension:schemas` declarations and returns the
 * declared custom namespace → property-name map.
 *
 * @param descriptions - Validated `rdf:Description` nodes.
 * @param addViolation - Violation reporter.
 * @returns Map of structurally declared extension namespace URIs to property names.
 * @throws This function does not throw.
 */
const validateXmpExtensionSchemas = (
  descriptions: readonly XmpNode[],
  addViolation: (message: string) => void,
): Map<string, Set<string>> => {
  const declared = new Map<string, Set<string>>();
  for (const description of descriptions) {
    const schemaContainers = description.children.filter(
      (child) => child.uri === NS.pdfaExtension && child.local === 'schemas',
    );
    for (const schemasNode of schemaContainers) {
      if (hasStrayText(schemasNode)) {
        addViolation('pdfaExtension:schemas must not contain direct text outside rdf:Bag');
      }
      const bags = schemasNode.children.filter((child) => child.uri === NS.rdf && child.local === 'Bag');
      if (bags.length !== 1 || schemasNode.children.length !== 1) {
        addViolation('pdfaExtension:schemas must contain exactly one rdf:Bag element');
        if (bags.length === 0) continue;
      }
      const bag = bags[0];
      if (bag === undefined) continue;
      if (hasStrayText(bag)) {
        addViolation('pdfaExtension:schemas rdf:Bag must not contain direct text outside rdf:li');
      }
      const nonLi = bag.children.filter((child) => child.uri !== NS.rdf || child.local !== 'li');
      if (nonLi.length > 0) {
        addViolation('pdfaExtension:schemas rdf:Bag must contain only rdf:li elements');
      }
      const schemaItems = bag.children.filter((child) => child.uri === NS.rdf && child.local === 'li');
      if (schemaItems.length > MAX_XMP_EXTENSION_BAG_ITEMS) {
        addViolation(`pdfaExtension:schemas rdf:Bag exceeds ${MAX_XMP_EXTENSION_BAG_ITEMS} entries`);
      }
      for (const schemaItem of schemaItems.slice(0, MAX_XMP_EXTENSION_BAG_ITEMS)) {
        const schemaName = readXmpExtensionField(schemaItem, NS.pdfaSchema, 'schema');
        const namespaceUri = readXmpExtensionField(schemaItem, NS.pdfaSchema, 'namespaceURI');
        const prefix = readXmpExtensionField(schemaItem, NS.pdfaSchema, 'prefix');
        let schemaValid = true;
        if (schemaName === undefined) {
          addViolation('pdfaExtension schema rdf:li is missing required pdfaSchema:schema');
          schemaValid = false;
        }
        if (namespaceUri === undefined) {
          addViolation('pdfaExtension schema rdf:li is missing required pdfaSchema:namespaceURI');
          schemaValid = false;
        } else if (!URI_SCHEME_RE.test(namespaceUri)) {
          addViolation(`pdfaExtension schema has invalid pdfaSchema:namespaceURI "${namespaceUri}"`);
          schemaValid = false;
        }
        if (prefix === undefined) {
          addViolation('pdfaExtension schema rdf:li is missing required pdfaSchema:prefix');
          schemaValid = false;
        } else if (!NCNAME_RE.test(prefix)) {
          addViolation(`pdfaExtension schema has invalid pdfaSchema:prefix "${prefix}"`);
          schemaValid = false;
        }
        let propertyNames: Set<string> | undefined;
        if (schemaValid && namespaceUri !== undefined) {
          const existing = declared.get(namespaceUri);
          if (existing !== undefined) {
            propertyNames = existing;
          } else {
            propertyNames = new Set<string>();
            declared.set(namespaceUri, propertyNames);
          }
        }
        const propertyNodes = schemaItem.children.filter(
          (child) => child.uri === NS.pdfaSchema && child.local === 'property',
        );
        let propertyCount = 0;
        for (const propertyNode of propertyNodes) {
          const seqs = propertyNode.children.filter((child) => child.uri === NS.rdf && child.local === 'Seq');
          if (seqs.length !== 1 || propertyNode.children.length !== 1) {
            addViolation('pdfaSchema:property must contain exactly one rdf:Seq element');
            if (seqs.length === 0) continue;
          }
          const seq = seqs[0];
          if (seq === undefined) continue;
          if (hasStrayText(seq)) {
            addViolation('pdfaSchema:property rdf:Seq must not contain direct text outside rdf:li');
          }
          const sequenceNonLi = seq.children.filter((child) => child.uri !== NS.rdf || child.local !== 'li');
          if (sequenceNonLi.length > 0) {
            addViolation('pdfaSchema:property rdf:Seq must contain only rdf:li elements');
          }
          for (const propertyItem of seq.children.filter((child) => child.uri === NS.rdf && child.local === 'li')) {
            propertyCount += 1;
            if (propertyCount > MAX_XMP_EXTENSION_PROPERTIES) {
              addViolation(`pdfaSchema:property rdf:Seq exceeds ${MAX_XMP_EXTENSION_PROPERTIES} entries`);
              break;
            }
            const propertyName = readXmpExtensionField(propertyItem, NS.pdfaProperty, 'name');
            const valueType = readXmpExtensionField(propertyItem, NS.pdfaProperty, 'valueType');
            const category = readXmpExtensionField(propertyItem, NS.pdfaProperty, 'category');
            const propertyDescription = readXmpExtensionField(propertyItem, NS.pdfaProperty, 'description');
            const labelSuffix = propertyName !== undefined ? ` for "${propertyName}"` : '';
            if (propertyName === undefined) {
              addViolation('pdfaSchema:property entry is missing required pdfaProperty:name');
            }
            if (valueType === undefined) {
              addViolation(`pdfaSchema:property entry${labelSuffix} is missing required pdfaProperty:valueType`);
            }
            if (category === undefined || !VALID_PDFA_PROPERTY_CATEGORIES.has(category)) {
              addViolation(`pdfaSchema:property entry${labelSuffix} must specify pdfaProperty:category internal or external`);
            }
            if (propertyDescription === undefined) {
              addViolation(`pdfaSchema:property entry${labelSuffix} is missing required pdfaProperty:description`);
            }
            if (propertyName !== undefined && propertyNames !== undefined) {
              propertyNames.add(propertyName);
            }
          }
        }
      }
    }
  }
  return declared;
};

/**
 * Recursively verifies that every custom extension namespace element/attribute
 * uses a property name declared in a valid `pdfaExtension:schemas` schema.
 *
 * @param node - Current XMP tree node.
 * @param declared - Declared extension namespace → property names map.
 * @param addViolation - Violation reporter.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const checkXmpExtensionPropertyUsage = (
  node: XmpNode,
  declared: ReadonlyMap<string, ReadonlySet<string>>,
  addViolation: (message: string) => void,
): void => {
  if (!ALLOWED_XMP_URIS.has(node.uri)) {
    const declaredProperties = declared.get(node.uri);
    if (declaredProperties !== undefined && !declaredProperties.has(node.local)) {
      addViolation(`XMP property ${node.name} is not declared in pdfaExtension schema for ${node.uri}`);
    }
  }
  for (const attr of node.attrs) {
    if (ALLOWED_XMP_URIS.has(attr.uri)) continue;
    const declaredProperties = declared.get(attr.uri);
    if (declaredProperties !== undefined && !declaredProperties.has(attr.local)) {
      addViolation(`XMP attribute ${attr.name} is not declared in pdfaExtension schema for ${attr.uri}`);
    }
  }
  for (const child of node.children) {
    checkXmpExtensionPropertyUsage(child, declared, addViolation);
  }
};

/**
 * Parses and validates an XMP metadata packet against PDF/X-4 requirements.
 *
 * @param bytes - Raw uncompressed XMP packet bytes.
 * @param violations - Output list receiving any `V-XMP` violations.
 * @returns Extracted XMP property values used for Info dictionary crosswalk checks.
 * @throws This function does not throw.
 */
const validateXmpMetadata = (
  bytes: Buffer,
  violations: Pdfx4Violation[],
): XmpProperties => {
  const props: XmpProperties = {};
  const addViolation = (message: string): void => {
    violations.push({ ruleId: 'V-XMP', message, objectRef: 'Catalog/Metadata' });
  };
  const pendingNamespaceChecks: Array<{ kind: 'element' | 'attribute'; name: string; uri: string }> = [];
  const flushPendingNamespaces = (declared: ReadonlyMap<string, ReadonlySet<string>>): void => {
    for (const check of pendingNamespaceChecks) {
      if (ALLOWED_XMP_URIS.has(check.uri) || declared.has(check.uri)) continue;
      addViolation(
        check.kind === 'element'
          ? `XMP element ${check.name} uses unsupported namespace ${check.uri}`
          : `XMP attribute ${check.name} uses unsupported namespace ${check.uri}`,
      );
    }
  };
  let text: string;
  try {
    text = UTF8_FATAL_DECODER.decode(bytes);
  } catch {
    addViolation('XMP metadata is not valid UTF-8');
    return props;
  }
  if (text.startsWith('\uFEFF')) {
    addViolation('XMP metadata must not start with a UTF-8 BOM');
  }

  const parser = new SaxesParser({ xmlns: true });
  const parseErrorState: { error: Error | null } = { error: null };
  const rootStack: XmpNode[] = [];
  let root: XmpNode | null = null;
  let sawCommentOutsideRoot = false;
  const xpacketPis: Array<{ target: string; body: string }> = [];

  parser.on('error', (err) => {
    if (parseErrorState.error === null) parseErrorState.error = err;
  });
  parser.on('doctype', () => {
    addViolation('XMP metadata must not contain DTD or entity declarations');
  });
  parser.on('comment', () => {
    if (rootStack.length === 0) {
      sawCommentOutsideRoot = true;
    }
  });
  parser.on('processinginstruction', (pi) => {
    if (pi.target === 'xpacket') {
      xpacketPis.push({ target: pi.target, body: pi.body });
    } else {
      addViolation(`XMP metadata must not contain processing instruction <?${pi.target}?>`);
    }
  });
  parser.on('opentag', (tag: SaxesTagNS) => {
    if (tag.uri === undefined || tag.uri === '') {
      addViolation(`XMP element ${tag.name} must be namespace-qualified`);
    } else if (!ALLOWED_XMP_URIS.has(tag.uri)) {
      pendingNamespaceChecks.push({ kind: 'element', name: tag.name, uri: tag.uri });
    }
    if (tag.uri !== undefined && REQUIRED_PREFIX_BY_URI.has(tag.uri)) {
      const expectedPrefix = REQUIRED_PREFIX_BY_URI.get(tag.uri);
      if (tag.prefix !== expectedPrefix) {
        addViolation(`XMP namespace ${tag.uri} must use prefix ${expectedPrefix ?? ''}`);
      }
    }
    if (tag.uri === NS.pdfxid && tag.local !== 'GTS_PDFXVersion') {
      addViolation(`Unexpected pdfxid property ${tag.name}`);
    }
    const attrs: SaxesAttributeNS[] = [];
    for (const attr of Object.values(tag.attributes)) {
      // Inspect declared xmlns attributes directly so violations fire once per declaration,
      // not repeatedly on every descendant element via `tag.ns`.
      if (attr.prefix === 'xmlns' || attr.name === 'xmlns') {
        const declaredPrefix = attr.prefix === 'xmlns' ? attr.local : '';
        const boundUri = attr.value;
        if (declaredPrefix !== '') {
          const expectedUri = REQUIRED_URI_BY_PREFIX.get(declaredPrefix);
          if (expectedUri !== undefined && boundUri !== expectedUri) {
            addViolation(`XMP namespace prefix ${declaredPrefix} is bound to wrong URI ${boundUri}`);
          }
        }
        if (boundUri === NS.pdfxForbidden) {
          addViolation('XMP pdfx namespace is prohibited in PDF/X-4');
        }
        continue;
      }
      if (attr.uri === '') {
        addViolation(`XMP element ${tag.name} must not contain unqualified attribute ${attr.name}`);
        continue;
      }
      if (!ALLOWED_XMP_URIS.has(attr.uri)) {
        pendingNamespaceChecks.push({ kind: 'attribute', name: attr.name, uri: attr.uri });
      }
      if (REQUIRED_PREFIX_BY_URI.has(attr.uri)) {
        const expectedPrefix = REQUIRED_PREFIX_BY_URI.get(attr.uri);
        if (attr.prefix !== expectedPrefix) {
          addViolation(`XMP namespace ${attr.uri} must use prefix ${expectedPrefix ?? ''}`);
        }
      }
      if (attr.uri === NS.pdfxid && attr.local !== 'GTS_PDFXVersion') {
        addViolation(`Unexpected pdfxid property/attribute ${attr.name}`);
      }
      attrs.push(attr);
    }
    const node: XmpNode = {
      name: tag.name,
      prefix: tag.prefix ?? '',
      local: tag.local ?? '',
      uri: tag.uri ?? '',
      attrs,
      children: [],
      text: '',
    };
    const parent = rootStack[rootStack.length - 1];
    if (parent !== undefined) parent.children.push(node);
    else if (root === null) {
      root = node;
    }
    rootStack.push(node);
  });
  parser.on('text', (data) => {
    const current = rootStack[rootStack.length - 1];
    if (current !== undefined) {
      current.text += data;
    } else if (!XML_WHITESPACE_ONLY_RE.test(data)) {
      addViolation('XMP packet must contain only whitespace outside x:xmpmeta');
    }
  });
  parser.on('cdata', () => {
    addViolation('XMP metadata must not contain CDATA sections');
  });
  parser.on('closetag', () => {
    rootStack.pop();
  });
  try {
    parser.write(text).close();
  } catch (error) {
    parseErrorState.error = error instanceof Error ? error : new Error(formatErrorMessage(error));
  }

  if (parseErrorState.error !== null) {
    addViolation(`XMP XML parse error: ${parseErrorState.error.message}`);
    flushPendingNamespaces(new Map<string, Set<string>>());
    return props;
  }

  if (xpacketPis.length !== 2) {
    addViolation(`XMP packet must have exactly 2 xpacket processing instructions (got ${xpacketPis.length})`);
  } else {
    const beginPi = xpacketPis[0];
    const endPi = xpacketPis[1];
    const beginLiteral = `<?xpacket ${beginPi?.body ?? ''}?>`;
    const endLiteral = `<?xpacket ${endPi?.body ?? ''}?>`;
    const beginBody = beginPi?.body ?? '';
    const beginAttrMatches = new Map<string, string>();
    const attrRe = /([a-zA-Z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRe.exec(beginBody)) !== null) {
      const attrName = attrMatch[1];
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? '';
      if (attrName !== undefined) beginAttrMatches.set(attrName, attrVal);
    }
    if (
      beginAttrMatches.get('begin') !== '\uFEFF'
      || beginAttrMatches.get('id') !== 'W5M0MpCehiHzreSzNTczkc9d'
    ) {
      addViolation('XMP begin processing instruction is invalid');
    }
    if (!/^end=(?:"[wr]"|'[wr]')$/.test((endPi?.body ?? '').trim())) {
      addViolation('XMP end processing instruction is invalid');
    }
    for (const pi of xpacketPis) {
      if (/\bbytes=|\bencoding=/.test(pi.body)) {
        addViolation('XMP packet must not specify bytes or encoding');
      }
    }
    const trimmedEnd = text.replace(/[ \t\r\n]+$/, '');
    if (!text.startsWith(beginLiteral) || !trimmedEnd.endsWith(endLiteral)) {
      addViolation('XMP packet processing instructions must be first and last');
    } else if (sawCommentOutsideRoot) {
      addViolation('XMP packet must contain only whitespace outside x:xmpmeta');
    }
  }

  if (root === null) {
    addViolation('XMP XML has no root element');
    flushPendingNamespaces(new Map<string, Set<string>>());
    return props;
  }
  const rootNode: XmpNode = root;
  if (rootNode.uri !== NS.x || rootNode.local !== 'xmpmeta') {
    addViolation('XMP root element must be x:xmpmeta');
    flushPendingNamespaces(new Map<string, Set<string>>());
    return props;
  }
  if (hasStrayText(rootNode)) {
    addViolation('XMP x:xmpmeta must not contain direct non-whitespace text');
  }
  const rdfRoot = rootNode.children[0];
  if (rootNode.children.length !== 1 || rdfRoot === undefined || rdfRoot.uri !== NS.rdf || rdfRoot.local !== 'RDF') {
    addViolation('XMP x:xmpmeta must contain exactly one rdf:RDF child element');
    flushPendingNamespaces(new Map<string, Set<string>>());
    return props;
  }
  if (hasStrayText(rdfRoot)) {
    addViolation('XMP rdf:RDF must not contain direct non-whitespace text');
  }
  const nonDescriptionChildren = rdfRoot.children.filter(
    (child) => child.uri !== NS.rdf || child.local !== 'Description',
  );
  if (nonDescriptionChildren.length > 0) {
    addViolation('XMP rdf:RDF must contain only rdf:Description elements');
  }
  const descriptions = rdfRoot.children.filter(
    (child) => child.uri === NS.rdf && child.local === 'Description',
  );
  if (descriptions.length === 0) {
    addViolation('XMP rdf:Description element is missing');
    flushPendingNamespaces(new Map<string, Set<string>>());
    return props;
  }

  const declaredExtensionProperties = validateXmpExtensionSchemas(descriptions, addViolation);
  flushPendingNamespaces(declaredExtensionProperties);
  checkXmpExtensionPropertyUsage(rootNode, declaredExtensionProperties, addViolation);

  const seen = new Set<string>();
  const record = (uri: string, local: string, display: string): boolean => {
    const key = `${uri}#${local}`;
    if (seen.has(key)) {
      addViolation(`Duplicate XMP property ${display}`);
      return false;
    }
    seen.add(key);
    return true;
  };

  for (const description of descriptions) {
    if (hasStrayText(description)) {
      addViolation('XMP rdf:Description must not contain direct non-whitespace text');
    }
    const aboutAttr = description.attrs.find((attr) => attr.uri === NS.rdf && attr.local === 'about');
    if (aboutAttr === undefined || aboutAttr.value !== '') {
      addViolation('XMP rdf:Description must have rdf:about=""');
    }
    for (const attr of description.attrs) {
      if (attr.uri === NS.rdf && attr.local === 'about') continue;
      if (attr.uri === NS.dc && (attr.local === 'title' || attr.local === 'description' || attr.local === 'creator')) {
        addViolation(`XMP dc:${attr.local} must be encoded as a child element, not an attribute`);
        continue;
      }
      if (!record(attr.uri, attr.local, attr.name)) continue;
      assignXmpProperty(props, attr.uri, attr.local, attr.value);
    }
    for (const child of description.children) {
      if (!record(child.uri, child.local, child.name)) continue;
      if (child.uri === NS.dc && child.local === 'title') {
        const extracted = extractAltXDefault(child, 'dc:title', addViolation);
        if (extracted !== undefined) props.title = extracted;
        continue;
      }
      if (child.uri === NS.dc && child.local === 'description') {
        const extracted = extractAltXDefault(child, 'dc:description', addViolation);
        if (extracted !== undefined) props.subject = extracted;
        continue;
      }
      if (child.uri === NS.dc && child.local === 'creator') {
        if (hasStrayText(child)) {
          addViolation('dc:creator must not contain direct text outside rdf:Seq');
        }
        const seq = child.children[0];
        if (child.children.length !== 1 || seq === undefined || seq.uri !== NS.rdf || seq.local !== 'Seq') {
          addViolation('dc:creator must contain a single rdf:Seq element');
          continue;
        }
        if (hasStrayText(seq)) {
          addViolation('dc:creator rdf:Seq must not contain direct text outside rdf:li');
        }
        const nonLi = seq.children.filter((c) => c.uri !== NS.rdf || c.local !== 'li');
        if (nonLi.length > 0 || seq.children.length === 0) {
          addViolation('dc:creator rdf:Seq must contain at least one rdf:li element');
          continue;
        }
        const authors: string[] = [];
        let hasNested = false;
        for (const li of seq.children) {
          if (li.children.length > 0) {
            addViolation('dc:creator rdf:li must not contain nested elements');
            hasNested = true;
            break;
          }
          authors.push(li.text);
        }
        if (!hasNested) {
          props.author = authors.join(', ');
        }
        continue;
      }
      const isScalar = (child.uri === NS.pdf && (child.local === 'Producer' || child.local === 'Trapped' || child.local === 'Keywords'))
        || (child.uri === NS.xmp && (
          child.local === 'CreatorTool'
          || child.local === 'CreateDate'
          || child.local === 'ModifyDate'
          || child.local === 'MetadataDate'
        ))
        || (child.uri === NS.xmpMM && (
          child.local === 'DocumentID'
          || child.local === 'InstanceID'
          || child.local === 'VersionID'
          || child.local === 'RenditionClass'
        ))
        || (child.uri === NS.pdfxid && child.local === 'GTS_PDFXVersion');
      if (isScalar && child.children.length > 0) {
        addViolation(`XMP scalar property ${child.name} must not contain nested elements`);
        continue;
      }
      assignXmpProperty(props, child.uri, child.local, child.text);
    }
  }

  if (props.title === undefined || props.title.trim().length === 0) addViolation('dc:title x-default value is missing or empty');
  if (props.producer === undefined || props.producer.trim().length === 0) addViolation('pdf:Producer is missing or empty');
  if (props.creatorTool === undefined || props.creatorTool.trim().length === 0) addViolation('xmp:CreatorTool is missing or empty');
  for (const [key, label] of [
    ['createDate', 'xmp:CreateDate'],
    ['modifyDate', 'xmp:ModifyDate'],
    ['metadataDate', 'xmp:MetadataDate'],
  ] as const) {
    const value = props[key];
    if (value === undefined || !isValidIsoUtcDate(value)) {
      addViolation(`${label} is missing or invalid`);
    }
  }
  const xmpModifyIso = props.modifyDate !== undefined ? parseXmpDateToIsoUtc(props.modifyDate) : undefined;
  const xmpMetaIso = props.metadataDate !== undefined ? parseXmpDateToIsoUtc(props.metadataDate) : undefined;
  if (
    xmpModifyIso !== undefined
    && xmpMetaIso !== undefined
    && new Date(xmpMetaIso).getTime() < new Date(xmpModifyIso).getTime()
  ) {
    addViolation('XMP xmp:MetadataDate must not precede xmp:ModifyDate');
  }
  // XMP checks the ISO 15930-7 §6.9 enum (True | False); V-INFO enforces the pipeline contract (/False).
  if (props.trapped !== 'True' && props.trapped !== 'False') {
    addViolation('pdf:Trapped must be True or False');
  }
  if (props.documentId === undefined || !props.documentId.startsWith('uuid:') || !UUID_RE.test(props.documentId.slice('uuid:'.length))) {
    addViolation('xmpMM:DocumentID is missing or invalid');
  }
  if (
    props.instanceId !== undefined
    && (
      !props.instanceId.startsWith('uuid:')
      || !UUID_RE.test(props.instanceId.slice('uuid:'.length))
    )
  ) {
    addViolation('xmpMM:InstanceID is invalid');
  }
  if (props.versionId === undefined || props.versionId.trim().length === 0) addViolation('xmpMM:VersionID is missing or empty');
  const VALID_RENDITION_CLASSES = new Set([
    'default',
    'draft',
    'low-res',
    'proof',
    'screen',
    'thumbnail',
  ]);
  const rc = props.renditionClass?.trim() ?? '';
  if (rc.length === 0 || (!VALID_RENDITION_CLASSES.has(rc) && !rc.startsWith('proof:'))) {
    addViolation('xmpMM:RenditionClass is missing or invalid');
  }
  if (props.gtsPdfxVersion !== 'PDF/X-4' && props.gtsPdfxVersion !== 'PDF/X-4p') {
    addViolation('pdfxid:GTS_PDFXVersion must be PDF/X-4 or PDF/X-4p');
  }
  return props;
};

/**
 * Validates trailer `/Info` required entries and ISO 15930-7 Table 3 XMP crosswalk.
 *
 * @param reader - Streaming PDF node reader.
 * @param infoNum - Trailer `/Info` object number (if present).
 * @param xmp - Parsed XMP properties from the document metadata stream.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateInfo = async (
  reader: PdfNodeReader,
  infoNum: number | undefined,
  xmp: XmpProperties,
  violations: Pdfx4Violation[],
  conformanceFallback?: Pdfx4ConformanceMode,
): Promise<void> => {
  if (infoNum === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Trailer /Info is missing' });
    return;
  }
  let info: RuleNode;
  try {
    info = await resolveNodeRefChain(reader, { kind: 'ref', id: `${infoNum} 0 R` }, 'Trailer /Info');
  } catch (error) {
    violations.push({
      ruleId: 'V-INFO',
      message: `Info dictionary cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return;
  }
  const entries = info.kind === 'dict' ? info.entries : undefined;
  if (entries === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info dictionary is missing' });
    return;
  }
  const recordInfoError = (key: string): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({
      ruleId: 'V-INFO',
      message: `Info ${key} error: ${formatErrorMessage(error)}`,
    });
  };
  let producerError = false;
  let creationDateError = false;
  let modDateError = false;
  let trappedError = false;
  let gtsVersionError = false;
  const producer = pdfNodeText(
    await resolveEntry(reader, info, 'Producer', (e) => { producerError = true; recordInfoError('Producer')(e); }),
    (e) => { producerError = true; recordInfoError('Producer')(e); },
  );
  const creationDate = pdfNodeText(
    await resolveEntry(reader, info, 'CreationDate', (e) => { creationDateError = true; recordInfoError('CreationDate')(e); }),
    (e) => { creationDateError = true; recordInfoError('CreationDate')(e); },
  );
  const modDate = pdfNodeText(
    await resolveEntry(reader, info, 'ModDate', (e) => { modDateError = true; recordInfoError('ModDate')(e); }),
    (e) => { modDateError = true; recordInfoError('ModDate')(e); },
  );
  const trapped = getRuleName(await resolveEntry(reader, info, 'Trapped', (e) => {
    trappedError = true;
    recordInfoError('Trapped')(e);
  }));
  const gtsVersionNode = await resolveEntry(reader, info, 'GTS_PDFXVersion', (e) => {
    gtsVersionError = true;
    recordInfoError('GTS_PDFXVersion')(e);
  });
  if (
    gtsVersionNode?.kind === 'string'
    && ((gtsVersionNode.bytes[0] === BYTE_BOM_UTF16BE_HI && gtsVersionNode.bytes[1] === BYTE_BOM_UTF16BE_LO)
      || (gtsVersionNode.bytes[0] === BYTE_BOM_UTF16BE_LO && gtsVersionNode.bytes[1] === BYTE_BOM_UTF16BE_HI))
  ) {
    violations.push({ ruleId: 'V-INFO', message: 'Info GTS_PDFXVersion must be PDFDocEncoding (not Unicode)' });
  }
  const gtsVersion = pdfNodeText(gtsVersionNode, (e) => {
    gtsVersionError = true;
    recordInfoError('GTS_PDFXVersion')(e);
  });
  if (!producerError && (producer === undefined || producer.trim().length === 0)) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Producer is missing' });
  }
  if (!creationDateError && creationDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate is missing' });
  }
  if (!modDateError && modDate === undefined) {
    violations.push({ ruleId: 'V-INFO', message: 'Info ModDate is missing' });
  }
  if (!trappedError && trapped !== 'False') violations.push({ ruleId: 'V-INFO', message: 'Info Trapped must be /False' });
  const expectedGtsVersion = xmp.gtsPdfxVersion === 'PDF/X-4p'
    || (xmp.gtsPdfxVersion === undefined && conformanceFallback === 'PDF/X-4p')
    ? 'PDF/X-4p'
    : GTS_PDFX_VERSION;
  if (!gtsVersionError && gtsVersion !== expectedGtsVersion) {
    violations.push({ ruleId: 'V-INFO', message: `Info GTS_PDFXVersion must be ${expectedGtsVersion}` });
  }
  if (entries.has('GTS_PDFXConformance')) {
    violations.push({ ruleId: 'V-INFO', message: 'Info must not contain GTS_PDFXConformance' });
  }
  if (producer !== undefined && xmp.producer !== undefined && producer !== xmp.producer) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Producer does not match XMP pdf:Producer' });
  }
  if (creationDate !== undefined) {
    const iso = parsePdfDateToIso(creationDate);
    const xmpCreateIso = xmp.createDate !== undefined ? parseXmpDateToIsoUtc(xmp.createDate) : undefined;
    if (iso === undefined) {
      violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate has invalid PDF date syntax' });
    } else if (xmpCreateIso !== undefined && iso !== xmpCreateIso) {
      violations.push({ ruleId: 'V-INFO', message: 'Info CreationDate does not match XMP xmp:CreateDate' });
    }
  }
  const xmpModifyIso = xmp.modifyDate !== undefined ? parseXmpDateToIsoUtc(xmp.modifyDate) : undefined;
  if (modDate !== undefined) {
    const iso = parsePdfDateToIso(modDate);
    if (iso === undefined) {
      violations.push({ ruleId: 'V-INFO', message: 'Info ModDate has invalid PDF date syntax' });
    } else if (xmpModifyIso !== undefined && iso !== xmpModifyIso) {
      violations.push({ ruleId: 'V-INFO', message: 'Info ModDate does not match XMP xmp:ModifyDate' });
    }
  }
  if (trapped !== undefined && xmp.trapped !== undefined && trapped !== xmp.trapped) {
    violations.push({ ruleId: 'V-INFO', message: 'Info Trapped does not match XMP pdf:Trapped' });
  }
  if (gtsVersion !== undefined && xmp.gtsPdfxVersion !== undefined && gtsVersion !== xmp.gtsPdfxVersion) {
    violations.push({ ruleId: 'V-INFO', message: 'Info GTS_PDFXVersion does not match XMP pdfxid:GTS_PDFXVersion' });
  }

  for (const [infoKey, xmpValue, xmpLabel] of [
    ['Title', xmp.title, 'dc:title'],
    ['Creator', xmp.creatorTool, 'xmp:CreatorTool'],
    ['Author', xmp.author, 'dc:creator'],
    ['Subject', xmp.subject, 'dc:description'],
    ['Keywords', xmp.keywords, 'pdf:Keywords'],
  ] as const) {
    if (!entries.has(infoKey)) continue;
    let entryError = false;
    const onEntryError = (e: unknown): void => {
      entryError = true;
      recordInfoError(infoKey)(e);
    };
    const resolved = await resolveEntry(reader, info, infoKey, onEntryError);
    if (entryError) continue;
    // ISO 32000-1 §7.3.9: explicit `null` for an optional dictionary entry is equivalent to omission.
    if (resolved === undefined || resolved.kind === 'null') continue;
    const infoValue = pdfNodeText(resolved, onEntryError);
    if (!entryError && (infoValue === undefined || xmpValue === undefined || infoValue !== xmpValue)) {
      violations.push({ ruleId: 'V-INFO', message: `Info ${infoKey} does not match XMP ${xmpLabel}` });
    }
  }
};

/**
 * Validates the catalog `/OutputIntents` entry and embedded `DestOutputProfile`.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param violations - Output violation list.
 * @returns Validated ICC Profile ID (when readable) and expected OutputIntent colour space.
 * @throws This function does not throw.
 */
const OUTPUT_INTENT_STANDARD_KEYS: ReadonlySet<string> = new Set([
  'Type',
  'S',
  'OutputCondition',
  'OutputConditionIdentifier',
  'RegistryName',
  'Info',
  'DestOutputProfile',
  'DestOutputProfileRef',
]);

const validateOutputIntent = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  violations: Pdfx4Violation[],
  conformance: Pdfx4ConformanceMode = 'PDF/X-4',
): Promise<{ profileId?: string; colorSpace: string }> => {
  const intent = await resolveGtsPdfxOutputIntent(reader, catalog, violations);
  if (intent === undefined) return { colorSpace: 'DeviceCMYK' };
  const intentEntries = getRuleEntries(intent);
  if (intentEntries !== undefined) {
    for (const key of intentEntries.keys()) {
      if (!OUTPUT_INTENT_STANDARD_KEYS.has(key)) {
        violations.push({
          ruleId: 'V-CATALOG-OI',
          message: `OutputIntent contains unknown key /${key} (ISO 15930-7 §6.2.2 / PDF 1.6 Table 9.51)`,
        });
      }
    }
  }
  const recordOiError = (entry: string, ruleId: string = 'V-CATALOG-OI'): ((error: unknown) => void) => (error: unknown): void => {
    violations.push({ ruleId, message: `OutputIntent /${entry}: ${formatErrorMessage(error)}` });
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
  if (!registryNameError) {
    const hasRegistryEntry = registryNameNode !== undefined && registryNameNode.kind !== 'null';
    if (!hasRegistryEntry) {
      let infoError = false;
      const onInfoError = (e: unknown): void => {
        infoError = true;
        recordOiError('Info')(e);
      };
      const info = pdfNodeText(
        await resolveEntry(reader, intent, 'Info', onInfoError),
        onInfoError,
      );
      if (!infoError && (info === undefined || info.trim().length === 0)) {
        violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent /Info is required when RegistryName is absent' });
      }
    } else {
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
    }
  }

  if (conformance === 'PDF/X-4p') {
    const embeddedProfileRaw = getRuleEntry(intent, 'DestOutputProfile');
    let embeddedProfileIsNull = false;
    if (embeddedProfileRaw !== undefined) {
      try {
        const embeddedResolved = await resolveNodeRefChain(reader, embeddedProfileRaw, 'OutputIntent /DestOutputProfile');
        embeddedProfileIsNull = embeddedResolved.kind === 'null' && embeddedResolved.danglingRef !== true;
      } catch (error) {
        violations.push({
          ruleId: 'V-ICC',
          message: `DestOutputProfile cannot be resolved: ${formatErrorMessage(error)}`,
        });
      }
      if (!embeddedProfileIsNull) {
        violations.push({
          ruleId: 'R-PDFX4P-PROFILE-REF',
          message: 'PDF/X-4p must use /DestOutputProfileRef instead of embedded /DestOutputProfile',
        });
      }
    }
    const profileRefInfo = await collectOutputIntentProfileRef(reader, intent);
    violations.push(...evaluatePdfx4pProfileRef(profileRefInfo));
    const colorSpace = profileRefInfo.profileCs === 'GRAY'
      ? 'DeviceGray'
      : profileRefInfo.profileCs === 'RGB '
        ? 'DeviceRGB'
        : 'DeviceCMYK';
    return { colorSpace };
  }
  const profileRefNode = await resolveEntry(reader, intent, 'DestOutputProfileRef', recordOiError('DestOutputProfileRef'));
  if (profileRefNode !== undefined && profileRefNode.kind !== 'null') {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'DestOutputProfileRef is prohibited (PDF/X-4p only)' });
  }

  const profileRef = getRuleEntry(intent, 'DestOutputProfile');
  if (profileRef === undefined) {
    violations.push({ ruleId: 'V-CATALOG-OI', message: 'OutputIntent DestOutputProfile is missing' });
    return { colorSpace: 'DeviceCMYK' };
  }
  let profileNode: RuleNode;
  try {
    profileNode = await resolveNodeRefChain(reader, profileRef, 'OutputIntent /DestOutputProfile');
  } catch (error) {
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return { colorSpace: 'DeviceCMYK' };
  }
  if (profileNode.kind !== 'stream') {
    violations.push({ ruleId: 'V-ICC', message: 'DestOutputProfile must be a stream' });
    return { colorSpace: 'DeviceCMYK' };
  }
  violations.push(...evaluateStreamRules(profileNode, 'OutputIntent/DestOutputProfile'));
  let nError = false;
  const nNode = await resolveEntry(reader, profileNode, 'N', (e) => {
    nError = true;
    recordOiError('DestOutputProfile/N', 'V-ICC')(e);
  });
  const n = getRuleNumber(nNode);
  const gotN = n !== undefined ? String(n) : (nNode !== undefined ? nNode.kind : 'missing');
  let iccBytes: Buffer | undefined;
  let info: ReturnType<typeof inspectIccProfile> | undefined;
  try {
    iccBytes = await reader.decodeStream(profileNode);
    info = inspectIccProfile(iccBytes);
    if (!info.isPdfx4OutputProfile) {
      violations.push({
        ruleId: 'V-ICC',
        message: `DestOutputProfile must be a valid PDF/X-4 output profile (prtr device class with CMYK, GRAY, or RGB color space; ISO 15930-7 §6.2.2): got ${info.deviceClass}/${info.colorSpace}, version ${info.version}`,
      });
    }
  } catch (error) {
    violations.push({
      ruleId: 'V-ICC',
      message: `DestOutputProfile is invalid: ${formatErrorMessage(error)}`,
    });
  }
  if (!nError) {
    if (info !== undefined) {
      if (n !== info.channels) {
        violations.push({
          ruleId: 'V-ICC',
          message: `DestOutputProfile /N must be ${info.channels} (got ${gotN})`,
        });
      }
      if (info.channels !== 1 && info.channels !== 3 && info.channels !== 4) {
        violations.push({
          ruleId: 'V-ICC',
          message: `DestOutputProfile /N must be 1, 3, or 4 (got ${gotN})`,
        });
      }
    } else if (n !== 1 && n !== 3 && n !== 4) {
      violations.push({
        ruleId: 'V-ICC',
        message: `DestOutputProfile /N must be 1, 3, or 4 (got ${gotN})`,
      });
    }
  }
  if (iccBytes !== undefined && info !== undefined) {
    const colorSpace = info.colorSpace === 'GRAY'
      ? 'DeviceGray'
      : info.colorSpace === 'RGB '
        ? 'DeviceRGB'
        : 'DeviceCMYK';
    return { profileId: getIccProfileId(iccBytes), colorSpace };
  }
  return { colorSpace: 'DeviceCMYK' };
};

/**
 * Validates Catalog `/ViewerPreferences` box references per ISO 15930-7 §6.21.
 *
 * @param reader - Streaming PDF node reader.
 * @param catalog - Document catalog node.
 * @param allPagesHaveBleedBox - Whether every page defines a BleedBox.
 * @param violations - Output violation list.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateViewerPreferences = async (
  reader: PdfNodeReader,
  catalog: RuleNode,
  allPagesHaveBleedBox: boolean,
  violations: Pdfx4Violation[],
): Promise<void> => {
  const rawPrefs = getRuleEntry(catalog, 'ViewerPreferences');
  if (rawPrefs === undefined) return;
  let prefs: RuleNode;
  try {
    prefs = await resolveNodeRefChain(reader, rawPrefs, 'Catalog /ViewerPreferences');
  } catch (error) {
    violations.push({
      ruleId: 'R-VIEWER-PREFS',
      message: `Catalog /ViewerPreferences cannot be resolved: ${formatErrorMessage(error)}`,
    });
    return;
  }
  if (prefs.kind === 'null') return;
  if (prefs.kind !== 'dict') {
    violations.push({
      ruleId: 'R-VIEWER-PREFS',
      message: `Catalog /ViewerPreferences must be a dictionary (got ${prefs.kind})`,
    });
    return;
  }
  const values: Record<string, string | undefined> = {};
  for (const key of VIEWER_PREF_BOX_KEYS) {
    const rawValue = prefs.entries.get(key);
    if (rawValue === undefined) {
      values[key] = undefined;
      continue;
    }
    let resolvedValue: RuleNode;
    try {
      resolvedValue = await resolveNodeRefChain(reader, rawValue, `Catalog /ViewerPreferences /${key}`);
    } catch (error) {
      violations.push({
        ruleId: 'R-VIEWER-PREFS',
        message: `Catalog /ViewerPreferences /${key} cannot be resolved: ${formatErrorMessage(error)}`,
      });
      continue;
    }
    if (resolvedValue.kind === 'null') continue;
    if (resolvedValue.kind !== 'name') {
      violations.push({
        ruleId: 'R-VIEWER-PREFS',
        message: `ViewerPreferences /${key} must be a name (/MediaBox or /BleedBox) (got ${resolvedValue.kind}) (ISO 15930-7 §6.21)`,
      });
      continue;
    }
    values[key] = resolvedValue.value;
  }
  violations.push(...evaluateViewerPreferences(values, allPagesHaveBleedBox));
};

/**
 * Reads `/Info /GTS_PDFXVersion` without emitting validation diagnostics.
 *
 * @param reader - Streaming PDF node reader.
 * @param infoNum - Trailer `/Info` object number (if present).
 * @returns Decoded Info PDF/X version string, or `undefined` when unreadable.
 * @throws This function does not throw.
 */
const readInfoGtsPdfxVersion = async (
  reader: PdfNodeReader,
  infoNum: number | undefined,
): Promise<string | undefined> => {
  if (infoNum === undefined) return undefined;
  try {
    const info = await resolveNodeRefChain(reader, { kind: 'ref', id: `${infoNum} 0 R` }, 'Trailer /Info');
    if (info.kind !== 'dict') return undefined;
    const versionNode = await resolveEntry(reader, info, 'GTS_PDFXVersion');
    return pdfNodeText(versionNode);
  } catch {
    return undefined;
  }
};

/**
 * Scans every in-use xref object for `/Type /Metadata` streams not already
 * checked through the resource graph (e.g. unreferenced orphan metadata
 * streams) and validates each via {@link evaluateMetadataStreamDict}.
 *
 * @param streaming - Streaming PDF reader.
 * @param xref - Parsed classic xref info.
 * @param alreadyCheckedRefs - Object refs already inspected by the walker or Catalog check.
 * @param violations - Output list receiving `V-XMP` violations.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const validateXrefMetadataStreams = async (
  streaming: StreamingPdfReader,
  xref: ClassicXrefInfo,
  alreadyCheckedRefs: ReadonlySet<string>,
  violations: Pdfx4Violation[],
): Promise<void> => {
  for (const [objNum, entry] of xref.entries) {
    if (!entry.inUse) continue;
    const objRef = `${objNum} ${entry.gen} R`;
    if (alreadyCheckedRefs.has(objRef)) continue;
    let node: RuleNode;
    try {
      node = entry.gen === 0
        ? await streaming.getObject(objNum)
        : await streaming.reader.resolve({ kind: 'ref', id: objRef });
    } catch {
      continue;
    }
    if (node.kind !== 'stream') continue;
    const typeNode = await resolveEntry(streaming.reader, node, 'Type');
    if (getRuleName(typeNode) !== 'Metadata') continue;
    let subtypeError = false;
    const subtypeNode = await resolveEntry(streaming.reader, node, 'Subtype', (error) => {
      subtypeError = true;
      violations.push({
        ruleId: 'V-XMP',
        message: `Object /Metadata /Subtype: ${formatErrorMessage(error)}`,
        objectRef: objRef,
      });
    });
    const filterNode = await resolveEntry(streaming.reader, node, 'Filter');
    violations.push(...evaluateMetadataStreamDict({
      stream: node,
      ...(typeNode !== undefined && { resolvedType: typeNode }),
      ...(subtypeNode !== undefined && { resolvedSubtype: subtypeNode }),
      subtypeError,
      ...(filterNode !== undefined && { resolvedFilter: filterNode }),
      location: objRef,
      ruleId: 'V-XMP',
    }));
  }
};

/**
 * Validates a final PDF/X-4 file without loading it wholly into memory.
 *
 * XMP contract: enforces the exact §3.8 packet wrapper emitted by
 * `buildPdfx4XmpMetadata` (`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`).
 *
 * @param inputPath - Absolute path to the stamped PDF/X-4 file.
 * @param options - Validation options (`qpdfCheck`, spot policy, qpdf executor hook).
 * @returns Validation report (`passed` only when there are zero violations).
 * @throws {Error} When `inputPath` cannot be opened or stat'd.
 */
export const validatePdfx4 = async (
  inputPath: string,
  options: ValidatePdfx4Options = {},
): Promise<Pdfx4ValidationReport> => {
  const violations: Pdfx4Violation[] = [];
  const handle = await open(inputPath, 'r');
  try {
    const { size: fileSize } = await handle.stat();
    const headerLen = Math.min(Math.max(HEADER_CHECK_BYTES, 64), fileSize);
    const header = headerLen > 0 ? await readExact(handle, headerLen, 0) : Buffer.alloc(0);
    const headerVersion = header.subarray(0, HEADER_VERSION_BYTES).toString('latin1');
    const headerEol = header[HEADER_VERSION_BYTES];
    if (headerVersion !== HEADER_16 || (headerEol !== BYTE_CR && headerEol !== BYTE_LF)) {
      violations.push({
        ruleId: 'V-HEADER',
        message: `PDF header must be %PDF-1.6 followed by EOL (got "${header.subarray(0, HEADER_CHECK_BYTES).toString('latin1')}")`,
      });
    } else {
      // PDF 1.6 §3.4.1: line 2 should be a binary comment (`%` followed by >= 4 bytes >= 0x80).
      let line2Start = HEADER_VERSION_BYTES + 1;
      if (headerEol === BYTE_CR && header[line2Start] === BYTE_LF) line2Start += 1;
      if (header[line2Start] !== 0x25) {
        violations.push({
          ruleId: 'V-HEADER',
          message: 'PDF header line 2 must be a binary comment starting with "%"',
        });
      } else {
        let highBytes = 0;
        for (let i = line2Start + 1; i < header.length; i += 1) {
          const b = header[i] ?? 0;
          if (b === BYTE_CR || b === BYTE_LF) break;
          if (b >= 0x80) highBytes += 1;
        }
        if (highBytes < 4) {
          violations.push({
            ruleId: 'V-HEADER',
            message: `PDF header binary comment must contain at least 4 bytes >= 0x80 (got ${highBytes})`,
          });
        }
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
    const streaming = createStreamingPdfReader(handle, xref, (v) => violations.push(v));
    let catalog: RuleNode;
    try {
      catalog = await streaming.getCatalog();
    } catch (error) {
      violations.push({
        ruleId: 'V-XREF',
        message: `Catalog object cannot be parsed: ${formatErrorMessage(error)}`,
      });
      return { passed: false, violations };
    }
    const catalogType = await resolveEntry(streaming.reader, catalog, 'Type');
    if (getRuleName(catalogType) !== 'Catalog') {
      violations.push({ ruleId: 'V-CATALOG-OI', message: 'Trailer /Root is not a /Catalog' });
      if (catalog.kind !== 'dict') {
        return { passed: false, violations };
      }
    }

    // V-XMP before V-INFO so Info can compare against parsed XMP values.
    let xmpProps: XmpProperties = {};
    const recordMetadataError = (entry: string): ((error: unknown) => void) => (error: unknown): void => {
      violations.push({ ruleId: 'V-XMP', message: `Catalog /Metadata${entry}: ${formatErrorMessage(error)}` });
    };
    const catalogMetadataRaw = getRuleEntry(catalog, 'Metadata');
    const catalogMetadataRefId = catalogMetadataRaw?.kind === 'ref' ? catalogMetadataRaw.id : undefined;
    const metadataNode = await resolveEntry(streaming.reader, catalog, 'Metadata', recordMetadataError(''));
    if (metadataNode === undefined || metadataNode.kind !== 'stream') {
      violations.push({ ruleId: 'V-XMP', message: 'Catalog /Metadata stream is missing' });
    } else {
      let metadataTypeError = false;
      const metadataType = await resolveEntry(streaming.reader, metadataNode, 'Type', (e) => {
        metadataTypeError = true;
        recordMetadataError('/Type')(e);
      });
      let metadataSubtypeError = false;
      const metadataSubtype = await resolveEntry(streaming.reader, metadataNode, 'Subtype', (e) => {
        metadataSubtypeError = true;
        recordMetadataError('/Subtype')(e);
      });
      const metadataFilterNode = await resolveEntry(streaming.reader, metadataNode, 'Filter');
      violations.push(...evaluateMetadataStreamDict({
        stream: metadataNode,
        ...(metadataType !== undefined && { resolvedType: metadataType }),
        typeError: metadataTypeError,
        ...(metadataSubtype !== undefined && { resolvedSubtype: metadataSubtype }),
        subtypeError: metadataSubtypeError,
        ...(metadataFilterNode !== undefined && { resolvedFilter: metadataFilterNode }),
        location: 'Catalog/Metadata',
        ruleId: 'V-XMP',
      }));
      try {
        const bytes = await streaming.reader.decodeStream(metadataNode);
        xmpProps = validateXmpMetadata(bytes, violations);
      } catch (error) {
        violations.push({ ruleId: 'V-XMP', message: `Cannot decode XMP metadata: ${formatErrorMessage(error)}` });
      }
    }

    let conformance: Pdfx4ConformanceMode = xmpProps.gtsPdfxVersion === 'PDF/X-4p'
      ? 'PDF/X-4p'
      : 'PDF/X-4';
    if (xmpProps.gtsPdfxVersion === undefined) {
      const infoGtsPdfxVersion = await readInfoGtsPdfxVersion(streaming.reader, xref.infoNum);
      if (infoGtsPdfxVersion === 'PDF/X-4p') conformance = 'PDF/X-4p';
    }
    const outputIntent = await validateOutputIntent(streaming.reader, catalog, violations, conformance);
    await validateInfo(streaming.reader, xref.infoNum, xmpProps, violations, conformance);
    const boxValidation = await validateBoxes(streaming.reader, catalog, violations);
    await validateViewerPreferences(streaming.reader, catalog, boxValidation.allPagesHaveBleedBox, violations);

    let walkResult: Awaited<ReturnType<typeof walkPdfDocument>>;
    try {
      walkResult = await walkPdfDocument(catalog, streaming.reader, {
        mode: 'final',
        ...(outputIntent.profileId !== undefined && { outputIntentProfileId: outputIntent.profileId }),
        outputIntentColorSpace: outputIntent.colorSpace,
        outputIntentConformance: conformance,
        spotColorPolicy: options.spotColorPolicy ?? 'convert-to-process',
        ...(options.allowNonPrintingAnnots !== undefined && { allowNonPrintingAnnots: options.allowNonPrintingAnnots }),
        ...(options.allowJpxDecode === true && { allowJpxDecode: true }),
      });
    } catch (error) {
      violations.push({
        ruleId: 'V-XREF',
        message: `Page tree traversal failed: ${formatErrorMessage(error)}`,
      });
      return { passed: false, violations };
    }
    violations.push(...walkResult.violations);
    const checkedMetadataRefs = new Set<string>(walkResult.inspectedMetadataRefs);
    if (catalogMetadataRefId !== undefined) checkedMetadataRefs.add(catalogMetadataRefId);
    await validateXrefMetadataStreams(streaming, xref, checkedMetadataRefs, violations);
    if (walkResult.hasTrapNetAnnotation && xmpProps.trapped !== 'True') {
      violations.push({
        ruleId: 'R-TRAPNET',
        message: 'TrapNet annotation requires XMP pdf:Trapped=True (ISO 15930-7 §6.9)',
      });
    }
    for (const warning of walkResult.spotRegistry.warnings) {
      logger.warn('PDF/X-4 spot colour warning', warning);
    }

    await runQpdfCheck(inputPath, { ...options, envName: 'PDFX4_QPDF_CHECK' }, violations);
    return { passed: violations.length === 0, violations };
  } finally {
    await handle.close().catch((error: unknown) => {
      logger.warn('Failed to close validated PDF input handle', { inputPath, error });
    });
  }
};

