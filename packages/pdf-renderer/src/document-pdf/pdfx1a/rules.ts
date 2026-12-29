/**
 * Pure PDF/X-1a (2001 / 2003) validation rules (ISO 15930-1:2001, ISO 15930-4:2003).
 *
 * X-1a rules that differ only by profile are handled inside the shared
 * `pdfx4/rules.ts` evaluators via their `profile` argument (R-X1A-OPERATOR,
 * R-X1A-EXTGSTATE, R-X1A-TRANSPARENCY for ExtGState keys, R-X1A-FILTER).
 * This module holds the X-1a-only colour-space, transparency (page/Form/Image),
 * image, XObject, shading and font rules invoked by the resource walker.
 *
 * @module pdfx1a/rules
 */

import {
  X1A_ALLOWED_BITS_PER_COMPONENT,
  X1A_ALLOWED_SHADING_TYPES,
  evaluateFinalColorSpace,
  evaluateX1aColorSpaceRules,
  getRuleEntries,
  getRuleName,
  getRuleNumber,
  isExplicitNull,
  type FinalColorSpaceContext,
  type ResolvedColorSpace,
  type RuleNode,
  type RuleViolation,
} from '../pdfx4/rules.js';
import {
  DEFAULT_PDFX1A_VERSION,
  resolvePdfx1aVersionSpec,
  type Pdfx1aVersion,
} from './types.js';

/** Constructs a violation record for X-1a rules. */
const violation = (ruleId: string, message: string, location: string): RuleViolation => ({
  ruleId,
  message,
  objectRef: location,
});

/**
 * Emits X-1a colour-space allowlist violations (R-X1A-CS-ALLOW,
 * R-X1A-CS-ALT, R-X1A-CS-BASE) for a resolved colour-space tree.
 *
 * @param cs - Resolved colour space.
 * @param location - Diagnostic location.
 * @returns Violations. `unknown` colour spaces are left for the shared X-4
 *   `R-CS-UNKNOWN` rule to report.
 * @throws This function does not throw.
 */
export const evaluateX1aColorSpace = (cs: ResolvedColorSpace, location: string): RuleViolation[] =>
  evaluateX1aColorSpaceRules(cs, location);

/**
 * Evaluates final PDF/X-1a colour-space rules: the shared X-4 evaluator
 * (spot-colour policy, `R-CS-DEVICE`, `R-CS-ICC-IDENT`, `R-CS-UNKNOWN`) plus
 * the X-1a allowlist (R-X1A-CS-ALLOW/ALT/BASE).
 *
 * @param cs - Resolved colour space.
 * @param ctx - Rule context (location, spot policy, spot registry).
 * @returns Violations for the colour-space tree.
 * @throws This function does not throw.
 */
export const evaluateX1aFinalColorSpace = (
  cs: ResolvedColorSpace,
  ctx: FinalColorSpaceContext,
  version?: Pdfx1aVersion,
): RuleViolation[] => {
  const x1aCtx: FinalColorSpaceContext = {
    ...ctx,
    profile: 'pdfx1a',
    ...(version !== undefined
      ? { pdfx1aVersion: version }
      : ctx.pdfx1aVersion !== undefined
        ? { pdfx1aVersion: ctx.pdfx1aVersion }
        : {}),
  };
  return [
    ...evaluateFinalColorSpace(cs, x1aCtx),
    ...evaluateX1aColorSpace(cs, ctx.location),
  ];
};

/** Object kinds carrying PDF 1.4 transparency structures. */
export type X1aTransparencyKind = 'page' | 'form' | 'image' | 'pattern';

/**
 * Emits R-X1A-TRANSPARENCY for page/Form/Pattern `/Group` and Image
 * `/SMask`/`/Matte`/`/SMaskInData`/`/Group`.
 *
 * @param node - Page/Form/Pattern/Image dict or stream node.
 * @param location - Diagnostic location.
 * @param kind - Object kind selecting the prohibited keys.
 * @param version - PDF/X-1a edition (`'2001'` default or `'2003'`).
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aTransparency = (
  node: RuleNode,
  location: string,
  kind: X1aTransparencyKind,
  version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION,
): RuleViolation[] => {
  const entries = getRuleEntries(node);
  if (entries === undefined) return [];
  const violations: RuleViolation[] = [];
  const isPresent = (value: RuleNode | undefined): value is RuleNode =>
    value !== undefined && !isExplicitNull(value);
  if (version === '2003') {
    const isTransparencyGroup = (value: RuleNode): boolean => {
      const groupEntries = getRuleEntries(value);
      return groupEntries !== undefined && getRuleName(groupEntries.get('S')) === 'Transparency';
    };
    if (kind === 'image') {
      const smask = entries.get('SMask');
      if (isPresent(smask) && getRuleName(smask) !== 'None') {
        violations.push(violation('R-X1A-TRANSPARENCY', 'Image XObject /SMask must be /None', location));
      }
      const smaskInData = entries.get('SMaskInData');
      if (isPresent(smaskInData) && getRuleNumber(smaskInData) !== 0) {
        violations.push(violation('R-X1A-TRANSPARENCY', 'Image XObject /SMaskInData must be 0', location));
      }
      const matte = entries.get('Matte');
      if (isPresent(matte)) {
        violations.push(violation('R-X1A-TRANSPARENCY', 'Image XObject must not contain /Matte', location));
      }
      const group = entries.get('Group');
      if (isPresent(group) && isTransparencyGroup(group)) {
        violations.push(violation('R-X1A-TRANSPARENCY', 'Image XObject must not contain a transparency /Group', location));
      }
    } else {
      const label = kind === 'page' ? 'Page' : kind === 'pattern' ? 'Pattern' : 'Form XObject';
      const group = entries.get('Group');
      if (isPresent(group) && isTransparencyGroup(group)) {
        violations.push(violation('R-X1A-TRANSPARENCY', `${label} must not contain a transparency /Group`, location));
      }
    }
    return violations;
  }
  const check = (key: string, label: string): void => {
    const value = entries.get(key);
    if (value !== undefined && !isExplicitNull(value)) {
      violations.push(violation('R-X1A-TRANSPARENCY', `${label} must not contain /${key}`, location));
    }
  };
  if (kind === 'image') {
    check('SMask', 'Image XObject');
    check('Matte', 'Image XObject');
    check('SMaskInData', 'Image XObject');
    check('Group', 'Image XObject');
  } else {
    const label = kind === 'page' ? 'Page' : kind === 'pattern' ? 'Pattern' : 'Form XObject';
    check('Group', label);
  }
  return violations;
};

/**
 * Emits R-X1A-IMAGE for an Image XObject: `/BitsPerComponent` must be 1, 2, 4
 * or 8 and `/Alternates`/`/Ref`/`/OPI` are prohibited.
 *
 * @param stream - Image XObject stream node.
 * @param location - Diagnostic location.
 * @param resolvedBitsPerComponent - Optional already-dereferenced `/BitsPerComponent` number.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aImage = (
  stream: Extract<RuleNode, { kind: 'stream' }>,
  location: string,
  resolvedBitsPerComponent?: number,
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const bpc = resolvedBitsPerComponent ?? getRuleNumber(stream.entries.get('BitsPerComponent'));
  if (bpc !== undefined && !X1A_ALLOWED_BITS_PER_COMPONENT.has(bpc)) {
    violations.push(violation('R-X1A-IMAGE', `Image /BitsPerComponent must be 1, 2, 4, or 8 (got ${bpc})`, location));
  }
  for (const key of ['Alternates', 'Ref', 'OPI'] as const) {
    const value = stream.entries.get(key);
    if (value !== undefined && !isExplicitNull(value)) {
      violations.push(violation('R-X1A-IMAGE', `Image XObject must not contain /${key}`, location));
    }
  }
  return violations;
};

/**
 * Emits R-X1A-XOBJECT for an XObject stream: `/Subtype` must be Form or Image
 * and `/OPI` is prohibited.
 *
 * @param stream - XObject stream node.
 * @param location - Diagnostic location.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aXObject = (
  stream: Extract<RuleNode, { kind: 'stream' }>,
  location: string,
): RuleViolation[] => {
  const violations: RuleViolation[] = [];
  const subtype = getRuleName(stream.entries.get('Subtype'));
  if (subtype !== 'Form' && subtype !== 'Image') {
    violations.push(violation('R-X1A-XOBJECT', `XObject Subtype must be Form or Image (got ${subtype ?? 'missing'})`, location));
  }
  const opi = stream.entries.get('OPI');
  if (opi !== undefined && !isExplicitNull(opi)) {
    violations.push(violation('R-X1A-XOBJECT', 'XObject must not contain /OPI', location));
  }
  return violations;
};

/**
 * Emits R-X1A-SHADING for a shading dictionary/stream: `/ShadingType` must be
 * 1, 2, or 3 (conservative print RIP allowlist; types 4–7 are mesh shadings).
 *
 * @param node - Shading dict/stream node.
 * @param location - Diagnostic location.
 * @param resolvedShadingType - Optional already-dereferenced `/ShadingType` number.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aShading = (
  node: RuleNode,
  location: string,
  resolvedShadingType?: number,
): RuleViolation[] => {
  const shadingType = resolvedShadingType ?? getRuleNumber(getRuleEntries(node)?.get('ShadingType'));
  if (shadingType !== undefined && !X1A_ALLOWED_SHADING_TYPES.has(shadingType)) {
    return [violation('R-X1A-SHADING', `/ShadingType must be 1, 2, or 3 (got ${shadingType})`, location)];
  }
  return [];
};

/**
 * Emits R-X1A-FONT-OPENTYPE for a `/FontFile3` stream whose `/Subtype` is
 * `OpenType` (PDF 1.6 feature prohibited by PDF/X-1a).
 *
 * @param fontFile3Subtype - Resolved `/FontFile3` `/Subtype` name, if present.
 * @param location - Diagnostic location.
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aFontFile3 = (fontFile3Subtype: string | undefined, location: string): RuleViolation[] => {
  if (fontFile3Subtype === 'OpenType') {
    return [violation('R-X1A-FONT-OPENTYPE', '/FontFile3 /Subtype must be Type1C or CIDFontType0C (got OpenType)', location)];
  }
  return [];
};

const X1A_2001_CATALOG_PROHIBITED_KEYS = ['Metadata', 'OCProperties', 'AcroForm', 'OpenAction', 'AA'] as const;
const X1A_2003_CATALOG_PROHIBITED_KEYS = ['OCProperties', 'AcroForm', 'OpenAction', 'AA'] as const;
const X1A_CATALOG_PROHIBITED_NAMES = ['JavaScript', 'AlternatePresentations', 'EmbeddedFiles'] as const;
const PDF_VERSION_RE = /^\d+\.\d+$/;

/**
 * Emits R-X1A-CATALOG for catalog entries prohibited by PDF/X-1a:
 * `/Metadata` (2001 only), `/OCProperties`, `/AcroForm`, `/OpenAction`, `/AA`,
 * `/Names` containing JavaScript, AlternatePresentations, or EmbeddedFiles, and (2001 only)
 * `/Version` invalid or greater than 1.3. ISO 15930-4 §5 forbids using the
 * header or Catalog `/Version` to judge PDF/X-1a:2003 conformance.
 *
 * @param catalog - Catalog dictionary node.
 * @param location - Diagnostic location.
 * @param version - PDF/X-1a edition (`'2001'` default or `'2003'`).
 * @returns Violations.
 * @throws This function does not throw.
 */
export const evaluateX1aCatalog = (
  catalog: RuleNode,
  location: string,
  version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION,
): RuleViolation[] => {
  const spec = resolvePdfx1aVersionSpec(version);
  const prohibitedKeys = spec.allowCatalogMetadata
    ? X1A_2003_CATALOG_PROHIBITED_KEYS
    : X1A_2001_CATALOG_PROHIBITED_KEYS;
  const maxVersion = spec.maxCatalogPdfVersion;
  const entries = getRuleEntries(catalog);
  if (entries === undefined) return [];
  const violations: RuleViolation[] = [];
  for (const key of prohibitedKeys) {
    const value = entries.get(key);
    if (value !== undefined && !isExplicitNull(value)) {
      violations.push(violation('R-X1A-CATALOG', `Catalog must not contain /${key}`, location));
    }
  }
  if (spec.enforceMaxCatalogPdfVersion) {
    const versionNode = entries.get('Version');
    if (versionNode !== undefined && !isExplicitNull(versionNode)) {
      const versionName = getRuleName(versionNode);
      if (versionName === undefined || !PDF_VERSION_RE.test(versionName)) {
        const got = versionName ?? (getRuleNumber(versionNode) !== undefined ? String(getRuleNumber(versionNode)) : versionNode.kind);
        violations.push(violation('R-X1A-CATALOG', `Catalog /Version must be a name matching N.N not exceeding ${maxVersion} (got ${got})`, location));
      } else {
        // Compare integer (major, minor) tuples rather than parseFloat so
        // 1.10 is correctly greater than 1.3 (ISO 32000-1 PDF version names).
        const [majorPart, minorPart] = versionName.split('.');
        const major = Number.parseInt(majorPart ?? '', 10);
        const minor = Number.parseInt(minorPart ?? '', 10);
        const [maxMajorPart, maxMinorPart] = String(maxVersion).split('.');
        const maxMajor = Number.parseInt(maxMajorPart ?? '', 10);
        const maxMinor = Number.parseInt(maxMinorPart ?? '', 10);
        if (
          !Number.isInteger(major) || !Number.isInteger(minor)
          || major > maxMajor || (major === maxMajor && minor > maxMinor)
        ) {
          violations.push(violation('R-X1A-CATALOG', `Catalog /Version must not exceed ${maxVersion} (got ${versionName})`, location));
        }
      }
    }
  }
  const names = entries.get('Names');
  if (names !== undefined && !isExplicitNull(names) && names.kind === 'dict') {
    for (const key of X1A_CATALOG_PROHIBITED_NAMES) {
      const value = names.entries.get(key);
      if (value !== undefined && !isExplicitNull(value)) {
        violations.push(violation('R-X1A-CATALOG', `Catalog /Names must not contain /${key}`, location));
      }
    }
  }
  return violations;
};
