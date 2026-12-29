/**
 * Document-wide ink resolution layer (WU-SC03-01).
 *
 * Collapses every `PrintColorSpec` scattered across a document's
 * `PrintPostData` pages into one canonical ink plan: alias chains are resolved,
 * process-conversion policy is applied, Lab alternates are converted to CMYK
 * through a real ICC transform (or an explicit `fallbackCmyk`), canonical
 * `/Separation` definitions and document-wide `/MixingHints` ordering/solidities
 * are assembled, and a pure synchronous `resolveSpec` maps each source
 * `PrintColorSpec` to its final PDF colour (`ResolvedPdfColor`).
 *
 * This module builds no PDF objects — it only resolves the ink model. Downstream
 * work units (WU-SC03-02/03/04/06) consume {@link ResolvedInkPlan}.
 *
 * @module document-pdf/ink-plan/resolve-ink-plan
 */

import {
  FORBIDDEN_ALIAS_TARGETS,
  clampTintPercent,
  combineSubtractiveCoverage,
  isValidSpotPlateName,
  validateSwatchGraph,
  type CMYKColor,
  type CMYKColorSet,
  type InkManagerConfig,
  type InkType,
  type LabColor,
  type PlacedSpotInkInfo,
  type PrintColorSpec,
  type SpotAlternateSpec,
} from '@publix/core';
import { transformLabToCmykWithIcc, type ResolvedPdfColor } from '@publix/imaging';
import type { PrintPostData } from 'layout-element/engine';

/** Spot ink summary supplied for a placed external artwork. */
export type PlacedArtworkSpotSummary = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  inkType?: InkType;
  sourceFormat?: PlacedSpotInkInfo['sourceFormat'];
};

/** Canonical (document-wide) definition of a single spot separation. */
export type CanonicalSeparationDef = {
  spotName: string;
  /** Effective `/Separation` alternate: lab for PDFX4 preserve, forced cmyk for PDFX1A/process-converted. */
  alternate: SpotAlternateSpec;
  /** Exact CMYK weights when known (always set for cmyk alternates, PDFX1A/process-converted Lab spots, and Lab spots needed by DeviceN). */
  cmyk?: CMYKColor;
  solidity?: number;
  inkType?: InkType;
};

/** Input to {@link resolveInkPlan}. */
export type ResolveInkPlanInput = {
  pages: PrintPostData[][];
  placedArtworks?: PlacedArtworkSpotSummary[];
  inkManager?: InkManagerConfig;
  spotColorPolicy: 'preserve' | 'convert-to-process';
  pdfStandard: 'NONE' | 'PDFX4' | 'PDFX1A';
  outputIntentIccPath?: string;
  /** Optional document swatch set validated fail-closed via `validateSwatchGraph` before PDF output. */
  colors?: CMYKColorSet;
};

/** Fully-resolved document-wide ink plan. */
export type ResolvedInkPlan = {
  /** Canonical spot definitions keyed by canonical plate name (alias chains resolved). */
  canonicalSeparations: Map<string, CanonicalSeparationDef>;
  /** `oldSpotName → canonicalSpotName` for every aliased name (chain intermediates included). */
  aliasMap: Map<string, string>;
  /** Canonical plate names that must be output as process CMYK. */
  processConvertedSpots: Set<string>;
  /** Document-wide `/MixingHints /PrintingOrder` order. */
  printingOrder: string[];
  /** Document-wide `/MixingHints /Solidities` map (canonical spot name → 0..1). */
  solidities: Record<string, number>;
  /** Resolves a single `PrintColorSpec` to its final PDF colour. */
  resolveSpec(spec: PrintColorSpec): ResolvedPdfColor;
};

import { PROCESS_COLORANT_CHANNELS, PROCESS_COLORANT_ORDER } from './process-colorants.js';

/** Number of DeviceCMYK channels. */
const CMYK_CHANNEL_COUNT = 4;

/** Tint percentage upper bound. */
const TINT_MAX = 100;
/** Tint percentage lower bound. */
const TINT_MIN = 0;

/** CMYK byte channel upper bound (255). */
const CMYK_BYTE_MAX = 255;

/** Default overprint mode (1 = non-zero overprint) applied when overprint is enabled without an explicit mode. */
const DEFAULT_OVERPRINT_MODE: 0 | 1 = 1;

const FORBIDDEN_INK_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

type InkOverrideMap = Record<string, NonNullable<InkManagerConfig['inks']>[string]>;

const getOwnInkOverride = (
  inks: InkOverrideMap,
  name: string,
): NonNullable<InkManagerConfig['inks']>[string] | undefined => {
  if (FORBIDDEN_INK_KEYS.has(name)) return undefined;
  return Object.prototype.hasOwnProperty.call(inks, name) ? inks[name] : undefined;
};

/** Raw separation definition collected before aliasing. */
type RawSeparationDef = {
  rawName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  inkType?: InkType;
};

/** A merged (alias-resolved) non-converted spot group inside a DeviceN spec. */
type ResolvedDeviceNSpotGroup = {
  name: string;
  tint: number;
  alternate: SpotAlternateSpec;
  cmyk?: CMYKColor;
  solidity?: number;
  inkType?: InkType;
};

/** A `devicen` variant of {@link PrintColorSpec}. */
type DeviceNSpec = Extract<PrintColorSpec, { kind: 'devicen' }>;

/**
 * Thrown when the Ink Manager `aliasTo` graph contains a cycle (including self-alias).
 */
export class InkAliasCycleError extends Error {
  override readonly name: 'InkAliasCycleError';
  /** Cycle path, e.g. `['A','B','A']`. */
  readonly cycle: string[];

  /**
   * Constructs an {@link InkAliasCycleError}.
   *
   * @param cycle - Cycle path including the repeated start node.
   * @returns Instance of {@link InkAliasCycleError}.
   * @throws This constructor does not throw.
   *
   * @example
   * ```ts
   * throw new InkAliasCycleError(['A', 'B', 'A']);
   * ```
   */
  constructor(cycle: readonly string[]) {
    super(`Ink alias cycle detected: ${cycle.join(' → ')}`);
    this.name = 'InkAliasCycleError';
    this.cycle = [...cycle];
  }
}

/**
 * Resolves the CMYK channel index (0..3) of a process colourant name.
 *
 * @param name - Process colourant name.
 * @returns Channel index for `Cyan`/`Magenta`/`Yellow`/`Black`.
 * @throws {Error} When the name is not one of the four process colourants.
 */
const processChannelIndex = (name: string): 0 | 1 | 2 | 3 => {
  if (!Object.prototype.hasOwnProperty.call(PROCESS_COLORANT_CHANNELS, name)) {
    throw new Error(
      `DeviceN process colourant "${name}" must be one of Cyan|Magenta|Yellow|Black`,
    );
  }
  const index = PROCESS_COLORANT_CHANNELS[name];
  if (index === undefined) {
    throw new Error(
      `DeviceN process colourant "${name}" must be one of Cyan|Magenta|Yellow|Black`,
    );
  }
  return index;
};

/**
 * Validates that a spot ink solidity is a finite number in `[0, 1]`.
 *
 * @param solidity - Solidity value to validate.
 * @param spotName - Canonical spot name for diagnostics.
 * @returns The validated solidity.
 * @throws {Error} When the solidity is non-finite or outside `[0, 1]`.
 */
const validateSolidity = (solidity: number, spotName: string): number => {
  if (!Number.isFinite(solidity) || solidity < 0 || solidity > 1) {
    throw new Error(
      `Invalid solidity ${String(solidity)} for spot colour "${spotName}": must be a finite number in [0,1]`,
    );
  }
  return solidity;
};

/**
 * Builds a deterministic key for a CIE Lab colour.
 *
 * @param lab - Lab colour.
 * @returns String key `"l,a,b"`.
 * @throws This function does not throw.
 */
const labKey = (lab: LabColor): string => `${lab.l},${lab.a},${lab.b}`;

/**
 * Collects every `PrintColorSpec` carried by a single `PrintPostData` item, in
 * stable field order, without duplicating or inventing values.
 *
 * @param post - A single post-data item.
 * @returns Ordered array of colour specs.
 * @throws This function does not throw.
 */
const collectPostSpecs = (post: PrintPostData): PrintColorSpec[] => {
  const specs: PrintColorSpec[] = [];
  const push = (spec: PrintColorSpec | undefined): void => {
    if (spec !== undefined) specs.push(spec);
  };

  push(post.colorSpec);
  push(post.backgroundColorSpec);
  push(post.colorizeColorSpec);
  for (const char of post.chars ?? []) {
    push(char.colorSpec);
    push(char.outlineColorSpec);
  }
  for (const decoration of post.decorations ?? []) {
    push(decoration.colorSpec);
  }
  for (const rule of post.columnRules ?? []) {
    push(rule.colorSpec);
  }
  for (const rule of post.footnoteRules ?? []) {
    push(rule.colorSpec);
  }
  for (const edge of post.borderEdges ?? []) {
    push(edge.colorSpec);
  }
  for (const diagonal of post.diagonals ?? []) {
    push(diagonal.colorSpec);
  }
  return specs;
};

/**
 * Resolves a document-wide ink plan from page colour specs, external artwork
 * definitions, and Ink Manager configuration.
 *
 * @param input - Ink plan input.
 * @returns A fully-resolved {@link ResolvedInkPlan}.
 * @throws {InkAliasCycleError} When the alias graph contains a cycle.
 * @throws {Error} When a DeviceN spot colourant lacks an `alternate`, an alias
 *   target is missing a definition, an ICC path is required but absent, or a
 *   solidity is invalid.
 *
 * @example
 * ```ts
 * const plan = await resolveInkPlan({
 *   pages,
 *   inkManager: { inks: { 'PANTONE 185C': { aliasTo: 'PANTONE 185 C' } } },
 *   spotColorPolicy: 'preserve',
 *   pdfStandard: 'PDFX4',
 * });
 * ```
 */
export const resolveInkPlan = async (input: ResolveInkPlanInput): Promise<ResolvedInkPlan> => {
  if (input.colors !== undefined) {
    const graphIssues = validateSwatchGraph(input.colors);
    if (graphIssues.length > 0) {
      const first = graphIssues[0]!;
      throw new Error(
        `Invalid document swatch graph (${first.code} at "${first.swatchName}"): ${first.message}`,
      );
    }
  }
  const inks: InkOverrideMap = input.inkManager?.inks ?? {};

  // ── 1. Scan pages for colour specs and placed spot ink metadata. ──────────
  const pageSpecs: PrintColorSpec[] = [];
  const pagePlacedInks: PlacedSpotInkInfo[] = [];
  for (const page of input.pages) {
    for (const post of page) {
      pageSpecs.push(...collectPostSpecs(post));
      if (post.placedSpotInks !== undefined) pagePlacedInks.push(...post.placedSpotInks);
    }
  }

  // ── 2. Raw definition collection (first definition wins per raw name). ────
  const rawDefs = new Map<string, RawSeparationDef>();
  const orderedRawDefs: RawSeparationDef[] = [];

  const validateSpotPlateName = (rawName: string): void => {
    if (!isValidSpotPlateName(rawName)) {
      throw new Error(
        `Invalid spot colorant name "${String(rawName)}" (ISO 32000-1 §7.3.5 / §8.6.6.5)`,
      );
    }
  };

  // ISO 32000-1 §7.3.5: PDF Name objects are case-sensitive. Documents produced
  // by ColorResolver already normalize spot names before reaching resolveInkPlan.
  const registerRaw = (
    rawName: string,
    alternate: SpotAlternateSpec,
    solidity: number | undefined,
    inkType: InkType | undefined,
  ): void => {
    validateSpotPlateName(rawName);
    if (rawDefs.has(rawName)) return;
    const def: RawSeparationDef = {
      rawName,
      alternate,
      ...(solidity !== undefined && { solidity }),
      ...(inkType !== undefined && { inkType }),
    };
    rawDefs.set(rawName, def);
    orderedRawDefs.push(def);
  };

  // Page specs first (document swatches win on name conflicts), then external artwork.
  for (const spec of pageSpecs) {
    if (spec.kind === 'spot') {
      registerRaw(spec.spotName, spec.alternate, spec.solidity, spec.inkType);
    } else if (spec.kind === 'devicen') {
      for (const colorant of spec.colorants) {
        if (colorant.type !== 'spot') continue;
        if (colorant.alternate === undefined) {
          throw new Error(
            `DeviceN spot colourant "${colorant.name}" is missing its alternate definition`,
          );
        }
        // DeviceN spot colorant entries do not carry `inkType` on PrintColorSpec.
        registerRaw(colorant.name, colorant.alternate, colorant.solidity, undefined);
      }
    }
    // none/paper/process/registration kinds are ignored for definitions.
  }
  for (const artwork of input.placedArtworks ?? []) {
    registerRaw(artwork.spotName, artwork.alternate, artwork.solidity, artwork.inkType);
  }
  for (const ink of pagePlacedInks) {
    // PlacedSpotInkInfo carries spotName/alternate/solidity only (no `inkType`).
    registerRaw(ink.spotName, ink.alternate, ink.solidity, undefined);
  }

  // ── 3. Alias chain resolution (with memoization and cycle detection). ─────
  const aliasMemo = new Map<string, string>();

  const resolveName = (name: string): string => {
    const cached = aliasMemo.get(name);
    if (cached !== undefined) return cached;

    const path: string[] = [];
    const visiting = new Set<string>();
    let current = name;
    for (;;) {
      if (visiting.has(current)) {
        const start = path.indexOf(current);
        throw new InkAliasCycleError([...path.slice(start), current]);
      }
      const target = getOwnInkOverride(inks, current)?.aliasTo;
      if (target === undefined || target === '') {
        for (const node of path) aliasMemo.set(node, current);
        aliasMemo.set(current, current);
        return current;
      }
      if (FORBIDDEN_ALIAS_TARGETS.has(target)) {
        throw new Error(
          `Invalid ink alias target "${target}" for ink "${current}": system swatches and PDF reserved colorant names (All/None) cannot be alias targets`,
        );
      }
      validateSpotPlateName(target);
      visiting.add(current);
      path.push(current);
      current = target;
    }
  };

  const aliasMap = new Map<string, string>();
  for (const rawName of rawDefs.keys()) {
    const canonical = resolveName(rawName);
    if (canonical !== rawName) aliasMap.set(rawName, canonical);
  }
  for (const inkName of Object.keys(inks)) {
    if (FORBIDDEN_INK_KEYS.has(inkName)) continue;
    const aliasTo = getOwnInkOverride(inks, inkName)?.aliasTo;
    if (aliasTo === undefined || aliasTo === '') continue;
    const canonical = resolveName(inkName);
    if (canonical !== inkName) aliasMap.set(inkName, canonical);
  }

  // ── 4. Canonical separation definitions (metadata override). ──────────────
  const aliasSourcesByCanonical = new Map<string, string[]>();
  const addAliasSource = (canonical: string, sourceName: string): void => {
    if (sourceName === canonical) return;
    let list = aliasSourcesByCanonical.get(canonical);
    if (list === undefined) {
      list = [];
      aliasSourcesByCanonical.set(canonical, list);
    }
    if (!list.includes(sourceName)) list.push(sourceName);
  };
  for (const raw of orderedRawDefs) {
    const canonical = resolveName(raw.rawName);
    addAliasSource(canonical, raw.rawName);
  }
  for (const inkName of Object.keys(inks)) {
    if (FORBIDDEN_INK_KEYS.has(inkName)) continue;
    const aliasTo = getOwnInkOverride(inks, inkName)?.aliasTo;
    if (aliasTo === undefined || aliasTo === '') continue;
    const canonical = resolveName(inkName);
    addAliasSource(canonical, inkName);
  }

  const resolveCanonicalInkOverride = (
    canonical: string,
  ): {
    solidity: number | undefined;
    inkType: InkType | undefined;
    printingOrder: number | undefined;
  } => {
    const own = getOwnInkOverride(inks, canonical);
    let solidity = own?.solidity;
    let inkType = own?.inkType;
    let printingOrder = own?.printingOrder;
    const aliases = aliasSourcesByCanonical.get(canonical);
    if (aliases !== undefined) {
      for (const aliasName of aliases) {
        const seen = new Set<string>();
        let current: string | undefined = aliasName;
        while (current !== undefined && current !== '' && current !== canonical && !seen.has(current)) {
          seen.add(current);
          const ov = getOwnInkOverride(inks, current);
          if (solidity === undefined && ov?.solidity !== undefined) solidity = ov.solidity;
          if (inkType === undefined && ov?.inkType !== undefined) inkType = ov.inkType;
          if (printingOrder === undefined && ov?.printingOrder !== undefined) {
            printingOrder = ov.printingOrder;
          }
          current = ov?.aliasTo;
        }
        if (solidity !== undefined && inkType !== undefined && printingOrder !== undefined) break;
      }
    }
    return { solidity, inkType, printingOrder };
  };

  const canonicalSeparations = new Map<string, CanonicalSeparationDef>();
  for (const raw of orderedRawDefs) {
    const canonical = resolveName(raw.rawName);
    if (canonicalSeparations.has(canonical)) continue;

    const own = rawDefs.get(canonical);
    const source = own ?? raw;
    const resolvedOv = resolveCanonicalInkOverride(canonical);
    const solidity = resolvedOv.solidity ?? source.solidity;
    const inkType = resolvedOv.inkType ?? source.inkType;

    canonicalSeparations.set(canonical, {
      spotName: canonical,
      alternate: source.alternate,
      ...(solidity !== undefined && { solidity: validateSolidity(solidity, canonical) }),
      ...(inkType !== undefined && { inkType }),
    });
  }

  // ── 5. Process-conversion set. ─────────────────────────────────────────────
  const aliasChainHasConvertToProcess = (rawName: string): boolean => {
    let current = rawName;
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(current)) return false;
      seen.add(current);
      if (getOwnInkOverride(inks, current)?.convertToProcess === true) return true;
      const next = getOwnInkOverride(inks, current)?.aliasTo;
      if (next === undefined || next === '') return false;
      current = next;
    }
  };
  const processConvertedSpots = new Set<string>();
  for (const canonical of canonicalSeparations.keys()) {
    let convert =
      input.spotColorPolicy === 'convert-to-process' ||
      input.inkManager?.allSpotsToProcess === true ||
      getOwnInkOverride(inks, canonical)?.convertToProcess === true;
    if (!convert) {
      for (const rawName of rawDefs.keys()) {
        if (resolveName(rawName) === canonical && aliasChainHasConvertToProcess(rawName)) {
          convert = true;
          break;
        }
      }
    }
    if (convert) processConvertedSpots.add(canonical);
  }

  // ── 6. Shared DeviceN structure resolver (names + hasProcess, no colour). ──
  const collectDeviceNGroups = (
    spec: DeviceNSpec,
  ): { hasProcess: boolean; groups: ResolvedDeviceNSpotGroup[] } => {
    let hasProcess = false;
    const groups: ResolvedDeviceNSpotGroup[] = [];
    const groupByName = new Map<string, ResolvedDeviceNSpotGroup>();

    for (const colorant of spec.colorants) {
      if (colorant.type === 'process') {
        processChannelIndex(colorant.name);
        hasProcess = true;
        continue;
      }
      const canonical = resolveName(colorant.name);
      const def = canonicalSeparations.get(canonical);
      if (def === undefined) {
        throw new Error(
          `Unknown spot colour "${canonical}" in DeviceN: no canonical separation definition exists`,
        );
      }
      if (processConvertedSpots.has(canonical)) {
        hasProcess = true;
        continue;
      }
      const existing = groupByName.get(canonical);
      if (existing !== undefined) {
        existing.tint = TINT_MAX * combineSubtractiveCoverage([
          clampTintPercent(existing.tint) / TINT_MAX,
          clampTintPercent(colorant.tint) / TINT_MAX,
        ]);
      } else {
        const group: ResolvedDeviceNSpotGroup = {
          name: canonical,
          tint: clampTintPercent(colorant.tint),
          alternate: def.alternate,
          ...(def.cmyk !== undefined && { cmyk: def.cmyk }),
          ...(def.solidity !== undefined && { solidity: def.solidity }),
          ...(def.inkType !== undefined && { inkType: def.inkType }),
        };
        groupByName.set(canonical, group);
        groups.push(group);
      }
    }
    return { hasProcess, groups };
  };

  // ── 7. Determine which Lab alternates require CMYK weights. ────────────────
  const deviceNSpecs = pageSpecs.filter((spec): spec is DeviceNSpec => spec.kind === 'devicen');
  const labsNeedingCmyk = new Set<string>();
  for (const spec of deviceNSpecs) {
    const { hasProcess, groups } = collectDeviceNGroups(spec);
    const staysDeviceN = groups.length >= 2 || (groups.length === 1 && hasProcess);
    if (!staysDeviceN) continue;
    for (const group of groups) labsNeedingCmyk.add(group.name);
  }

  // ── 8. Lab → CMYK conversion (single ICC batch, or explicit fallback). ────
  const stdLabNames: string[] = [];
  const fallbackLabNames: string[] = [];

  for (const [name, def] of canonicalSeparations) {
    if (def.alternate.model === 'cmyk') {
      def.cmyk = def.alternate.cmyk;
      continue;
    }
    const needsCmyk =
      processConvertedSpots.has(name) ||
      input.pdfStandard === 'PDFX1A' ||
      labsNeedingCmyk.has(name);
    if (!needsCmyk) continue;
    if (input.inkManager?.useStandardLabValues === false) {
      fallbackLabNames.push(name);
    } else {
      stdLabNames.push(name);
    }
  }

  for (const name of fallbackLabNames) {
    const def = canonicalSeparations.get(name);
    if (def === undefined || def.alternate.model !== 'lab') continue;
    const fallback = def.alternate.fallbackCmyk;
    if (fallback === undefined) {
      throw new Error(
        `Spot colour "${name}" has no fallback CMYK value for useStandardLabValues=false; convert via ICC instead`,
      );
    }
    def.cmyk = fallback;
  }

  if (stdLabNames.length > 0) {
    if (input.outputIntentIccPath === undefined) {
      throw new Error(
        `outputIntentIccPath is required to convert Lab spot colours to CMYK (e.g. "${stdLabNames[0] ?? ''}")`,
      );
    }
    const uniqueLabs: LabColor[] = [];
    const labByKey = new Map<string, LabColor>();
    for (const name of stdLabNames) {
      const def = canonicalSeparations.get(name);
      if (def === undefined || def.alternate.model !== 'lab') continue;
      const lab = def.alternate.lab;
      const key = labKey(lab);
      if (!labByKey.has(key)) {
        labByKey.set(key, lab);
        uniqueLabs.push(lab);
      }
    }
    const converted = await transformLabToCmykWithIcc(uniqueLabs, input.outputIntentIccPath);
    const cmykByKey = new Map<string, CMYKColor>();
    uniqueLabs.forEach((lab, index) => {
      const value = converted[index];
      if (value === undefined) {
        throw new Error('Lab→CMYK conversion returned fewer colours than requested');
      }
      cmykByKey.set(labKey(lab), value);
    });
    for (const name of stdLabNames) {
      const def = canonicalSeparations.get(name);
      if (def === undefined || def.alternate.model !== 'lab') continue;
      const cmyk = cmykByKey.get(labKey(def.alternate.lab));
      if (cmyk === undefined) {
        throw new Error(`Lab→CMYK conversion produced no result for spot colour "${name}"`);
      }
      def.cmyk = cmyk;
    }
  }

  // Replace Lab alternates with CMYK for process-converted / PDF/X-1a spots.
  for (const name of stdLabNames.concat(fallbackLabNames)) {
    const def = canonicalSeparations.get(name);
    if (def === undefined || def.alternate.model !== 'lab') continue;
    if (processConvertedSpots.has(name) || input.pdfStandard === 'PDFX1A') {
      if (def.cmyk === undefined) {
        throw new Error(`Spot colour "${name}" converted to process requires resolved CMYK weights`);
      }
      def.alternate = { model: 'cmyk', cmyk: def.cmyk };
    }
  }

  // ── 9. DeviceN subtractive factor (used by resolveSpec after cmyk is set). ──
  const computeDeviceNFactor = (spec: DeviceNSpec): [number, number, number, number] => {
    const coverages: [number[], number[], number[], number[]] = [[], [], [], []];
    for (const colorant of spec.colorants) {
      if (colorant.type === 'process') {
        const channel = processChannelIndex(colorant.name);
        coverages[channel].push(clampTintPercent(colorant.tint) / TINT_MAX);
        continue;
      }
      const canonical = resolveName(colorant.name);
      if (!processConvertedSpots.has(canonical)) continue;
      const def = canonicalSeparations.get(canonical);
      if (def === undefined) {
        throw new Error(`Unknown spot colour "${canonical}" in DeviceN`);
      }
      const cmyk = def.cmyk;
      if (cmyk === undefined) {
        throw new Error(
          `Spot colour "${canonical}" converted to process requires resolved CMYK weights`,
        );
      }
      const tintFactor = clampTintPercent(colorant.tint) / TINT_MAX;
      coverages[0].push(tintFactor * (cmyk.c / CMYK_BYTE_MAX));
      coverages[1].push(tintFactor * (cmyk.m / CMYK_BYTE_MAX));
      coverages[2].push(tintFactor * (cmyk.y / CMYK_BYTE_MAX));
      coverages[3].push(tintFactor * (cmyk.k / CMYK_BYTE_MAX));
    }
    return [
      combineSubtractiveCoverage(coverages[0]),
      combineSubtractiveCoverage(coverages[1]),
      combineSubtractiveCoverage(coverages[2]),
      combineSubtractiveCoverage(coverages[3]),
    ];
  };

  // ── 10. Mixing hints (solidities + printing order). ───────────────────────
  const solidities: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [name, def] of canonicalSeparations) {
    if (FORBIDDEN_INK_KEYS.has(name)) continue;
    if (processConvertedSpots.has(name)) continue;
    if (def.solidity !== undefined) solidities[name] = def.solidity;
  }

  const hasProcessInAnyDeviceN = deviceNSpecs.some((spec) =>
    spec.colorants.some((c) => {
      if (c.type === 'process') return true;
      const resolvedTarget = aliasMap.get(c.name) ?? c.name;
      return processConvertedSpots.has(resolvedTarget);
    }),
  );

  const spotNames = [...canonicalSeparations.keys()].filter(
    (name) => !processConvertedSpots.has(name),
  );
  const orderedSpots: string[] = [];
  const unorderedSpots: string[] = [];
  for (const name of spotNames) {
    const order = resolveCanonicalInkOverride(name).printingOrder;
    if (typeof order === 'number' && Number.isFinite(order)) orderedSpots.push(name);
    else unorderedSpots.push(name);
  }

  const printingOrder: string[] = [];
  if (orderedSpots.length > 0 || Object.keys(solidities).length > 0) {
    const orderSeen = new Set<string>();
    if (hasProcessInAnyDeviceN) {
      for (const name of PROCESS_COLORANT_ORDER) {
        printingOrder.push(name);
        orderSeen.add(name);
      }
    }
    orderedSpots.sort(
      (a, b) =>
        (resolveCanonicalInkOverride(a).printingOrder ?? 0) -
        (resolveCanonicalInkOverride(b).printingOrder ?? 0),
    );
    for (const name of [...orderedSpots, ...unorderedSpots]) {
      if (!orderSeen.has(name)) {
        printingOrder.push(name);
        orderSeen.add(name);
      }
    }
  }

  // ── 11. Pure synchronous spec resolver. ───────────────────────────────────
  const buildOverprintFields = (
    overprint: boolean | undefined,
    explicitMode: 0 | 1 | undefined,
  ): { overprint?: boolean; overprintMode?: 0 | 1 } => {
    if (overprint === undefined) return {};
    const overprintMode =
      explicitMode ?? (overprint ? (input.inkManager?.defaultOverprintMode ?? DEFAULT_OVERPRINT_MODE) : undefined);
    return { overprint, ...(overprintMode !== undefined && { overprintMode }) };
  };

  const resolveSpec = (spec: PrintColorSpec): ResolvedPdfColor => {
    switch (spec.kind) {
      case 'none':
        return { kind: 'none' };
      case 'paper':
        return { kind: 'paper' };
      case 'process':
        return { kind: 'cmyk', cmyk: spec.cmyk, ...buildOverprintFields(spec.overprint, spec.overprintMode) };
      case 'registration':
        return {
          kind: 'registration',
          tint: clampTintPercent(spec.tint),
          ...buildOverprintFields(spec.overprint, spec.overprintMode),
        };
      case 'spot': {
        const canonical = resolveName(spec.spotName);
        const def = canonicalSeparations.get(canonical);
        if (def === undefined) {
          throw new Error(`Unknown spot colour "${spec.spotName}": no canonical separation definition exists`);
        }
        const overprintFields = buildOverprintFields(spec.overprint, spec.overprintMode);
        if (processConvertedSpots.has(canonical)) {
          if (def.cmyk === undefined) {
            throw new Error(`Spot colour "${canonical}" converted to process requires resolved CMYK weights`);
          }
          const tintFactor = clampTintPercent(spec.tint) / TINT_MAX;
          return {
            kind: 'cmyk',
            cmyk: {
              c: def.cmyk.c * tintFactor,
              m: def.cmyk.m * tintFactor,
              y: def.cmyk.y * tintFactor,
              k: def.cmyk.k * tintFactor,
            },
            ...overprintFields,
          };
        }
        return {
          kind: 'separation',
          spotName: canonical,
          tint: clampTintPercent(spec.tint),
          alternate: def.alternate,
          ...(def.solidity !== undefined && { solidity: def.solidity }),
          ...(def.inkType !== undefined && { inkType: def.inkType }),
          ...overprintFields,
        };
      }
      case 'devicen': {
        const { hasProcess, groups } = collectDeviceNGroups(spec);
        const overprintFields = buildOverprintFields(spec.overprint, spec.overprintMode);

        if (groups.length === 0) {
          const coverage = computeDeviceNFactor(spec);
          return {
            kind: 'cmyk',
            cmyk: {
              c: CMYK_BYTE_MAX * coverage[0],
              m: CMYK_BYTE_MAX * coverage[1],
              y: CMYK_BYTE_MAX * coverage[2],
              k: CMYK_BYTE_MAX * coverage[3],
            },
            ...overprintFields,
          };
        }

        if (groups.length === 1 && !hasProcess) {
          const group = groups[0];
          if (group === undefined) {
            throw new Error('DeviceN reduction produced an unexpected empty spot group');
          }
          return {
            kind: 'separation',
            spotName: group.name,
            tint: group.tint,
            alternate: group.alternate,
            ...(group.solidity !== undefined && { solidity: group.solidity }),
            ...(group.inkType !== undefined && { inkType: group.inkType }),
            ...overprintFields,
          };
        }

        const coverage = computeDeviceNFactor(spec);
        const colorants: NonNullable<Extract<ResolvedPdfColor, { kind: 'devicen' }>['colorants']> = [];
        const seenNames = new Set<string>();
        if (hasProcess) {
          for (const name of PROCESS_COLORANT_ORDER) {
            const channel = processChannelIndex(name);
            colorants.push({ name, type: 'process', tint: TINT_MAX * coverage[channel] });
            seenNames.add(name);
          }
        }
        for (const group of groups) {
          if (seenNames.has(group.name)) {
            throw new Error(
              `DeviceN colourant name collision: spot colour "${group.name}" clashes with a process colourant`,
            );
          }
          seenNames.add(group.name);
          colorants.push({
            name: group.name,
            type: 'spot',
            tint: group.tint,
            alternate: group.alternate,
            ...(group.cmyk !== undefined && { cmyk: group.cmyk }),
            ...(group.solidity !== undefined && { solidity: group.solidity }),
            ...(group.inkType !== undefined && { inkType: group.inkType }),
          });
        }
        return { kind: 'devicen', colorants, ...overprintFields };
      }
    }
  };

  return {
    canonicalSeparations,
    aliasMap,
    processConvertedSpots,
    printingOrder,
    solidities,
    resolveSpec,
  };
};
