/**
 * Document-wide spot colour registry and DeviceN consistency checks for
 * PDF/X-4 `spotColorPolicy: 'preserve'` (ISO 15930-7 §6.4.3.4).
 *
 * Pure functions over {@link RuleNode} values — no file or network I/O.
 *
 * @module pdfx4/spot-color-registry
 */

import { createHash } from 'node:crypto';
import {
  PDF_PROCESS_COLORANT_NAMES,
  PDF_PROCESS_COLORANT_ORDER,
  PDF_RESERVED_SPOT_NAMES,
} from '@publix/core';
import { formatErrorMessage } from '@publix/dto';
import { getIccColorSpaceChannelCount, getIccProfileId, inspectIccProfile } from '@publix/imaging';
import type { RuleNode, RuleViolation } from './rules.js';
import { CMYK_CHANNEL_COUNT, SEPARATION_CS_ARRAY_LEN } from './types.js';

/** Mutable document-wide state accumulated while walking the PDF. */
export type SpotColorRegistryState = {
  separations: Map<string, { alternateSpaceKey: string; tintTransformKey: string; location: string }>;
  deviceNs: Map<string, { alternateSpaceKey: string; tintTransformKey: string; location: string }>;
  printingOrderKey?: string;
  printingOrderLocation?: string;
  /** Directed PrintingOrder constraints: earlier ink → later ink. */
  printingOrderEdges: Map<string, Set<string>>;
  /** First-seen location for each PrintingOrder ink (diagnostic provenance). */
  printingOrderLocations: Map<string, string>;
  solidities: Map<string, { solidityKey: string; location: string }>;
  warnings: Array<{ name: string; message: string; location: string }>;
  /** Monotonic counter guaranteeing anonymous unreadable streams never compare equal. */
  unavailableStreamCounter: number;
};

/**
 * Creates an empty spot colour registry state.
 *
 * @returns Initialized empty {@link SpotColorRegistryState}.
 * @throws This function does not throw.
 */
export const createSpotColorRegistry = (): SpotColorRegistryState => ({
  separations: new Map(),
  deviceNs: new Map(),
  printingOrderEdges: new Map(),
  printingOrderLocations: new Map(),
  solidities: new Map(),
  warnings: [],
  unavailableStreamCounter: 0,
});

const DISCOURAGED_SPOT_NAMES = new Set([
  'red', 'green', 'blue', 'gray', 'grey',
  'cyan', 'magenta', 'yellow', 'black',
  'process cyan', 'process magenta', 'process yellow', 'process black',
  'process gray', 'process grey', 'process red', 'process green', 'process blue',
  '시안', '청록', '마젠타', '자홍', '옐로우', '노랑', '노란', '검정', '흑색', '회색', '빨강', '초록', '파랑',
]);

/**
 * Checks whether a rule-node tree contains any stream lacking `decodedBytes`.
 *
 * @param node - Object tree node to inspect.
 * @param seen - Cycle guard.
 * @returns True when at least one stream payload could not be decoded.
 * @throws This function does not throw.
 */
const hasUndecodedStream = (node: RuleNode, seen: Set<RuleNode> = new Set()): boolean => {
  if (seen.has(node)) return false;
  if (node.kind === 'stream' && node.decodedBytes === undefined) return true;
  if (node.kind === 'stream' || node.kind === 'dict' || node.kind === 'array') {
    seen.add(node);
    try {
      const children = node.kind === 'array' ? node.items : node.entries.values();
      for (const child of children) {
        if (hasUndecodedStream(child, seen)) return true;
      }
    } finally {
      seen.delete(node);
    }
  }
  return false;
};

/**
 * Length-prefixed encoding to prevent delimiter collisions inside serialized PDF tokens.
 *
 * @param tag - Token kind tag.
 * @param value - Raw token payload string.
 * @returns Injective encoded segment.
 * @throws This function does not throw.
 */
const encodeCanonicalToken = (tag: string, value: string): string =>
  `${tag}:${value.length}:${value}`;

/**
 * Normalizes a PDF object tree for structural equality comparison.
 *
 * Dictionary keys are sorted, indirect references are unwrapped by the caller,
 * and stream compression metadata (`/Length`, `/Filter`, `/DecodeParms`) is
 * ignored; decoded stream bytes are hashed. When decoded bytes are unavailable,
 * a unique sentinel incorporating object identity or a monotonic nonce avoids
 * silently treating distinct unreadable streams as equal.
 *
 * @param node - Object tree node.
 * @param seen - Cycle guard.
 * @param state - Registry state owning the anonymous-stream counter (required for anonymous undecoded streams).
 * @returns Deterministic string representation.
 * @throws {Error} When normalizing an anonymous stream lacking `decodedBytes` and `id` without `state`.
 */
export const normalizeRuleNode = (
  node: RuleNode,
  seen: Set<RuleNode> = new Set(),
  state?: SpotColorRegistryState,
): string => {
  if (seen.has(node)) return '<cycle>';
  switch (node.kind) {
    case 'name': return encodeCanonicalToken('name', node.value);
    case 'number': return encodeCanonicalToken('num', String(node.value));
    case 'boolean': return encodeCanonicalToken('bool', String(node.value));
    case 'null': return 'null';
    case 'string': return encodeCanonicalToken('str', node.bytes.toString('hex'));
    case 'ref': return encodeCanonicalToken('ref', node.id);
    case 'array': {
      seen.add(node);
      const items = node.items.map((item) => normalizeRuleNode(item, seen, state));
      seen.delete(node);
      return `arr:${items.length}[${items.map((item) => `${item.length}:${item}`).join('')}]`;
    }
    case 'dict':
    case 'stream': {
      seen.add(node);
      const entries = node.entries;
      const keys = [...entries.keys()].sort();
      const parts: string[] = [];
      for (const key of keys) {
        if (node.kind === 'stream' && (key === 'Length' || key === 'Filter' || key === 'DecodeParms')) continue;
        const value = entries.get(key);
        if (value !== undefined) {
          const encodedVal = normalizeRuleNode(value, seen, state);
          parts.push(`${encodeCanonicalToken('k', key)}=${encodedVal.length}:${encodedVal}`);
        }
      }
      let suffix = '';
      if (node.kind === 'stream') {
        if (node.decodedBytes !== undefined) {
          suffix = `;stream=${createHash('sha256').update(node.decodedBytes).digest('hex')}`;
        } else if (node.id !== undefined) {
          suffix = `;unavailable=${node.id}`;
        } else if (state !== undefined) {
          state.unavailableStreamCounter += 1;
          suffix = `;unavailable=anon-${state.unavailableStreamCounter}`;
        } else {
          throw new Error('spotColorRegistry: SpotColorRegistryState is required to normalize anonymous undecoded streams');
        }
      }
      seen.delete(node);
      return `${node.kind}{${parts.join(';')}}${suffix}`;
    }
  }
};

/** Input for {@link registerSpotColorSeparation}. */
export type RegisterSeparationInput = {
  name: string;
  alternateSpace: RuleNode;
  tintTransform: RuleNode;
  location: string;
  alternateSpaceIsRgb?: boolean;
  /** Optional RGB predicate injected by caller. */
  isRgbAlternateSpace?: (node: RuleNode) => boolean;
  /** Optional full colour-space evaluator injected by caller (catches ICC-IDENT / Device). */
  evaluateAlternateSpace?: (node: RuleNode, location: string) => RuleViolation[];
  /** True when registered from a validated `DeviceN /Colorants` dictionary. */
  isDeviceNColorant?: boolean;
};

/**
 * Evaluates a spot/DeviceN alternate colour space using the caller's full
 * evaluator when supplied, or falling back to RGB checks otherwise.
 *
 * @param input - Alternate-space inputs.
 * @param rgbMessage - Violation message used when the RGB fallback triggers.
 * @returns Violations found for the alternate colour space.
 * @throws This function does not throw.
 */
const evaluateAlternateSpaceOrRgb = (
  input: {
    alternateSpace: RuleNode;
    location: string;
    alternateSpaceIsRgb?: boolean;
    isRgbAlternateSpace?: (node: RuleNode) => boolean;
    evaluateAlternateSpace?: (node: RuleNode, location: string) => RuleViolation[];
  },
  rgbMessage: string,
): RuleViolation[] => {
  if (input.evaluateAlternateSpace !== undefined) {
    // Always run full alternate-space evaluation when supplied — never short-circuit on alternateSpaceIsRgb.
    return input.evaluateAlternateSpace(input.alternateSpace, input.location);
  }
  const altIsRgb = input.alternateSpaceIsRgb === true
    || (input.isRgbAlternateSpace?.(input.alternateSpace) ?? false);
  if (altIsRgb) {
    return [{
      ruleId: 'R-CS-DEVICE',
      message: rgbMessage,
      objectRef: input.location,
    }];
  }
  return [];
};

/**
 * Registers a Separation colour space definition and enforces document-wide
 * consistency of `alternateSpace` and `tintTransform` for the same name.
 * Reserved names (`All`, `None`) skip cross-definition conflict checks but
 * are still rejected if their `alternateSpace` violates colour-space rules.
 *
 * @param state - Registry state.
 * @param input - Separation definition.
 * @returns Violations for consistency or alternate-space errors.
 * @throws This function does not throw.
 */
export const registerSpotColorSeparation = (
  state: SpotColorRegistryState,
  input: RegisterSeparationInput,
): RuleViolation[] => {
  const violations = evaluateAlternateSpaceOrRgb(
    input,
    `Spot colour "${input.name}" alternateSpace is RGB`,
  );
  if (PDF_RESERVED_SPOT_NAMES.has(input.name)) return violations;

  const isStandardProcessInDeviceN = input.isDeviceNColorant === true && PDF_PROCESS_COLORANT_NAMES.has(input.name);
  if (!isStandardProcessInDeviceN && DISCOURAGED_SPOT_NAMES.has(input.name.trim().toLowerCase())) {
    state.warnings.push({
      name: input.name,
      message: `Spot colour "${input.name}" uses a discouraged colour name for a spot ink`,
      location: input.location,
    });
  }

  if (hasUndecodedStream(input.tintTransform)) {
    violations.push({
      ruleId: 'R-CS-SPOT-CONSISTENCY',
      message: `Spot colour "${input.name}" tintTransform decoded stream bytes are unavailable for consistency check`,
      objectRef: input.location,
    });
    return violations;
  }
  if (hasUndecodedStream(input.alternateSpace)) {
    violations.push({
      ruleId: 'R-CS-SPOT-CONSISTENCY',
      message: `Spot colour "${input.name}" alternateSpace decoded stream bytes are unavailable for consistency check`,
      objectRef: input.location,
    });
    return violations;
  }

  const alternateSpaceKey = normalizeRuleNode(input.alternateSpace, new Set(), state);
  const tintTransformKey = normalizeRuleNode(input.tintTransform, new Set(), state);
  const existing = state.separations.get(input.name);
  if (existing === undefined) {
    state.separations.set(input.name, {
      alternateSpaceKey,
      tintTransformKey,
      location: input.location,
    });
  } else if (existing.alternateSpaceKey !== alternateSpaceKey || existing.tintTransformKey !== tintTransformKey) {
    violations.push({
      ruleId: 'R-CS-SPOT-CONSISTENCY',
      message: `Spot colour "${input.name}" has conflicting alternateSpace or tintTransform (first at ${existing.location})`,
      objectRef: input.location,
    });
  }
  return violations;
};

/**
 * Returns true when `to` is reachable from `from` in the PrintingOrder graph.
 *
 * @param edges - Directed earlier-ink → later-ink adjacency map.
 * @param from - Start ink name.
 * @param to - Target ink name.
 * @returns True when a directed path exists (cycle if reversed edge added).
 * @throws This function does not throw.
 */
const canReachPrintingOrder = (
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
  to: string,
): boolean => {
  if (from === to) return true;
  const stack: string[] = [from];
  const visited = new Set<string>([from]);
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    for (const next of edges.get(current) ?? []) {
      if (next === to) return true;
      if (visited.has(next)) continue;
      visited.add(next);
      stack.push(next);
    }
  }
  return false;
};

/** Input for {@link checkDeviceNColorSpace}. */
export type DeviceNCheckInput = {
  names: string[];
  attributes?: RuleNode;
  alternateSpace: RuleNode;
  tintTransform?: RuleNode;
  location: string;
  alternateSpaceIsRgb?: boolean;
  /** Optional RGB predicate injected by caller. */
  isRgbAlternateSpace?: (node: RuleNode) => boolean;
  /** Optional full colour-space evaluator injected by caller for `/Colorants` entries. */
  evaluateAlternateSpace?: (node: RuleNode, location: string) => RuleViolation[];
  /** Optional evaluator for `DeviceN /Attributes /Process /ColorSpace` (handles named CMYK ICCBased + `R-CS-ICC-IDENT`). */
  evaluateProcessColorSpace?: (node: RuleNode, location: string) => { valid: boolean; reason?: string; violations: RuleViolation[] };
  /** Optional raw PDF name validator injected by caller (checks `R-FONT-NAME`). */
  checkNameRaw?: (raw: string, location: string, ruleId?: string) => { decoded: string; violations: RuleViolation[] };
  /** Target PDF/X profile (`pdfx1a` rejects PDF 1.6 DeviceN attributes). */
  profile?: 'pdfx4' | 'pdfx1a';
  /** PDF/X-1a edition when `profile` is `pdfx1a`. */
  pdfx1aVersion?: '2001' | '2003';
};

/**
 * Evaluates PDF 1.6 DeviceN attribute keys that are prohibited in PDF/X-1a:
 * `/Subtype /NChannel`, `/Process`, and `/MixingHints`.
 *
 * @param attributes - DeviceN `/Attributes` rule node.
 * @param location - Diagnostic location.
 * @returns `R-X1A-DEVICEN-NCHANNEL` violations.
 * @throws This function does not throw.
 */
export const checkX1aDeviceNAttributes = (
  attributes: RuleNode | undefined,
  location: string,
): RuleViolation[] => {
  if (attributes === undefined || attributes.kind !== 'dict') return [];
  const entries = attributes.entries;
  const violations: RuleViolation[] = [];
  const subtype = entries.get('Subtype');
  if (subtype?.kind === 'name' && subtype.value === 'NChannel') {
    violations.push({
      ruleId: 'R-X1A-DEVICEN-NCHANNEL',
      message: 'PDF/X-1a does not allow PDF 1.6 DeviceN /Subtype /NChannel',
      objectRef: location,
    });
  }
  const processEntry = entries.get('Process');
  if (processEntry !== undefined && !(processEntry.kind === 'null' && processEntry.danglingRef !== true)) {
    violations.push({
      ruleId: 'R-X1A-DEVICEN-NCHANNEL',
      message: 'PDF/X-1a does not allow PDF 1.6 DeviceN /Process dictionary',
      objectRef: location,
    });
  }
  const mixingHintsEntry = entries.get('MixingHints');
  if (mixingHintsEntry !== undefined && !(mixingHintsEntry.kind === 'null' && mixingHintsEntry.danglingRef !== true)) {
    violations.push({
      ruleId: 'R-X1A-DEVICEN-NCHANNEL',
      message: 'PDF/X-1a does not allow PDF 1.6 DeviceN /MixingHints dictionary',
      objectRef: location,
    });
  }
  return violations;
};

/** ICC data colour-space channel count for CMYK (re-exported from `./types.js` via `@publix/imaging`). */
const ICC_CHANNELS_CMYK = CMYK_CHANNEL_COUNT;

/** Result of validating decoded ICC profile bytes against a declared `/N` value. */
export type IccProfileValidationResult =
  | { ok: true; channels: number; colorSpace: string; profileId: string }
  | { ok: false; reason: string };

/**
 * Validates decoded ICC profile bytes and matches `/N` against the ICC header
 * data colour space via `@publix/imaging`.
 *
 * @param bytes - Decoded ICC profile stream bytes.
 * @param declaredChannels - Optional `/N` entry value from the ICCBased stream dictionary.
 * @returns Validated channel count, colour space signature, and profile ID, or an error reason.
 * @throws This function does not throw.
 */
export const validateIccProfileBytes = (
  bytes: Uint8Array,
  declaredChannels: number | undefined,
): IccProfileValidationResult => {
  let info: ReturnType<typeof inspectIccProfile>;
  try {
    info = inspectIccProfile(bytes);
  } catch (error) {
    const detail = formatErrorMessage(error, String(error));
    return { ok: false, reason: `invalid ICC profile stream (${detail})` };
  }
  const expectedChannels = getIccColorSpaceChannelCount(info.colorSpace);
  if (expectedChannels === undefined) {
    return { ok: false, reason: `unsupported ICC data colour space "${info.colorSpace}"` };
  }
  if (declaredChannels !== expectedChannels) {
    return {
      ok: false,
      reason: `ICCBased /N ${declaredChannels ?? 'missing'} does not match ICC colour space "${info.colorSpace}"`,
    };
  }
  return {
    ok: true,
    channels: expectedChannels,
    colorSpace: info.colorSpace,
    profileId: getIccProfileId(bytes),
  };
};

/**
 * Checks whether a `RuleNode` is a literal `DeviceCMYK` name or a valid
 * 4-channel CMYK `ICCBased` array with decoded profile bytes (ISO 15930-7 §6.4.3.4).
 *
 * @param node - `/Process /ColorSpace` rule node.
 * @returns Validity flag and optional diagnostic reason when invalid.
 * @throws This function does not throw.
 */
const isStandaloneCmykProcessColorSpace = (node: RuleNode): { valid: boolean; reason?: string } => {
  if (node.kind === 'name') {
    return node.value === 'DeviceCMYK'
      ? { valid: true }
      : { valid: false, reason: `expected DeviceCMYK, got /${node.value}` };
  }
  if (node.kind !== 'array') return { valid: false, reason: `expected DeviceCMYK or ICCBased array, got ${node.kind}` };
  const first = node.items[0];
  const profile = node.items[1];
  if (first?.kind !== 'name' || first.value !== 'ICCBased' || profile?.kind !== 'stream') {
    return { valid: false, reason: 'expected [ /ICCBased <stream> ]' };
  }
  if (profile.decodedBytes === undefined) return { valid: false, reason: 'ICCBased profile stream bytes unavailable' };
  const declaredN = profile.entries.get('N');
  const validation = validateIccProfileBytes(
    profile.decodedBytes,
    declaredN?.kind === 'number' ? declaredN.value : undefined,
  );
  if (!validation.ok) return { valid: false, reason: validation.reason };
  if (validation.colorSpace !== 'CMYK' || validation.channels !== ICC_CHANNELS_CMYK) {
    return { valid: false, reason: `ICCBased profile colour space must be CMYK (got "${validation.colorSpace.trim()}")` };
  }
  return { valid: true };
};

/**
 * Validates DeviceN/NChannel `Attributes`, `Colorants`, `Process`,
 * `MixingHints`, `PrintingOrder`, `Solidities`, and optional `tintTransform`
 * (§6.4.3.4).
 *
 * @param state - Registry state (printing order and solidities accumulate here).
 * @param input - DeviceN colour space data.
 * @returns `R-CS-DEVICEN` / `R-CS-DEVICE` / `R-CS-ICC-IDENT` violations.
 * @throws This function does not throw.
 */
export const checkDeviceNColorSpace = (
  state: SpotColorRegistryState,
  input: DeviceNCheckInput,
): RuleViolation[] => {
  const violations = evaluateAlternateSpaceOrRgb(input, 'DeviceN alternateSpace is RGB');

  // PDF 1.6 §4.5.5: DeviceN colorant names array must not be empty.
  if (input.names.length === 0) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'DeviceN colorant list must not be empty',
      objectRef: input.location,
    });
  }
  // PDF 1.6 §4.5.5: reserved name "All" must not appear in a DeviceN names array.
  if (input.names.includes('All')) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'DeviceN colorant list must not contain reserved name "All"',
      objectRef: input.location,
    });
  }
  // PDF 1.6 §4.5.5: colorant names must be unique within a DeviceN names array (except /None).
  const seenNames = new Set<string>();
  for (const name of input.names) {
    if (name === 'None') continue;
    if (seenNames.has(name)) {
      violations.push({
        ruleId: 'R-CS-DEVICEN',
        message: `DeviceN colorant list must not contain duplicate name "${name}"`,
        objectRef: input.location,
      });
    } else {
      seenNames.add(name);
    }
  }

  if (input.tintTransform !== undefined && hasUndecodedStream(input.tintTransform)) {
    violations.push({
      ruleId: 'R-CS-SPOT-CONSISTENCY',
      message: `DeviceN tintTransform stream could not be decoded for canonical comparison`,
      objectRef: input.location,
    });
  } else if (input.tintTransform !== undefined) {
    const fnEntries = input.tintTransform.kind === 'dict' || input.tintTransform.kind === 'stream'
      ? input.tintTransform.entries
      : undefined;
    if (fnEntries !== undefined) {
      const fnTypeNode = fnEntries.get('FunctionType');
      const fnType = fnTypeNode?.kind === 'number' ? fnTypeNode.value : undefined;
      if (fnType !== 0 && fnType !== 2 && fnType !== 3 && fnType !== 4) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN tintTransform /FunctionType must be 0, 2, 3, or 4 (got ${fnType ?? 'missing'})`,
          objectRef: input.location,
        });
      }
      const domainNode = fnEntries.get('Domain');
      if (domainNode?.kind === 'array' && domainNode.items.length !== 2 * input.names.length) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN tintTransform /Domain length (${domainNode.items.length}) must equal 2 * colorantCount (${2 * input.names.length})`,
          objectRef: input.location,
        });
      }
      const rangeNode = fnEntries.get('Range');
      const altCsNode = input.alternateSpace;
      let altChannels: number | undefined;
      if (altCsNode.kind === 'name') {
        if (altCsNode.value === 'DeviceGray') altChannels = 1;
        else if (altCsNode.value === 'DeviceRGB') altChannels = 3;
        else if (altCsNode.value === 'DeviceCMYK') altChannels = 4;
      } else if (altCsNode.kind === 'array' && altCsNode.items.length >= 2) {
        const tag = altCsNode.items[0];
        const param = altCsNode.items[1];
        if (tag?.kind === 'name') {
          if (tag.value === 'ICCBased' && param?.kind === 'stream') {
            const nNode = param.entries.get('N');
            if (nNode?.kind === 'number') altChannels = nNode.value;
          } else if (tag.value === 'CalGray') {
            altChannels = 1;
          } else if (tag.value === 'CalRGB' || tag.value === 'Lab') {
            altChannels = 3;
          }
        }
      }
      if (
        (fnType === 0 || fnType === 4)
        && (rangeNode === undefined || (rangeNode.kind === 'array' && altChannels !== undefined && rangeNode.items.length !== 2 * altChannels))
      ) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN tintTransform /Range length must equal 2 * alternateChannelCount (${altChannels !== undefined ? 2 * altChannels : 'unknown'})`,
          objectRef: input.location,
        });
      } else if (
        rangeNode?.kind === 'array'
        && altChannels !== undefined
        && rangeNode.items.length !== 2 * altChannels
      ) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN tintTransform /Range length (${rangeNode.items.length}) must equal 2 * alternateChannelCount (${2 * altChannels})`,
          objectRef: input.location,
        });
      }
    }
  }
  if (hasUndecodedStream(input.alternateSpace)) {
    violations.push({
      ruleId: 'R-CS-SPOT-CONSISTENCY',
      message: 'DeviceN alternateSpace decoded stream bytes are unavailable for consistency check',
      objectRef: input.location,
    });
  }

  const attributes = input.attributes;
  const entries = attributes !== undefined && attributes.kind === 'dict'
    ? attributes.entries
    : undefined;
  if (attributes !== undefined && entries === undefined) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'DeviceN /Attributes must be a dictionary',
      objectRef: input.location,
    });
  }
  const attributesForProcess = input.attributes !== undefined && input.attributes.kind === 'dict'
    ? input.attributes.entries
    : undefined;
  const processNodeForNames = attributesForProcess?.get('Process');
  const processSpaceForNames = processNodeForNames?.kind === 'dict'
    ? processNodeForNames.entries.get('ColorSpace')
    : undefined;
  const processSpaceNameForNames = processSpaceForNames?.kind === 'name'
    ? processSpaceForNames.value
    : undefined;
  const processComponentsNodeForNames = processNodeForNames?.kind === 'dict'
    ? processNodeForNames.entries.get('Components')
    : undefined;
  const declaredProcessComponents = processComponentsNodeForNames?.kind === 'array'
    ? processComponentsNodeForNames.items
        .filter((item): item is Extract<RuleNode, { kind: 'name' }> => item.kind === 'name')
        .map((item) => item.value)
    : [];
  const standardProcessColorantNames = processSpaceNameForNames === 'DeviceRGB'
    ? new Set(['Red', 'Green', 'Blue'])
    : processSpaceNameForNames === 'DeviceGray'
      ? new Set(['Black', 'Gray'])
      : PDF_PROCESS_COLORANT_NAMES;
  // ISO 32000-1 Table 72 allows profile/localised process colorant names: any
  // name declared in /Process /Components is a process colorant, not a spot.
  const processColorantNames = new Set([
    ...standardProcessColorantNames,
    ...declaredProcessComponents,
  ]);
  const nonProcessNames = input.names.filter(
    (name) => !processColorantNames.has(name) && !PDF_RESERVED_SPOT_NAMES.has(name),
  );
  const processNamesInSpace = input.names.filter((name) => processColorantNames.has(name));

  const colorantsNode = entries?.get('Colorants');
  const colorantsEntries = colorantsNode !== undefined && colorantsNode.kind === 'dict'
    ? colorantsNode.entries
    : undefined;
  if (colorantsNode !== undefined && colorantsEntries === undefined) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'DeviceN Attributes/Colorants must be a dictionary',
      objectRef: input.location,
    });
  } else if (nonProcessNames.length > 0 && colorantsEntries === undefined) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'DeviceN Attributes/Colorants dictionary is missing',
      objectRef: input.location,
    });
  }
  if (colorantsEntries !== undefined) {
    for (const name of nonProcessNames) {
      if (!colorantsEntries.has(name)) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN Colorants is missing spot colour "${name}"`,
          objectRef: input.location,
        });
      }
    }
    // Validate ALL entries of /Colorants, not only those listed in nonProcessNames.
    const colorantsRawKeys = colorantsNode?.kind === 'dict' ? colorantsNode.rawKeys : undefined;
    for (const [name, colorant] of colorantsEntries) {
      // Plan §3.11: raw PDF Name checks for spot colour names use R-FONT-NAME.
      if (input.checkNameRaw !== undefined) {
        violations.push(
          ...input.checkNameRaw(colorantsRawKeys?.get(name) ?? name, `${input.location}/Colorants/${name}`, 'R-FONT-NAME').violations,
        );
      }
      if (PDF_RESERVED_SPOT_NAMES.has(name)) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN Colorants must not define reserved colourant name "${name}"`,
          objectRef: input.location,
        });
        continue;
      }
      if (colorant.kind === 'array') {
        const first = colorant.items[0];
        const colorantName = colorant.items[1];
        const alternate = colorant.items[2];
        const transform = colorant.items[3];
        if (
          colorant.items.length === SEPARATION_CS_ARRAY_LEN
          && first?.kind === 'name' && first.value === 'Separation'
          && colorantName?.kind === 'name' && alternate !== undefined && transform !== undefined
        ) {
          if (input.checkNameRaw !== undefined) {
            violations.push(
              ...input.checkNameRaw(colorantName.raw ?? colorantName.value, `${input.location}/Colorants/${name}`, 'R-FONT-NAME').violations,
            );
          }
          if (colorantName.value !== name) {
            violations.push({
              ruleId: 'R-CS-DEVICEN',
              message: `DeviceN Colorants key "${name}" does not match inner Separation name "${colorantName.value}"`,
              objectRef: input.location,
            });
            // Still validate alternateSpace without registering into state.separations so the registry is not poisoned.
            violations.push(
              ...evaluateAlternateSpaceOrRgb(
                {
                  alternateSpace: alternate,
                  location: `${input.location}/Colorants/${name}`,
                  ...(input.isRgbAlternateSpace !== undefined && { isRgbAlternateSpace: input.isRgbAlternateSpace }),
                  ...(input.evaluateAlternateSpace !== undefined && { evaluateAlternateSpace: input.evaluateAlternateSpace }),
                },
                `Spot colour "${colorantName.value}" alternateSpace is RGB`,
              ),
            );
            continue;
          }
          violations.push(
            ...registerSpotColorSeparation(state, {
              name: colorantName.value,
              alternateSpace: alternate,
              tintTransform: transform,
              location: `${input.location}/Colorants/${name}`,
              ...(input.isRgbAlternateSpace !== undefined && { isRgbAlternateSpace: input.isRgbAlternateSpace }),
              ...(input.evaluateAlternateSpace !== undefined && { evaluateAlternateSpace: input.evaluateAlternateSpace }),
              isDeviceNColorant: true,
            }),
          );
        } else {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: `DeviceN Colorants entry "${name}" is not a valid Separation array`,
            objectRef: input.location,
          });
        }
      } else {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: `DeviceN Colorants entry "${name}" is not a Separation array`,
          objectRef: input.location,
        });
      }
    }
  }

  if (input.profile === 'pdfx1a') {
    violations.push(...checkX1aDeviceNAttributes(input.attributes, input.location));
  }
  const subtypeNode = entries?.get('Subtype');
  if (subtypeNode !== undefined) {
    if (subtypeNode.kind !== 'name' || (subtypeNode.value !== 'DeviceN' && subtypeNode.value !== 'NChannel')) {
      violations.push({
        ruleId: 'R-CS-DEVICEN',
        message: 'DeviceN Attributes /Subtype must be /DeviceN or /NChannel',
        objectRef: input.location,
      });
    }
  }
  const isNChannel = subtypeNode?.kind === 'name' && subtypeNode.value === 'NChannel';
  const processNode = entries?.get('Process');
  if (isNChannel && processNamesInSpace.length > 0 && processNode === undefined) {
    violations.push({
      ruleId: 'R-CS-DEVICEN',
      message: 'NChannel DeviceN Attributes must define /Process',
      objectRef: input.location,
    });
  }
  if (processNode !== undefined) {
    if (processNode.kind !== 'dict') {
      violations.push({
        ruleId: 'R-CS-DEVICEN',
        message: 'DeviceN Attributes /Process must be a dictionary',
        objectRef: input.location,
      });
    } else {
      const processEntries = processNode.entries;
      const processCs = processEntries.get('ColorSpace');
      let processCsValid = false;
      let processCsReason: string | undefined;
      if (processCs !== undefined) {
        if (input.evaluateProcessColorSpace !== undefined) {
          const check = input.evaluateProcessColorSpace(processCs, `${input.location}/Process/ColorSpace`);
          processCsValid = check.valid;
          processCsReason = check.reason;
          violations.push(...check.violations);
        } else if (processCs.kind === 'name' && processCs.value === 'DeviceCMYK') {
          processCsValid = true;
        } else {
          const check = isStandaloneCmykProcessColorSpace(processCs);
          processCsValid = check.valid;
          processCsReason = check.reason;
        }
      }
      if (!processCsValid) {
        const conditionLabel = input.evaluateProcessColorSpace !== undefined
          ? 'OutputIntent printing condition'
          : 'CMYK printing condition';
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: processCsReason !== undefined
            ? `DeviceN Process/ColorSpace must match the ${conditionLabel} (${processCsReason})`
            : `DeviceN Process/ColorSpace must match the ${conditionLabel}`,
          objectRef: input.location,
        });
      }
      // ISO 32000-1:2008 §8.6.6.5 Table 72: whenever /Process is present,
      // /ColorSpace and /Components are both required and /Components must list
      // every process colorant in the exact order of the process colour space.
      const components = processEntries.get('Components');
      if (components === undefined || components.kind !== 'array' || components.items.length === 0) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: 'DeviceN Attributes/Process must define a non-empty /Components array (ISO 32000-1 §8.6.6.5 Table 72)',
          objectRef: input.location,
        });
      } else {
        const allNames = components.items.every((item) => item.kind === 'name');
        if (!allNames) {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: 'DeviceN Attributes/Process /Components must contain only name entries (ISO 32000-1 §8.6.6.5 Table 72)',
            objectRef: input.location,
          });
        } else {
          const componentItems = components.items.filter(
            (item): item is Extract<RuleNode, { kind: 'name' }> => item.kind === 'name',
          );
          const componentValues = componentItems.map((item) => item.value);
          for (const item of componentItems) {
            if (input.checkNameRaw !== undefined) {
              violations.push(
                ...input.checkNameRaw(item.raw ?? item.value, `${input.location}/Process/Components`, 'R-FONT-NAME').violations,
              );
            }
          }
          if (new Set(componentValues).size !== componentValues.length) {
            violations.push({
              ruleId: 'R-CS-DEVICEN',
              message: 'DeviceN Attributes/Process /Components must not contain duplicate colorant names (ISO 32000-1 §8.6.6.5 Table 72)',
              objectRef: input.location,
            });
          }
          const processSpaceName = processCs?.kind === 'name' ? processCs.value : undefined;
          // ISO 32000-1 Table 72: /Components count must match the process
          // colour space (4 CMYK / 3 RGB / 1 Gray / ICCBased /N). Custom
          // process names are valid; only a wrong count/duplicates or a
          // reordered full standard CMYK set is rejected.
          let expectedProcessChannels: number | undefined;
          if (processSpaceName === 'DeviceCMYK') expectedProcessChannels = 4;
          else if (processSpaceName === 'DeviceRGB') expectedProcessChannels = 3;
          else if (processSpaceName === 'DeviceGray') expectedProcessChannels = 1;
          else if (processCs?.kind === 'array') {
            const tag = processCs.items[0];
            if (tag?.kind === 'name' && tag.value === 'ICCBased') {
              const profile = processCs.items[1];
              if (profile?.kind === 'stream') {
                const nNode = profile.entries.get('N');
                if (nNode?.kind === 'number') expectedProcessChannels = nNode.value;
              }
              if (expectedProcessChannels === undefined && isStandaloneCmykProcessColorSpace(processCs).valid) {
                expectedProcessChannels = ICC_CHANNELS_CMYK;
              }
            }
          }
          if (
            expectedProcessChannels !== undefined
            && componentValues.length !== expectedProcessChannels
          ) {
            violations.push({
              ruleId: 'R-CS-DEVICEN',
              message: `DeviceN Process /Components must contain ${expectedProcessChannels} colorants for ${processSpaceName !== undefined ? `/${processSpaceName}` : 'ICCBased'} (ISO 32000-1 §8.6.6.5 Table 72; got [${componentValues.join(' ')}])`,
              objectRef: input.location,
            });
          }
          const standardOrder: readonly string[] | undefined =
            processSpaceName === 'DeviceCMYK'
              ? PDF_PROCESS_COLORANT_ORDER
              : processSpaceName === 'DeviceRGB'
                ? ['Red', 'Green', 'Blue']
                : undefined;
          if (standardOrder !== undefined) {
            const hasAllStandard = standardOrder.every((value) => componentValues.includes(value));
            if (
              hasAllStandard
              && (componentValues.length !== standardOrder.length
                || componentValues.some((value, index) => value !== standardOrder[index]))
            ) {
              violations.push({
                ruleId: 'R-CS-DEVICEN',
                message: `DeviceN Process /Components must be [${standardOrder.map((v) => `/${v}`).join(' ')}] for standard /${processSpaceName} names (ISO 32000-1 §8.6.6.5 Table 72; got [${componentValues.join(' ')}])`,
                objectRef: input.location,
              });
            }
          }
          for (const procName of processNamesInSpace) {
            if (!componentValues.includes(procName)) {
              violations.push({
                ruleId: 'R-CS-DEVICEN',
                message: `DeviceN Process /Components is missing process colorant "${procName}" (ISO 32000-1 §8.6.6.5 Table 72)`,
                objectRef: input.location,
              });
            }
          }
        }
      }
    }
  }

  const mixingHints = entries?.get('MixingHints');
  if (mixingHints !== undefined) {
    if (mixingHints.kind !== 'dict') {
      violations.push({
        ruleId: 'R-CS-DEVICEN',
        message: 'DeviceN Attributes /MixingHints must be a dictionary',
        objectRef: input.location,
      });
    } else {
      if (mixingHints.entries.has('DotGain')) {
        violations.push({
          ruleId: 'R-CS-DEVICEN',
          message: 'DeviceN MixingHints must not contain DotGain',
          objectRef: input.location,
        });
      }
      const printingOrder = mixingHints.entries.get('PrintingOrder');
      if (printingOrder !== undefined) {
        if (printingOrder.kind !== 'array' || printingOrder.items.some((item) => item.kind !== 'name')) {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: 'DeviceN MixingHints /PrintingOrder must be an array of colorant names',
            objectRef: input.location,
          });
        } else if (printingOrder.items.length === 0) {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: 'DeviceN MixingHints /PrintingOrder must not be empty',
            objectRef: input.location,
          });
        } else {
          if (input.checkNameRaw !== undefined) {
            for (const item of printingOrder.items) {
              if (item.kind === 'name') {
                violations.push(
                  ...input.checkNameRaw(item.raw ?? item.value, `${input.location}/MixingHints/PrintingOrder`, 'R-FONT-NAME').violations,
                );
              }
            }
          }
          const orderNames = printingOrder.items.map((item) => (item.kind === 'name' ? item.value : ''));
          if (new Set(orderNames).size !== orderNames.length) {
            violations.push({
              ruleId: 'R-CS-DEVICEN',
              message: 'DeviceN MixingHints /PrintingOrder must not contain duplicate colorant names',
              objectRef: input.location,
            });
          } else {
            const pendingEdges: Array<[string, string]> = [];
            let hasOrderConflict = false;
            for (let i = 0; i < orderNames.length; i += 1) {
              const earlier = orderNames[i];
              if (earlier === undefined) continue;
              for (let j = i + 1; j < orderNames.length; j += 1) {
                const later = orderNames[j];
                if (later === undefined || earlier === later) continue;
                const edges = state.printingOrderEdges.get(earlier);
                if (edges?.has(later) === true) continue;
                if (canReachPrintingOrder(state.printingOrderEdges, later, earlier)) {
                  const priorLocation =
                    state.printingOrderLocations.get(later)
                    ?? state.printingOrderLocations.get(earlier)
                    ?? state.printingOrderLocation
                    ?? 'unknown';
                  violations.push({
                    ruleId: 'R-CS-DEVICEN',
                    message: `DeviceN PrintingOrder conflicts with earlier ordering at ${priorLocation}: ${earlier} -> ${later}`,
                    objectRef: input.location,
                  });
                  hasOrderConflict = true;
                  continue;
                }
                pendingEdges.push([earlier, later]);
              }
            }
            if (!hasOrderConflict) {
              if (state.printingOrderKey === undefined) {
                state.printingOrderKey = normalizeRuleNode(printingOrder, new Set(), state);
                state.printingOrderLocation = input.location;
              }
              for (const ink of orderNames) {
                if (!state.printingOrderLocations.has(ink)) {
                  state.printingOrderLocations.set(ink, input.location);
                }
              }
              for (const [earlier, later] of pendingEdges) {
                const edges = state.printingOrderEdges.get(earlier);
                if (edges === undefined) {
                  state.printingOrderEdges.set(earlier, new Set([later]));
                } else {
                  edges.add(later);
                }
              }
            }
          }
        }
      }
      const solidities = mixingHints.entries.get('Solidities');
      if (solidities !== undefined) {
        if (mixingHints.entries.get('PrintingOrder') === undefined) {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: 'DeviceN MixingHints /Solidities requires /PrintingOrder (ISO 32000-1 Table 73)',
            objectRef: input.location,
          });
        }
        if (solidities.kind !== 'dict') {
          violations.push({
            ruleId: 'R-CS-DEVICEN',
            message: 'DeviceN MixingHints /Solidities must be a dictionary',
            objectRef: input.location,
          });
        } else {
          const soliditiesRawKeys = solidities.rawKeys;
          for (const [ink, value] of solidities.entries) {
            if (input.checkNameRaw !== undefined) {
              violations.push(
                ...input.checkNameRaw(soliditiesRawKeys?.get(ink) ?? ink, `${input.location}/MixingHints/Solidities/${ink}`, 'R-FONT-NAME').violations,
              );
            }
            if (value.kind !== 'number' || !Number.isFinite(value.value) || value.value < 0 || value.value > 1) {
              violations.push({
                ruleId: 'R-CS-DEVICEN',
                message: `DeviceN Solidities value for ink "${ink}" must be a finite number in [0, 1]`,
                objectRef: input.location,
              });
              continue;
            }
            const solidityKey = normalizeRuleNode(value, new Set(), state);
            const existing = state.solidities.get(ink);
            if (existing === undefined) {
              state.solidities.set(ink, { solidityKey, location: input.location });
            } else if (existing.solidityKey !== solidityKey) {
              violations.push({
                ruleId: 'R-CS-DEVICEN',
                message: `DeviceN Solidities for ink "${ink}" conflicts with earlier definition at ${existing.location}`,
                objectRef: input.location,
              });
            }
          }
        }
      }
    }
  }

  if (input.tintTransform !== undefined && input.names.length > 0 && !hasUndecodedStream(input.tintTransform) && !hasUndecodedStream(input.alternateSpace)) {
    const namesKey = JSON.stringify(input.names);
    const alternateSpaceKey = normalizeRuleNode(input.alternateSpace, new Set(), state);
    const tintTransformKey = normalizeRuleNode(input.tintTransform, new Set(), state);
    const existingDeviceN = state.deviceNs.get(namesKey);
    if (existingDeviceN === undefined) {
      state.deviceNs.set(namesKey, { alternateSpaceKey, tintTransformKey, location: input.location });
    } else if (
      existingDeviceN.alternateSpaceKey !== alternateSpaceKey
      || existingDeviceN.tintTransformKey !== tintTransformKey
    ) {
      violations.push({
        ruleId: 'R-CS-SPOT-CONSISTENCY',
        message: `DeviceN [${input.names.join(', ')}] has inconsistent alternateSpace or tintTransform compared to ${existingDeviceN.location}`,
        objectRef: input.location,
      });
    }
  }

  return violations;
};
