/**
 * DTP external artwork spot-colour rewriter (WU-SC03-06).
 *
 * Mutates a Ghostscript-normalized artwork `PDFDocument` in place so its
 * `/Separation` and `/DeviceN` colour spaces match the document-wide
 * {@link ResolvedInkPlan}: conflicting same-name definitions are canonicalized
 * (`R-CS-SPOT-CONSISTENCY`), Ink Manager aliases are remapped, individual
 * `convertToProcess` spots are flattened to `DeviceCMYK` (with exact content
 * and image sample rewriting), and `/MixingHints` `/PrintingOrder`/`/Solidities`
 * are set to the plan's global values.
 *
 * Fail-fast: throws an {@link Error} on unsupported transformations without
 * silently corrupting output; callers must discard the `PDFDocument` instance
 * if an error is thrown.
 *
 * @module document-pdf/ink-plan/artwork-spot-rewriter
 */

import { deflateSync } from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import {
  PDF_PROCESS_COLORANT_NAMES,
  type CMYKColor,
  type LabColor,
  type SpotAlternateSpec,
} from '@publix/core';
import {
  createPdfColorSpaceFactory,
  encodePdfSpotName,
  transformLabToCmykWithIcc,
  type PdfColorSpaceFactory,
  type PdfDeviceNColorantDefinition,
  type PdfSeparationDefinition,
} from '@publix/imaging';
import { readContentOperations } from '../pdf-content-reader.js';
import type { ContentOperand, ContentOperation } from '../pdf-content-reader.js';
import { decodePdfRawStreamBounded } from '../pdfx4/pdf-stream-decode.js';
import { runWithIccProfilePath } from './icc-profile-temp.js';
import type { CanonicalSeparationDef, ResolvedInkPlan } from './resolve-ink-plan.js';

/* ------------------------------------------------------------------ */
/* Public API                                                           */
/* ------------------------------------------------------------------ */

/** Options accepted by {@link rewriteArtworkSpots}. */
export type ArtworkSpotRewriteOptions = {
  /**
   * Target profile. `pdfx4` keeps Lab `/Separation` alternates; `pdfx1a` forces
   * `DeviceCMYK` alternates (the plan canonical defs are already converted).
   *
   * @default 'pdfx4'
   */
  profile?: 'pdfx4' | 'pdfx1a';
  /**
   * OutputIntent ICC bytes used only if a rebuilt `/DeviceN` (or a
   * `pdfx1a`-forced Lab alternate) needs Lab→CMYK weights missing from the plan.
   */
  outputIntentIccProfile?: Uint8Array;
};

/** Result of {@link rewriteArtworkSpots}. */
export type ArtworkSpotRewriteResult = {
  /** True when the artwork document was mutated. */
  changed: boolean;
};

/* ------------------------------------------------------------------ */
/* Internal constants                                                   */
/* ------------------------------------------------------------------ */

import { PROCESS_COLORANT_CHANNELS, PROCESS_COLORANT_ORDER } from './process-colorants.js';

/** Number of DeviceCMYK channels. */
const CMYK_CHANNELS = 4;

/** Default image BitsPerComponent when absent. */
const DEFAULT_BPC = 8;

/** Number of bytes per sample for 16-bit big-endian samples. */
const BPC_16_BYTES = 2;

/** Maximum fractional digits emitted when expanding scientific-notation content operands. */
const CONTENT_NUMBER_MAX_DECIMALS = 10;

/* ------------------------------------------------------------------ */
/* Content-stream serializer (faithful round-trip)                     */
/* ------------------------------------------------------------------ */

/**
 * Formats a finite content-stream number with bounded decimal precision and no
 * scientific notation (which the content reader rejects).
 *
 * @param value - Finite numeric operand.
 * @returns Decimal literal that round-trips through {@link readContentOperations}.
 * @throws {Error} When the value is not finite.
 */
export const formatContentNumber = (value: number): string => {
  if (!Number.isFinite(value)) {
    throw new Error('artworkSpotRewriter: non-finite number in content stream');
  }
  if (Object.is(value, -0) || value === 0) return '0';
  if (Number.isInteger(value)) return String(value);
  const str = String(value);
  if (!str.includes('e') && !str.includes('E')) {
    const dot = str.indexOf('.');
    if (dot === -1 || str.length - dot - 1 <= CONTENT_NUMBER_MAX_DECIMALS) {
      return str;
    }
  }
  let fixed = value.toFixed(CONTENT_NUMBER_MAX_DECIMALS);
  fixed = fixed.replace(/0+$/, '');
  if (fixed.endsWith('.')) fixed = fixed.slice(0, -1);
  return fixed === '-0' ? '0' : fixed;
};

/**
 * Encodes a decoded name into a raw PDF name token (no leading slash).
 *
 * @param value - Decoded name text.
 * @param raw - Optional original raw escaped name text.
 * @returns Raw name token text.
 * @throws This function does not throw.
 */
const nameToken = (value: string, raw: string | undefined): string =>
  raw ?? encodePdfSpotName(value);

/**
 * Serializes one content operand.
 *
 * @param operand - Operand to serialize.
 * @returns PDF syntax fragment for the operand.
 * @throws {Error} On a non-finite number or an unknown operand kind.
 */
const serializeOperand = (operand: ContentOperand): string => {
  switch (operand.kind) {
    case 'number':
      return formatContentNumber(operand.value);
    case 'name':
      return `/${nameToken(operand.value, operand.raw)}`;
    case 'string':
      return `<${operand.bytes.toString('hex')}>`;
    case 'boolean':
      return operand.value ? 'true' : 'false';
    case 'null':
      return 'null';
    case 'array':
      return `[${operand.items.map(serializeOperand).join(' ')}]`;
    case 'dict': {
      const entries = [...operand.entries].map(([key, value]) => {
        const rawKey = operand.rawKeys?.get(key) ?? encodePdfSpotName(key);
        return `/${rawKey} ${serializeOperand(value)}`;
      });
      return `<<${entries.join(' ')}>>`;
    }
  }
};

/**
 * Serializes a parsed content operation list back into PDF content-stream bytes.
 *
 * Literal strings are normalized to hex strings; names keep their original raw
 * escapes when present; inline image binary payloads are preserved verbatim.
 *
 * @param operations - Parsed content operations.
 * @returns Content-stream bytes parseable by {@link readContentOperations}.
 * @throws {Error} On a non-finite number operand.
 */
const serializeContentOperations = (operations: readonly ContentOperation[]): Buffer => {
  const chunks: Buffer[] = [];
  for (const op of operations) {
    if (op.kind === 'operator') {
      const tokens = op.operands.map(serializeOperand);
      tokens.push(op.name);
      chunks.push(Buffer.from(`${tokens.join(' ')}\n`, 'latin1'));
      continue;
    }
    const entries = [...op.dict].map(([key, value]) => {
      const rawKey = op.rawKeys?.get(key) ?? encodePdfSpotName(key);
      return `/${rawKey} ${serializeOperand(value)}`;
    });
    chunks.push(Buffer.from(`BI ${entries.join(' ')} ID `, 'latin1'));
    chunks.push(op.data);
    chunks.push(Buffer.from('\nEI\n', 'latin1'));
  }
  return Buffer.concat(chunks);
};

/* ------------------------------------------------------------------ */
/* Content-stream colour rewrite                                        */
/* ------------------------------------------------------------------ */

/** Per-resource-key rewrite descriptor applied to `cs`/`CS` + `scn`/`SCN` operators. */
type ContentColorRewrite =
  | {
      kind: 'to-process';
      signature: string;
      channels: number;
      toCmyk: (tints: number[]) => [number, number, number, number];
    }
  | { kind: 'devicen'; signature: string; toOperands: (tints: number[]) => number[] };

/** Colour rewrite scope: decoded resource key → rewrite descriptor. */
type ColorRewriteScope = Map<string, ContentColorRewrite>;

/**
 * Extracts numeric tint operands (0..1) from a `scn`/`SCN` operand list.
 *
 * @param operands - Operator operands.
 * @returns Finite tint values in operand order.
 * @throws {Error} When any operand is not a number.
 */
const readTints = (operands: readonly ContentOperand[]): number[] =>
  operands.map((operand) => {
    if (operand.kind !== 'number') {
      throw new Error('artworkSpotRewriter: scn/SCN operand must be numeric');
    }
    return operand.value;
  });

/** A fill/stroke colour-space state entry. */
type ColorState = {
  fill: ContentColorRewrite | null;
  stroke: ContentColorRewrite | null;
};

const INITIAL_COLOR_STATE: ColorState = { fill: null, stroke: null };

/**
 * Rewrites `cs`/`CS`/`scn`/`SCN` operators that select a converted or rebuilt
 * colour space, tracking fill/stroke colour state across `q`/`Q` and device
 * colour operators (`g`/`rg`/`k` reset fill; `G`/`RG`/`K` reset stroke).
 *
 * Inline images whose `/CS` references a rewritten resource (channel-count
 * change) and inline `cs`/`CS` spot-colour arrays are rejected explicitly
 * rather than silently re-encoded.
 *
 * @param operations - Parsed content operations.
 * @param scope - Resource-key → rewrite map for the enclosing `/Resources` scope.
 * @returns Rewritten operations plus a `changed` flag.
 * @throws {Error} On inline spot-colour spaces that cannot be rewritten safely.
 */
const rewriteContentOperations = (
  operations: readonly ContentOperation[],
  scope: ColorRewriteScope,
): { operations: ContentOperation[]; changed: boolean } => {
  let changed = false;
  let state: ColorState = { ...INITIAL_COLOR_STATE };
  const stack: ColorState[] = [];
  const out: ContentOperation[] = [];

  for (const op of operations) {
    if (op.kind === 'inlineImage') {
      const csOp = op.dict.get('CS') ?? op.dict.get('ColorSpace');
      if (csOp?.kind === 'name' && scope.get(csOp.value) !== undefined) {
        throw new Error(
          'artworkSpotRewriter: inline image references a spot colour space whose channel count changes; cannot re-encode inline image samples',
        );
      }
      if (csOp?.kind === 'array') {
        const head = csOp.items[0];
        if (head?.kind === 'name' && (head.value === 'Separation' || head.value === 'DeviceN')) {
          throw new Error(
            'artworkSpotRewriter: inline image with an inline /Separation or /DeviceN colour space is not supported',
          );
        }
      }
      out.push(op);
      continue;
    }

    const { name, operands } = op;

    if (name === 'q') {
      stack.push(state);
      state = { ...state };
      out.push(op);
      continue;
    }
    if (name === 'Q') {
      state = stack.pop() ?? { ...INITIAL_COLOR_STATE };
      out.push(op);
      continue;
    }

    if (name === 'cs' || name === 'CS') {
      const target = name === 'cs' ? 'fill' : 'stroke';
      const operand = operands[0];
      if (operand?.kind === 'name') {
        const rewrite = scope.get(operand.value);
        if (rewrite !== undefined) {
          if (rewrite.kind === 'to-process') {
            // ISO 32000-1 §8.6.8 Table 74: cs/CS selects the initial colour of
            // the new colour space. Separation/DeviceN initial colour is all
            // components 1.0 (100% tint), so emit k/K immediately; subsequent
            // scn/SCN operators still map to k/K while this state is active.
            const initialTints = Array.from({ length: rewrite.channels }, () => 1);
            const cmyk = rewrite.toCmyk(initialTints);
            out.push({
              kind: 'operator',
              name: name === 'cs' ? 'k' : 'K',
              operands: cmyk.map((value) => ({ kind: 'number', value })),
            });
            state = { ...state, [target]: rewrite };
            changed = true;
            continue;
          }
          state = { ...state, [target]: rewrite };
          out.push(op);
          continue;
        }
        state = { ...state, [target]: null };
        out.push(op);
        continue;
      }
      if (operand?.kind === 'array') {
        const head = operand.items[0];
        if (head?.kind === 'name' && (head.value === 'Separation' || head.value === 'DeviceN')) {
          throw new Error(
            'artworkSpotRewriter: inline /Separation or /DeviceN colour-space array in content stream is not supported',
          );
        }
      }
      state = { ...state, [target]: null };
      out.push(op);
      continue;
    }

    if (name === 'sc' || name === 'SC') {
      const rewrite = name === 'sc' ? state.fill : state.stroke;
      if (rewrite !== null) {
        throw new Error(
          'artworkSpotRewriter: sc/SC is not valid for a rewritten Separation/DeviceN colour space; use scn/SCN',
        );
      }
      out.push(op);
      continue;
    }

    if (name === 'scn' || name === 'SCN') {
      const rewrite = name === 'scn' ? state.fill : state.stroke;
      if (rewrite !== null) {
        const tints = readTints(operands);
        if (rewrite.kind === 'to-process') {
          const cmyk = rewrite.toCmyk(tints);
          out.push({
            kind: 'operator',
            name: name === 'scn' ? 'k' : 'K',
            operands: cmyk.map((value) => ({ kind: 'number', value })),
          });
        } else {
          const mapped = rewrite.toOperands(tints);
          out.push({
            kind: 'operator',
            name,
            operands: mapped.map((value) => ({ kind: 'number', value })),
          });
        }
        changed = true;
        continue;
      }
      out.push(op);
      continue;
    }

    if (name === 'g' || name === 'rg' || name === 'k') {
      state = { ...state, fill: null };
      out.push(op);
      continue;
    }
    if (name === 'G' || name === 'RG' || name === 'K') {
      state = { ...state, stroke: null };
      out.push(op);
      continue;
    }

    out.push(op);
  }

  return { operations: out, changed };
};

/* ------------------------------------------------------------------ */
/* Object traversal helpers                                             */
/* ------------------------------------------------------------------ */

/**
 * Dereferences an indirect `PDFRef` chain with cycle protection.
 *
 * @param doc - Owning document.
 * @param raw - Direct object or indirect reference.
 * @returns Resolved object, or `undefined` when the chain cycles.
 * @throws This function does not throw.
 */
const deref = (doc: PDFDocument, raw: unknown): unknown => {
  let current: unknown = raw;
  const seen = new Set<string>();
  while (current instanceof PDFRef) {
    const key = current.toString();
    if (seen.has(key)) return undefined;
    seen.add(key);
    current = doc.context.lookup(current);
  }
  return current;
};

/**
 * Structural equality for shallow PDF value trees (names, numbers, arrays,
 * dictionaries, and indirect references), used to avoid marking already-
 * canonical separation image color spaces as changed.
 *
 * @param docA - Owning document for the first value.
 * @param left - First value.
 * @param right - Second value.
 * @param docB - Owning document for the second value (defaults to `docA`).
 * @returns True when both values serialize equivalent structure.
 * @throws This function does not throw.
 */
export const pdfValuesEqual = (
  docA: PDFDocument,
  left: unknown,
  right: unknown,
  docB: PDFDocument = docA,
): boolean => {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  const a = deref(docA, left);
  const b = deref(docB, right);
  if (a === undefined || b === undefined) return false;
  if (a === b) return true;
  if (a instanceof PDFName && b instanceof PDFName) return a.decodeText() === b.decodeText();
  if (a instanceof PDFNumber && b instanceof PDFNumber) return a.asNumber() === b.asNumber();
  if (a instanceof PDFArray && b instanceof PDFArray) {
    if (a.size() !== b.size()) return false;
    for (let i = 0; i < a.size(); i += 1) {
      if (!pdfValuesEqual(docA, a.lookup(i), b.lookup(i), docB)) return false;
    }
    return true;
  }
  if (a instanceof PDFDict && b instanceof PDFDict) {
    if (a.keys().length !== b.keys().length) return false;
    for (const key of a.keys()) {
      if (!b.has(key)) return false;
      if (!pdfValuesEqual(docA, a.get(key), b.get(key), docB)) return false;
    }
    return true;
  }
  if (a instanceof PDFRawStream && b instanceof PDFRawStream) {
    if (!pdfValuesEqual(docA, a.dict, b.dict, docB)) return false;
    try {
      const lb = decodePdfRawStreamBounded(a);
      const rb = decodePdfRawStreamBounded(b);
      if (lb.length !== rb.length) return false;
      for (let i = 0; i < lb.length; i += 1) {
        if (lb[i] !== rb[i]) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
};

/**
 * Parses a `/Separation` colour-space array and returns its decoded spot name.
 *
 * @param array - Colour-space array to inspect.
 * @returns Decoded `/Separation` name, or `null` when not a `/Separation` array.
 * @throws This function does not throw.
 */
const parseSeparationArray = (array: PDFArray): { name: string } | null => {
  if (array.size() < 2) return null;
  const head = array.lookup(0);
  if (!(head instanceof PDFName) || head.decodeText() !== 'Separation') return null;
  const name = array.lookup(1);
  if (!(name instanceof PDFName)) return null;
  return { name: name.decodeText() };
};

/**
 * Parses a `/DeviceN` colour-space array and returns its decoded colourant names.
 *
 * @param array - Colour-space array to inspect.
 * @returns Decoded `/DeviceN` colourant names, or `null` when not a `/DeviceN` array.
 * @throws This function does not throw.
 */
const parseDeviceNArray = (array: PDFArray): { names: string[] } | null => {
  if (array.size() < 2) return null;
  const head = array.lookup(0);
  if (!(head instanceof PDFName) || head.decodeText() !== 'DeviceN') return null;
  const namesArr = array.lookup(1);
  if (!(namesArr instanceof PDFArray)) return null;
  const names: string[] = [];
  for (let i = 0; i < namesArr.size(); i += 1) {
    const name = namesArr.lookup(i);
    if (!(name instanceof PDFName)) return null;
    names.push(name.decodeText());
  }
  return { names };
};

/**
 * Replaces a stream's payload with FlateDecode-encoded bytes by re-assigning
 * the stream object at its indirect reference (pdf-lib exposes `contents` as
 * read-only, so the object is swapped instead of mutated).
 *
 * @param doc - Owning document.
 * @param ref - Indirect reference of the stream.
 * @param stream - Current stream object (its dictionary is reused).
 * @param contents - New encoded stream payload.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const replaceStreamContents = (
  doc: PDFDocument,
  ref: PDFRef,
  stream: PDFRawStream,
  contents: Uint8Array,
): void => {
  stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  stream.dict.delete(PDFName.of('DecodeParms'));
  doc.context.assign(ref, PDFRawStream.of(stream.dict, contents));
};

/* ------------------------------------------------------------------ */
/* Lab → CMYK resolution                                                */
/* ------------------------------------------------------------------ */

/** Batched, cached Lab→CMYK resolver backed by a temporary ICC file path. */
type LabResolver = {
  prefetch: (lab: LabColor) => void;
  getSync: (lab: LabColor) => CMYKColor | undefined;
  flush: () => Promise<void>;
  resolve: (lab: LabColor, spotName: string) => Promise<CMYKColor>;
};

/**
 * Creates a Lab→CMYK resolver that batches uncached conversions through one
 * ImageMagick ICC call (via {@link transformLabToCmykWithIcc}).
 *
 * @param iccPath - Temporary OutputIntent ICC file path, or `undefined`.
 * @returns A resolver with `resolve` and `flush` methods.
 * @throws This function does not throw (errors surface on `flush`/`resolve`).
 */
const createLabResolver = (iccPath: string | undefined): LabResolver => {
  const cache = new Map<string, CMYKColor>();
  const pending = new Map<string, LabColor>();

  const flush = async (): Promise<void> => {
    if (pending.size === 0) return;
    if (iccPath === undefined) {
      throw new Error(
        'artworkSpotRewriter: Lab spot colour requires an OutputIntent ICC profile to resolve exact CMYK weights',
      );
    }
    const entries = [...pending.entries()];
    const labs = entries.map(([, lab]) => lab);
    const converted = await transformLabToCmykWithIcc(labs, iccPath);
    entries.forEach(([key], index) => {
      const value = converted[index];
      if (value === undefined) {
        throw new Error('artworkSpotRewriter: Lab→CMYK conversion returned fewer colours than requested');
      }
      cache.set(key, value);
    });
    pending.clear();
  };

  const prefetch = (lab: LabColor): void => {
    const key = `${lab.l}|${lab.a}|${lab.b}`;
    if (!cache.has(key) && !pending.has(key)) pending.set(key, lab);
  };

  const getSync = (lab: LabColor): CMYKColor | undefined =>
    cache.get(`${lab.l}|${lab.a}|${lab.b}`);

  const resolve = async (lab: LabColor, spotName: string): Promise<CMYKColor> => {
    const key = `${lab.l}|${lab.a}|${lab.b}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    if (iccPath === undefined) {
      throw new Error(
        `artworkSpotRewriter: Lab spot colour "${spotName}" requires an OutputIntent ICC profile to resolve exact CMYK weights`,
      );
    }
    pending.set(key, lab);
    await flush();
    const result = cache.get(key);
    if (result === undefined) {
      throw new Error(`artworkSpotRewriter: failed to resolve Lab→CMYK for spot colour "${spotName}"`);
    }
    return result;
  };

  return { prefetch, getSync, flush, resolve };
};

/* ------------------------------------------------------------------ */
/* Rewrite state                                                        */
/* ------------------------------------------------------------------ */

/** Factory options stored so readonly scratch comparisons can mirror them. */
type ArtworkFactoryOptions = {
  printingOrder: readonly string[];
  solidities: Readonly<Record<string, number>>;
  profile: 'pdfx4' | 'pdfx1a';
};

/** Shared mutable state for one {@link rewriteArtworkSpots} invocation. */
type RewriteState = {
  doc: PDFDocument;
  inkPlan: ResolvedInkPlan;
  profile: 'pdfx4' | 'pdfx1a';
  factoryOptions: ArtworkFactoryOptions;
  factory: PdfColorSpaceFactory;
  labResolver: LabResolver;
  changed: boolean;
  visitedImageRefs: Set<string>;
  visitedStreamRefs: Set<string>;
  inheritedStreams: Map<PDFRef, { source: PDFRawStream; variants: Map<string, PDFRef> }>;
  resourceScopes: WeakMap<PDFDict, ColorRewriteScope>;
};

/**
 * Resolves the exact CMYK weights for a canonical separation, converting a Lab
 * alternate through the OutputIntent ICC when the plan has no cached `cmyk`.
 *
 * @param def - Canonical separation definition.
 * @param spotName - Canonical spot name (diagnostics).
 * @param state - Active rewrite state.
 * @returns Exact CMYK weights (0–255 byte scale).
 * @throws {Error} When a Lab alternate has no ICC profile or conversion fails.
 */
const resolveCmyk = async (
  def: CanonicalSeparationDef,
  spotName: string,
  state: RewriteState,
): Promise<CMYKColor> => {
  if (def.cmyk !== undefined) return def.cmyk;
  if (def.alternate.model === 'cmyk') return def.alternate.cmyk;
  const cached = state.labResolver.getSync(def.alternate.lab);
  if (cached !== undefined) return cached;
  return state.labResolver.resolve(def.alternate.lab, spotName);
};

/**
 * Adds all Lab canonical separations that the second rewrite pass will need
 * to the resolver's pending batch.
 *
 * @param state - Active rewrite state.
 * @param name - Raw `/Separation` or `/DeviceN` colourant name.
 * @param force - True for DeviceN rebuilds or process conversion where CMYK
 *   weights are always resolved.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const prefetchSeparationLab = (
  state: RewriteState,
  name: string,
  force: boolean,
): void => {
  if (PDF_PROCESS_COLORANT_NAMES.has(name)) return;
  const canonical = state.inkPlan.aliasMap.get(name) ?? name;
  const def = state.inkPlan.canonicalSeparations.get(canonical);
  if (def === undefined || def.alternate.model !== 'lab' || def.cmyk !== undefined) return;
  if (force || state.profile === 'pdfx1a' || state.inkPlan.processConvertedSpots.has(canonical)) {
    state.labResolver.prefetch(def.alternate.lab);
  }
};

/**
 * Prefetches needed Lab colours from a colour-space array.
 *
 * @param state - Active rewrite state.
 * @param array - Colour-space array.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const prefetchColorSpaceArray = (state: RewriteState, array: PDFArray): void => {
  const separation = parseSeparationArray(array);
  if (separation !== null) {
    prefetchSeparationLab(state, separation.name, false);
    return;
  }
  const devicen = parseDeviceNArray(array);
  if (devicen !== null) {
    for (const name of devicen.names) prefetchSeparationLab(state, name, true);
  }
};

/**
 * Read-only pre-scan traversing every page resource graph (Form/Pattern
 * recursion cycle-safe) to collect Lab colours for one ICC batch.
 *
 * @param state - Active rewrite state.
 * @param resources - Resources dictionary to scan.
 * @param visitedStreams - Visited Form/Pattern references.
 * @param visitedImages - Visited Image XObject references.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const preScanResources = (
  state: RewriteState,
  resources: PDFDict,
  visitedStreams: Set<string>,
  visitedImages: Set<string>,
): void => {
  const scanColorSpaceValue = (rawValue: unknown): void => {
    const value = deref(state.doc, rawValue);
    if (value instanceof PDFArray) prefetchColorSpaceArray(state, value);
  };
  const scanShading = (shadingDict: PDFDict): void => {
    const csRaw = shadingDict.get(PDFName.of('ColorSpace'));
    if (csRaw !== undefined) scanColorSpaceValue(csRaw);
  };

  const colorSpaces = resources.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
  if (colorSpaces !== undefined) {
    for (const [, rawValue] of colorSpaces.entries()) scanColorSpaceValue(rawValue);
  }
  const xObjects = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (xObjects !== undefined) {
    for (const [, rawValue] of xObjects.entries()) {
      const xObject = deref(state.doc, rawValue);
      if (!(xObject instanceof PDFRawStream)) continue;
      const subtype = xObject.dict.lookup(PDFName.of('Subtype'));
      if (subtype === PDFName.of('Image')) {
        if (rawValue instanceof PDFRef) {
          const refKey = rawValue.toString();
          if (visitedImages.has(refKey)) continue;
          visitedImages.add(refKey);
        }
        const csRaw = xObject.dict.get(PDFName.of('ColorSpace'));
        if (csRaw !== undefined) scanColorSpaceValue(csRaw);
        continue;
      }
      if (subtype === PDFName.of('Form')) {
        if (rawValue instanceof PDFRef) {
          const refKey = rawValue.toString();
          if (visitedStreams.has(refKey)) continue;
          visitedStreams.add(refKey);
        }
        const childResources = xObject.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (childResources !== undefined) preScanResources(state, childResources, visitedStreams, visitedImages);
      }
    }
  }
  const patterns = resources.lookupMaybe(PDFName.of('Pattern'), PDFDict);
  if (patterns !== undefined) {
    for (const [, rawValue] of patterns.entries()) {
      const pattern = deref(state.doc, rawValue);
      if (pattern instanceof PDFRawStream) {
        if (rawValue instanceof PDFRef) {
          const refKey = rawValue.toString();
          if (visitedStreams.has(refKey)) continue;
          visitedStreams.add(refKey);
        }
        const childResources = pattern.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
        if (childResources !== undefined) preScanResources(state, childResources, visitedStreams, visitedImages);
      } else if (pattern instanceof PDFDict) {
        const shading = deref(state.doc, pattern.get(PDFName.of('Shading')));
        if (shading instanceof PDFRawStream) scanShading(shading.dict);
        else if (shading instanceof PDFDict) scanShading(shading);
      }
    }
  }
  const shadings = resources.lookupMaybe(PDFName.of('Shading'), PDFDict);
  if (shadings !== undefined) {
    for (const rawValue of shadings.values()) {
      const shading = deref(state.doc, rawValue);
      if (shading instanceof PDFRawStream) scanShading(shading.dict);
      else if (shading instanceof PDFDict) scanShading(shading);
    }
  }
  const extGStates = resources.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
  if (extGStates !== undefined) {
    for (const rawValue of extGStates.values()) {
      const gs = deref(state.doc, rawValue);
      if (!(gs instanceof PDFDict)) continue;
      const smask = deref(state.doc, gs.get(PDFName.of('SMask')));
      if (!(smask instanceof PDFDict)) continue;
      const gRaw = smask.get(PDFName.of('G'));
      if (gRaw === undefined) continue;
      const group = deref(state.doc, gRaw);
      if (!(group instanceof PDFRawStream)) continue;
      if (gRaw instanceof PDFRef) {
        const refKey = gRaw.toString();
        if (visitedStreams.has(refKey)) continue;
        visitedStreams.add(refKey);
      }
      const groupResources = group.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      if (groupResources !== undefined) preScanResources(state, groupResources, visitedStreams, visitedImages);
    }
  }
};

/**
 * Read-only pre-scan for page annotation appearance streams (`/AP /N|/R|/D`,
 * including nested appearance-state dictionaries and `/SMask /G` groups).
 *
 * @param state - Active rewrite state.
 * @param page - Page whose `/Annots` are scanned.
 * @param visitedStreams - Visited Form/Pattern references.
 * @param visitedImages - Visited Image XObject references.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const preScanAnnotations = (
  state: RewriteState,
  page: ReturnType<PDFDocument['getPages']>[number],
  visitedStreams: Set<string>,
  visitedImages: Set<string>,
): void => {
  const annots = deref(state.doc, page.node.get(PDFName.of('Annots')));
  if (!(annots instanceof PDFArray)) return;
  const scanAppearanceValue = (value: unknown): void => {
    const resolved = deref(state.doc, value);
    if (resolved instanceof PDFRawStream) {
      const ref = value instanceof PDFRef ? value : undefined;
      if (ref !== undefined) {
        const refKey = ref.toString();
        if (visitedStreams.has(refKey)) return;
        visitedStreams.add(refKey);
      }
      const childResources = resolved.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      if (childResources !== undefined) preScanResources(state, childResources, visitedStreams, visitedImages);
      return;
    }
    if (resolved instanceof PDFDict) {
      for (const child of resolved.values()) scanAppearanceValue(child);
    }
  };
  for (let i = 0; i < annots.size(); i += 1) {
    const annot = deref(state.doc, annots.get(i));
    if (!(annot instanceof PDFDict)) continue;
    const ap = deref(state.doc, annot.get(PDFName.of('AP')));
    if (!(ap instanceof PDFDict)) continue;
    for (const key of ['N', 'R', 'D'] as const) {
      const entry = ap.get(PDFName.of(key));
      if (entry !== undefined) scanAppearanceValue(entry);
    }
  }
};

/**
 * Read-only canonical Separation equality check in an isolated scratch document
 * so callers avoid registering orphan refs in state.doc/state.factory.
 */
const isCanonicalSeparationEqual = async (
  state: RewriteState,
  array: PDFArray,
  def: CanonicalSeparationDef,
  canonical: string,
): Promise<boolean> => {
  let scratchAlternate: SpotAlternateSpec = def.alternate;
  if (state.profile === 'pdfx1a' && scratchAlternate.model === 'lab') {
    const cmyk = await resolveCmyk(def, canonical, state);
    scratchAlternate = { model: 'cmyk', cmyk };
  }
  const scratchDoc = await PDFDocument.create();
  const scratchFactory = createPdfColorSpaceFactory(scratchDoc, state.factoryOptions);
  const scratchRef = scratchFactory.getSeparationRef({
    spotName: canonical,
    alternate: scratchAlternate,
    ...(def.solidity !== undefined && { solidity: def.solidity }),
    ...(def.inkType !== undefined && { inkType: def.inkType }),
  });
  const scratchArray = deref(scratchDoc, scratchRef);
  return scratchArray instanceof PDFArray &&
    pdfValuesEqual(state.doc, array, scratchArray, scratchDoc);
};

/**
 * Builds (and caches) the canonical `/Separation` colour-space ref for a spot.
 *
 * For `pdfx1a`, a Lab alternate is forced to `DeviceCMYK` using resolved weights.
 *
 * @param def - Canonical separation definition.
 * @param spotName - Canonical spot name.
 * @param state - Active rewrite state.
 * @returns Registered canonical `/Separation` ref.
 * @throws {Error} On ICC conversion failure for a `pdfx1a` Lab alternate.
 */
const canonicalSeparationRef = async (
  def: CanonicalSeparationDef,
  spotName: string,
  state: RewriteState,
): Promise<PDFRef> => {
  let alternate: SpotAlternateSpec = def.alternate;
  if (state.profile === 'pdfx1a' && alternate.model === 'lab') {
    const cmyk = await resolveCmyk(def, spotName, state);
    alternate = { model: 'cmyk', cmyk };
  }
  const separationDef: PdfSeparationDefinition = {
    spotName,
    alternate,
    ...(def.solidity !== undefined && { solidity: def.solidity }),
    ...(def.inkType !== undefined && { inkType: def.inkType }),
  };
  return state.factory.getSeparationRef(separationDef);
};

/* ------------------------------------------------------------------ */
/* DeviceN rebuild                                                      */
/* ------------------------------------------------------------------ */

/** Result of rebuilding a `/DeviceN` colour space. */
type DeviceNRebuild = {
  /** New colourants in content order: process `[Cyan,Magenta,Yellow,Black]` then spots. */
  colorants: PdfDeviceNColorantDefinition[];
  /** True when the rebuilt space carries process (NChannel) channels. */
  hasProcess: boolean;
  /**
   * True when every input channel maps 1:1 to the same output channel,
   * meaning sample values do not need re-encoding (e.g. plain alias rename).
   */
  isIdentityMapping: boolean;
  /** Maps original tint operands (0..1) to the new operand list (0..1). */
  toOperands: (tints: number[]) => number[];
};

/**
 * Computes the canonical rebuild of a `/DeviceN` colour space: aliases are
 * remapped, duplicate canonical names are merged, and process-converted spots
 * are absorbed into the process CMYK channels.
 *
 * @param names - Original colourant names (in order).
 * @param state - Active rewrite state.
 * @returns Rebuild data, or `null` when no change is required.
 * @throws {Error} When an unknown spot colourant blocks a required rebuild.
 */
const computeDeviceNRebuild = async (
  names: readonly string[],
  state: RewriteState,
): Promise<DeviceNRebuild | null> => {
  type Classified = {
    kind: 'process' | 'absorbed' | 'spot' | 'unknown';
    canonical: string;
    name: string;
  };

  const classified: Classified[] = names.map((name) => {
    if (PDF_PROCESS_COLORANT_NAMES.has(name)) return { kind: 'process', canonical: name, name };
    const canonical = state.inkPlan.aliasMap.get(name) ?? name;
    if (state.inkPlan.processConvertedSpots.has(canonical)) {
      return { kind: 'absorbed', canonical, name };
    }
    if (state.inkPlan.canonicalSeparations.has(canonical)) {
      return { kind: 'spot', canonical, name };
    }
    return { kind: 'unknown', canonical, name };
  });

  let hasAlias = false;
  let hasConvert = false;
  let hasKnownSpot = false;
  let hasUnknown = false;
  let hasMerge = false;
  const seenSpots = new Set<string>();
  for (const c of classified) {
    if (c.kind === 'spot') {
      hasKnownSpot = true;
      if (c.name !== c.canonical) hasAlias = true;
      if (seenSpots.has(c.canonical)) hasMerge = true;
      seenSpots.add(c.canonical);
    } else if (c.kind === 'absorbed') {
      hasConvert = true;
      if (c.name !== c.canonical) hasAlias = true;
    } else if (c.kind === 'unknown') {
      hasUnknown = true;
      if (c.name !== c.canonical) hasAlias = true;
    }
  }

  const needsRebuild = hasAlias || hasConvert || hasMerge || hasKnownSpot;
  if (!needsRebuild) return null;
  if (hasUnknown) {
    const unknown = classified.filter((c) => c.kind === 'unknown').map((c) => c.name).join(', ');
    throw new Error(
      `artworkSpotRewriter: DeviceN colour space contains unknown spot colourant(s) [${unknown}] that block a required rewrite`,
    );
  }

  // Resolve exact CMYK weights for every spot/absorbed colourant.
  const cmykByCanonical = new Map<string, CMYKColor>();
  for (const c of classified) {
    if (c.kind === 'spot' || c.kind === 'absorbed') {
      const def = state.inkPlan.canonicalSeparations.get(c.canonical);
      if (def === undefined) {
        throw new Error(`artworkSpotRewriter: missing canonical definition for spot colour "${c.canonical}"`);
      }
      cmykByCanonical.set(c.canonical, await resolveCmyk(def, c.canonical, state));
    }
  }

  const hasProcess = classified.some((c) => c.kind === 'process') || hasConvert;
  // Preserve a subset of process channels for identity/shape-only canonicalization;
  // an absorbed spot needs all four process channels to carry its CMYK contribution.
  const processOrder = hasConvert
    ? [...PROCESS_COLORANT_ORDER]
    : PROCESS_COLORANT_ORDER.filter((name) =>
        classified.some((c) => c.kind === 'process' && c.name === name));

  // Spot groups in first-appearance order.
  const spotOrder: string[] = [];
  const groupIndices = new Map<string, number[]>();
  classified.forEach((c, index) => {
    if (c.kind !== 'spot') return;
    if (!groupIndices.has(c.canonical)) spotOrder.push(c.canonical);
    const indices = groupIndices.get(c.canonical) ?? [];
    indices.push(index);
    groupIndices.set(c.canonical, indices);
  });

  const colorants: PdfDeviceNColorantDefinition[] = [];
  for (const name of processOrder) colorants.push({ name, type: 'process' });
  for (const canonical of spotOrder) {
    const def = state.inkPlan.canonicalSeparations.get(canonical);
    const cmyk = cmykByCanonical.get(canonical);
    if (def === undefined || cmyk === undefined) {
      throw new Error(`artworkSpotRewriter: missing resolved weights for spot colour "${canonical}"`);
    }
    const alternate: SpotAlternateSpec =
      state.profile === 'pdfx1a' && def.alternate.model === 'lab'
        ? { model: 'cmyk', cmyk }
        : def.alternate;
    colorants.push({
      name: canonical,
      type: 'spot',
      alternate,
      cmyk,
      ...(def.solidity !== undefined && { solidity: def.solidity }),
      ...(def.inkType !== undefined && { inkType: def.inkType }),
    });
  }

  const toOperands = (tints: number[]): number[] => {
    const out: number[] = [];
    if (hasProcess) {
      const factor: [number, number, number, number] = [1, 1, 1, 1];
      classified.forEach((c, index) => {
        const tint = tints[index] ?? 0;
        if (c.kind === 'process') {
          const channel = PROCESS_COLORANT_CHANNELS[c.canonical];
          if (channel !== undefined) factor[channel] *= 1 - tint;
          return;
        }
        if (c.kind === 'absorbed') {
          const cmyk = cmykByCanonical.get(c.canonical);
          if (cmyk === undefined) return;
          factor[0] *= 1 - tint * (cmyk.c / 255);
          factor[1] *= 1 - tint * (cmyk.m / 255);
          factor[2] *= 1 - tint * (cmyk.y / 255);
          factor[3] *= 1 - tint * (cmyk.k / 255);
        }
      });
      for (const processName of processOrder) {
        const channel = PROCESS_COLORANT_CHANNELS[processName];
        out.push(channel === undefined ? 0 : 1 - factor[channel]);
      }
    }
    for (const canonical of spotOrder) {
      let sum = 0;
      for (const index of groupIndices.get(canonical) ?? []) sum += tints[index] ?? 0;
      out.push(Math.min(1, sum));
    }
    return out;
  };

  const expectedOutputNames = classified.map((c) => {
    if (c.kind === 'process') return c.name;
    if (c.kind === 'spot') return c.canonical;
    return null;
  });
  const outputNames = colorants.map((c) => c.name);
  const isPureProcess = hasProcess && spotOrder.length === 0;
  const isIdentityMapping = !isPureProcess
    && outputNames.length === names.length
    && outputNames.every((name, index) => name === expectedOutputNames[index]);

  return { colorants, hasProcess, isIdentityMapping, toOperands };
};

/** Number of spot colourants in a rebuilt DeviceN colourant list. */
const countSpots = (colorants: readonly PdfDeviceNColorantDefinition[]): number =>
  colorants.reduce((acc, c) => acc + (c.type === 'spot' ? 1 : 0), 0);

/* ------------------------------------------------------------------ */
/* Site handlers                                                        */
/* ------------------------------------------------------------------ */

/**
 * Handles a `/Resources /ColorSpace` entry value (a `PDFArray` colour space).
 *
 * @param state - Active rewrite state.
 * @param array - Resolved colour-space array.
 * @returns `{ newValue, rewrite }` to apply, or `null` when unchanged.
 * @throws {Error} On unsupported transformations.
 */
const handleColorSpaceArray = async (
  state: RewriteState,
  array: PDFArray,
): Promise<{ newValue: PDFName | PDFRef; rewrite?: ContentColorRewrite } | null> => {
  const separation = parseSeparationArray(array);
  if (separation !== null) {
    const canonical = state.inkPlan.aliasMap.get(separation.name) ?? separation.name;
    const def = state.inkPlan.canonicalSeparations.get(canonical);
    if (def === undefined) return null;
    if (state.inkPlan.processConvertedSpots.has(canonical)) {
      const cmyk = await resolveCmyk(def, canonical, state);
      const toCmyk = (tints: number[]): [number, number, number, number] => {
        const tint = tints[0] ?? 0;
        return [
          tint * (cmyk.c / 255),
          tint * (cmyk.m / 255),
          tint * (cmyk.y / 255),
          tint * (cmyk.k / 255),
        ];
      };
      return { newValue: PDFName.of('DeviceCMYK'), rewrite: { kind: 'to-process', signature: JSON.stringify(['Separation', canonical]), channels: 1, toCmyk } };
    }
    // Compare against an isolated scratch separation so already-canonical
    // resources don't register a new ref or flip state.changed.
    if (await isCanonicalSeparationEqual(state, array, def, canonical)) {
      return null;
    }
    const ref = await canonicalSeparationRef(def, canonical, state);
    return { newValue: ref };
  }

  const devicen = parseDeviceNArray(array);
  if (devicen !== null) {
    const rebuild = await computeDeviceNRebuild(devicen.names, state);
    if (rebuild === null) return null;
    const signature = JSON.stringify(['DeviceN', devicen.names]);
    const spotCount = countSpots(rebuild.colorants);
    const isPureProcess = rebuild.hasProcess && spotCount === 0;
    if (isPureProcess) {
      const toCmyk = (tints: number[]): [number, number, number, number] => {
        const operands = rebuild.toOperands(tints);
        return [operands[0] ?? 0, operands[1] ?? 0, operands[2] ?? 0, operands[3] ?? 0];
      };
      return { newValue: PDFName.of('DeviceCMYK'), rewrite: { kind: 'to-process', signature, channels: devicen.names.length, toCmyk } };
    }
    if (rebuild.isIdentityMapping) {
      const scratchDoc = await PDFDocument.create();
      const scratchFactory = createPdfColorSpaceFactory(scratchDoc, state.factoryOptions);
      const scratchArray = scratchFactory.getDeviceNArray({ colorants: rebuild.colorants });
      if (pdfValuesEqual(state.doc, array, scratchArray, scratchDoc)) {
        return null;
      }
    }
    const deviceNArray = state.factory.getDeviceNArray({ colorants: rebuild.colorants });
    const ref = state.doc.context.register(deviceNArray);
    return {
      newValue: ref,
      ...(rebuild.isIdentityMapping
        ? {}
        : { rewrite: { kind: 'devicen', signature, toOperands: rebuild.toOperands } }),
    };
  }

  return null;
};

/**
 * Applies a resolved colour-space replacement to a resource entry and records
 * any content rewrite against the decoded resource key.
 *
 * @param state - Active rewrite state.
 * @param colorSpaceDict - Owning `/ColorSpace` dictionary.
 * @param key - Resource key (PDF name).
 * @param array - Resolved colour-space array.
 * @param scope - Resource-key → rewrite map for the enclosing scope.
 * @returns Nothing.
 * @throws {Error} On unsupported transformations.
 */
const handleResourceEntry = async (
  state: RewriteState,
  colorSpaceDict: PDFDict,
  key: PDFName,
  array: PDFArray,
  scope: ColorRewriteScope,
): Promise<void> => {
  const result = await handleColorSpaceArray(state, array);
  if (result === null) {
    scope.delete(key.decodeText());
    return;
  }
  colorSpaceDict.set(key, result.newValue);
  if (result.rewrite !== undefined) scope.set(key.decodeText(), result.rewrite);
  else scope.delete(key.decodeText());
  state.changed = true;
};

/**
 * Handles an Image XObject `/ColorSpace`, re-encoding samples when the channel
 * count changes (process conversion or DeviceN rebuild).
 *
 * @param state - Active rewrite state.
 * @param ref - Indirect reference of the image stream.
 * @param stream - Image XObject stream.
 * @returns Nothing.
 * @throws {Error} On unsupported compression/bit-depth/`/Decode` or ICC failure.
 */
const handleImageXObject = async (state: RewriteState, ref: PDFRef, stream: PDFRawStream): Promise<void> => {
  const refKey = ref.toString();
  if (state.visitedImageRefs.has(refKey)) return;
  state.visitedImageRefs.add(refKey);

  const csRaw = stream.dict.get(PDFName.of('ColorSpace'));
  if (csRaw === undefined) return;
  const cs = deref(state.doc, csRaw);
  if (!(cs instanceof PDFArray)) return;

  const separation = parseSeparationArray(cs);
  if (separation !== null) {
    const canonical = state.inkPlan.aliasMap.get(separation.name) ?? separation.name;
    const def = state.inkPlan.canonicalSeparations.get(canonical);
    if (def === undefined) return;
    if (state.inkPlan.processConvertedSpots.has(canonical)) {
      const cmyk = await resolveCmyk(def, canonical, state);
      reencodeImageSamples(state, ref, stream, 1, CMYK_CHANNELS, (tints) => [
        (tints[0] ?? 0) * (cmyk.c / 255),
        (tints[0] ?? 0) * (cmyk.m / 255),
        (tints[0] ?? 0) * (cmyk.y / 255),
        (tints[0] ?? 0) * (cmyk.k / 255),
      ]);
      stream.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
      state.changed = true;
      return;
    }
    const sepRef = await canonicalSeparationRef(def, canonical, state);
    if (csRaw instanceof PDFRef && csRaw.toString() === sepRef.toString()) return;
    const canonicalArray = deref(state.doc, sepRef);
    if (canonicalArray instanceof PDFArray && pdfValuesEqual(state.doc, cs, canonicalArray)) return;
    stream.dict.set(PDFName.of('ColorSpace'), sepRef);
    state.changed = true;
    return;
  }

  const devicen = parseDeviceNArray(cs);
  if (devicen !== null) {
    const rebuild = await computeDeviceNRebuild(devicen.names, state);
    if (rebuild === null) return;
    const spotCount = countSpots(rebuild.colorants);
    const isPureProcess = rebuild.hasProcess && spotCount === 0;
    const newChannels = isPureProcess ? CMYK_CHANNELS : rebuild.colorants.length;

    if (rebuild.isIdentityMapping) {
      // Identity mapping means sample values need no re-encoding, but the
      // existing /DeviceN array may still be non-canonical (for example a
      // partial /Process /Components subset or conflicting /Colorants).
      // Compare in a completely isolated scratch document/factory so neither
      // state.doc.context nor state.factory's caches are mutated or poisoned.
      const scratchDoc = await PDFDocument.create();
      const scratchFactory = createPdfColorSpaceFactory(scratchDoc, state.factoryOptions);
      const scratchCanonical = scratchFactory.getDeviceNArray({ colorants: rebuild.colorants });
      if (pdfValuesEqual(state.doc, cs, scratchCanonical, scratchDoc)) {
        return;
      }
      const canonicalArray = state.factory.getDeviceNArray({ colorants: rebuild.colorants });
      stream.dict.set(PDFName.of('ColorSpace'), state.doc.context.register(canonicalArray));
      state.changed = true;
      return;
    }
    reencodeImageSamples(state, ref, stream, devicen.names.length, newChannels, rebuild.toOperands);
    if (isPureProcess) {
      stream.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
    } else {
      const deviceNArray = state.factory.getDeviceNArray({ colorants: rebuild.colorants });
      stream.dict.set(PDFName.of('ColorSpace'), state.doc.context.register(deviceNArray));
    }
    state.changed = true;
  }
};

/**
 * Handles a Shading `/ColorSpace` (canonicalize/alias only; conversions throw).
 *
 * @param state - Active rewrite state.
 * @param shadingDict - Shading dictionary (or stream dict).
 * @returns Nothing.
 * @throws {Error} When process conversion or channel-count change is required.
 */
const handleShadingColorSpace = async (
  state: RewriteState,
  shadingDict: PDFDict,
): Promise<void> => {
  const csRaw = shadingDict.get(PDFName.of('ColorSpace'));
  if (csRaw === undefined) return;
  const cs = deref(state.doc, csRaw);
  if (!(cs instanceof PDFArray)) return;

  const separation = parseSeparationArray(cs);
  if (separation !== null) {
    const canonical = state.inkPlan.aliasMap.get(separation.name) ?? separation.name;
    const def = state.inkPlan.canonicalSeparations.get(canonical);
    if (def === undefined) return;
    if (state.inkPlan.processConvertedSpots.has(canonical)) {
      throw new Error(
        `artworkSpotRewriter: process conversion of Shading spot colour space "${separation.name}" is not supported`,
      );
    }
    if (await isCanonicalSeparationEqual(state, cs, def, canonical)) {
      return;
    }
    const ref = await canonicalSeparationRef(def, canonical, state);
    shadingDict.set(PDFName.of('ColorSpace'), ref);
    state.changed = true;
    return;
  }

  const devicen = parseDeviceNArray(cs);
  if (devicen !== null) {
    const rebuild = await computeDeviceNRebuild(devicen.names, state);
    if (rebuild === null) return;
    const spotCount = countSpots(rebuild.colorants);
    const newChannels = rebuild.hasProcess ? CMYK_CHANNELS + spotCount : spotCount;
    if (rebuild.hasProcess && spotCount === 0) {
      throw new Error('artworkSpotRewriter: Shading DeviceN reduces to process; not supported');
    }
    if (newChannels !== devicen.names.length) {
      throw new Error('artworkSpotRewriter: Shading DeviceN channel-count change is not supported');
    }
    if (!rebuild.isIdentityMapping) {
      throw new Error('artworkSpotRewriter: Shading DeviceN channel reordering or tint remapping is not supported');
    }
    const scratchDoc = await PDFDocument.create();
    const scratchFactory = createPdfColorSpaceFactory(scratchDoc, state.factoryOptions);
    const scratchArray = scratchFactory.getDeviceNArray({ colorants: rebuild.colorants });
    if (pdfValuesEqual(state.doc, cs, scratchArray, scratchDoc)) return;
    const deviceNArray = state.factory.getDeviceNArray({ colorants: rebuild.colorants });
    shadingDict.set(PDFName.of('ColorSpace'), state.doc.context.register(deviceNArray));
    state.changed = true;
  }
};

/* ------------------------------------------------------------------ */
/* Image sample re-encode                                               */
/* ------------------------------------------------------------------ */

/**
 * Reads an image's `Width`/`Height`/`BitsPerComponent` and rejects unsupported
 * values (non-1/2/4/8/16-bit or missing dimensions).
 *
 * @param stream - Image XObject stream.
 * @returns Validated width, height, and bits-per-component.
 * @throws {Error} When dimensions or bit depth are unsupported.
 */
const readImageDimensions = (stream: PDFRawStream): { width: number; height: number; bpc: number } => {
  const width = stream.dict.lookup(PDFName.of('Width'));
  const height = stream.dict.lookup(PDFName.of('Height'));
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) {
    throw new Error('artworkSpotRewriter: image XObject is missing /Width or /Height');
  }
  const rawBpc = stream.dict.lookup(PDFName.of('BitsPerComponent'));
  const bpc = rawBpc instanceof PDFNumber ? rawBpc.asNumber() : DEFAULT_BPC;
  if (bpc !== 1 && bpc !== 2 && bpc !== 4 && bpc !== 8 && bpc !== 16) {
    throw new Error(`artworkSpotRewriter: unsupported image BitsPerComponent ${bpc} (only 1/2/4/8/16 supported)`);
  }
  return { width: width.asNumber(), height: height.asNumber(), bpc };
};

/**
 * Reads an image's optional `/Decode` array (2 numbers per input channel).
 * Missing `/Decode` uses the PDF default `[0 1]` for every channel.
 *
 * @param stream - Image XObject stream.
 * @param channels - Number of input channels.
 * @returns Per-channel `[min, max]` decode ranges.
 * @throws {Error} On a malformed /Decode array.
 */
const readDecodeArray = (stream: PDFRawStream, channels: number): Array<[number, number]> => {
  const raw = stream.dict.lookup(PDFName.of('Decode'));
  if (raw === undefined) {
    return Array.from({ length: channels }, () => [0, 1] as [number, number]);
  }
  if (!(raw instanceof PDFArray) || raw.size() !== channels * 2) {
    throw new Error(`artworkSpotRewriter: image /Decode must be an array of ${channels * 2} numbers`);
  }
  const ranges: Array<[number, number]> = [];
  for (let c = 0; c < channels; c += 1) {
    const min = raw.lookup(c * 2);
    const max = raw.lookup(c * 2 + 1);
    if (!(min instanceof PDFNumber) || !(max instanceof PDFNumber)) {
      throw new Error('artworkSpotRewriter: image /Decode entries must be numbers');
    }
    ranges.push([min.asNumber(), max.asNumber()]);
  }
  return ranges;
};

/**
 * Decodes interleaved image samples (1/2/4/8/16-bit big-endian packed rows).
 *
 * @param stream - Image XObject stream.
 * @param channels - Number of channels per pixel.
 * @returns Sample values in pixel-major order.
 * @throws {Error} On a decoded byte-length mismatch or unsupported depth.
 */
const decodeImageSamples = (stream: PDFRawStream, channels: number): { samples: number[]; bpc: number; width: number; height: number } => {
  const { width, height, bpc } = readImageDimensions(stream);
  const decoded = decodePdfRawStreamBounded(stream);
  const sampleCount = width * height * channels;
  if (bpc === 1 || bpc === 2 || bpc === 4) {
    const rowBytes = Math.ceil((width * channels * bpc) / 8);
    const expectedBytes = rowBytes * height;
    if (decoded.byteLength !== expectedBytes) {
      throw new Error(
        `artworkSpotRewriter: image sample byte length mismatch (expected ${expectedBytes}, got ${decoded.byteLength})`,
      );
    }
    const samples = new Array<number>(sampleCount);
    const mask = (1 << bpc) - 1;
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * rowBytes;
      for (let x = 0; x < width * channels; x += 1) {
        const bitOffset = x * bpc;
        const byte = decoded[rowStart + (bitOffset >> 3)] ?? 0;
        const shift = 8 - bpc - (bitOffset & 7);
        samples[y * width * channels + x] = (byte >> shift) & mask;
      }
    }
    return { samples, bpc, width, height };
  }
  const bytesPerSample = bpc === 16 ? BPC_16_BYTES : 1;
  const expectedBytes = sampleCount * bytesPerSample;
  if (decoded.byteLength !== expectedBytes) {
    throw new Error(
      `artworkSpotRewriter: image sample byte length mismatch (expected ${expectedBytes}, got ${decoded.byteLength})`,
    );
  }
  const samples = new Array<number>(sampleCount);
  if (bpc === 8) {
    for (let i = 0; i < sampleCount; i += 1) samples[i] = decoded[i] ?? 0;
  } else {
    const view = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    for (let i = 0; i < sampleCount; i += 1) samples[i] = view.getUint16(i * BPC_16_BYTES, false);
  }
  return { samples, bpc, width, height };
};

/**
 * Re-encodes an Image XObject's samples through a per-pixel tint transform,
 * preserving 1/2/4/8/16-bit depth and honoring a non-default `/Decode`.
 * The output uses the default `[0, 1]` decode; the input `/Decode` is removed.
 *
 * @param state - Active rewrite state.
 * @param ref - Indirect reference of the image stream.
 * @param stream - Image XObject stream.
 * @param channelsIn - Original channel count.
 * @param channelsOut - New channel count.
 * @param toOperands - Per-pixel tint transform (normalized 0..1 → 0..1).
 * @returns Nothing.
 * @throws {Error} On unsupported bit-depth or malformed `/Decode`.
 */
const reencodeImageSamples = (
  state: RewriteState,
  ref: PDFRef,
  stream: PDFRawStream,
  channelsIn: number,
  channelsOut: number,
  toOperands: (tints: number[]) => number[],
): void => {
  const decodeRanges = readDecodeArray(stream, channelsIn);
  const { samples, bpc, width, height } = decodeImageSamples(stream, channelsIn);
  const pixelCount = width * height;
  const max = bpc === 16 ? 0xffff : (2 ** bpc) - 1;
  const out = new Array<number>(pixelCount * channelsOut);
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  for (let px = 0; px < pixelCount; px += 1) {
    const tints = new Array<number>(channelsIn);
    for (let c = 0; c < channelsIn; c += 1) {
      const raw = (samples[px * channelsIn + c] ?? 0) / max;
      const [min, decodeMax] = decodeRanges[c] ?? [0, 1];
      tints[c] = min + raw * (decodeMax - min);
    }
    const operands = toOperands(tints);
    for (let c = 0; c < channelsOut; c += 1) {
      out[px * channelsOut + c] = Math.round(clamp01(operands[c] ?? 0) * max);
    }
  }

  let encoded: Uint8Array;
  if (bpc === 1 || bpc === 2 || bpc === 4) {
    const rowBytes = Math.ceil((width * channelsOut * bpc) / 8);
    encoded = new Uint8Array(rowBytes * height);
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * rowBytes;
      for (let x = 0; x < width * channelsOut; x += 1) {
        const sample = out[y * width * channelsOut + x] ?? 0;
        const bitOffset = x * bpc;
        const shift = 8 - bpc - (bitOffset & 7);
        encoded[rowStart + (bitOffset >> 3)] = (encoded[rowStart + (bitOffset >> 3)] ?? 0) | ((sample & max) << shift);
      }
    }
  } else if (bpc === 8) {
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i += 1) bytes[i] = (out[i] ?? 0) & 0xff;
    encoded = bytes;
  } else {
    const bytes = new Uint8Array(out.length * BPC_16_BYTES);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < out.length; i += 1) view.setUint16(i * BPC_16_BYTES, out[i] ?? 0, false);
    encoded = bytes;
  }

  replaceStreamContents(state.doc, ref, stream, deflateSync(Buffer.from(encoded)));
  stream.dict.delete(PDFName.of('Decode'));
  state.changed = true;
};

/* ------------------------------------------------------------------ */
/* Content-stream processing                                            */
/* ------------------------------------------------------------------ */

/**
 * Rewrites one decoded content stream in place when any operator changes.
 *
 * @param state - Active rewrite state.
 * @param ref - Indirect reference of the content stream.
 * @param stream - Content stream (raw).
 * @param scope - Resource-key → rewrite map for the stream's scope.
 * @returns Nothing.
 * @throws {Error} On unsupported inline spot-colour spaces or decode failure.
 */
const processContentStream = (
  state: RewriteState,
  ref: PDFRef,
  stream: PDFRawStream,
  scope: ColorRewriteScope,
): void => {
  const decoded = decodePdfRawStreamBounded(stream);
  const operations = readContentOperations(Buffer.from(decoded));
  const rewritten = rewriteContentOperations(operations, scope);
  if (!rewritten.changed) return;
  const bytes = serializeContentOperations(rewritten.operations);
  replaceStreamContents(state.doc, ref, stream, deflateSync(bytes));
  state.changed = true;
};

/**
 * Processes a page/Form/Pattern's content stream (single or array) against a scope.
 *
 * @param state - Active rewrite state.
 * @param contentsRaw - Direct stream, stream ref, or stream-ref array.
 * @param scope - Resource-key → rewrite map.
 * @returns Nothing.
 * @throws {Error} On content decode failure.
 */
const processContentStreams = (state: RewriteState, contentsRaw: unknown, scope: ColorRewriteScope): void => {
  if (contentsRaw instanceof PDFRef) {
    const stream = state.doc.context.lookup(contentsRaw);
    if (stream instanceof PDFRawStream) processContentStream(state, contentsRaw, stream, scope);
    return;
  }
  if (contentsRaw instanceof PDFArray) {
    for (let i = 0; i < contentsRaw.size(); i += 1) {
      processContentStreams(state, contentsRaw.get(i), scope);
    }
    return;
  }
  const resolved = deref(state.doc, contentsRaw);
  if (resolved instanceof PDFRawStream) {
    throw new Error('artworkSpotRewriter: direct (non-indirect) content stream cannot be rewritten');
  }
};

/* ------------------------------------------------------------------ */
/* Resource recursion                                                   */
/* ------------------------------------------------------------------ */

const processResourceStream = async (
  state: RewriteState,
  entries: PDFDict,
  key: PDFName,
  ref: PDFRef,
  stream: PDFRawStream,
  scope: ColorRewriteScope,
): Promise<void> => {
  const context = state.doc.context;
  const childResources = stream.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
  if (childResources !== undefined) {
    const refKey = ref.toString();
    if (state.visitedStreamRefs.has(refKey)) return;
    state.visitedStreamRefs.add(refKey);
    const childScope = await processResources(state, childResources);
    processContentStream(state, ref, stream, childScope);
    return;
  }

  const scopeKey = JSON.stringify([...scope.keys()].sort().map((name) => [name, scope.get(name)?.signature]));
  const inherited = state.inheritedStreams.get(ref);
  if (inherited === undefined) {
    state.inheritedStreams.set(ref, {
      source: PDFRawStream.of(stream.dict.clone(context), stream.getContents()),
      variants: new Map([[scopeKey, ref]]),
    });
    processContentStream(state, ref, stream, scope);
    return;
  }

  let variant = inherited.variants.get(scopeKey);
  if (variant === undefined) {
    const source = inherited.source;
    const copy = PDFRawStream.of(source.dict.clone(context), source.getContents());
    variant = context.register(copy);
    inherited.variants.set(scopeKey, variant);
    processContentStream(state, variant, copy, scope);
  }
  if (variant !== ref) {
    entries.set(key, variant);
    state.changed = true;
  }
};

/**
 * Processes one stream contained in a dictionary (`/SMask /G`, `/AP /N|R|D`)
 * and updates the dictionary reference when an inherited-scope variant or
 * direct stream replacement is required.
 *
 * @param state - Active rewrite state.
 * @param container - Owning dictionary whose entry may be replaced.
 * @param key - Entry key inside `container`.
 * @param fallbackScope - Scope inherited when the stream has no own `/Resources`.
 * @returns Nothing.
 * @throws {Error} On unsupported direct content stream recursion.
 */
const processContainedStream = async (
  state: RewriteState,
  container: PDFDict,
  key: PDFName,
  fallbackScope: ColorRewriteScope,
): Promise<void> => {
  const raw = container.get(key);
  if (raw === undefined) return;
  if (raw instanceof PDFRef) {
    const resolved = deref(state.doc, raw);
    if (resolved instanceof PDFRawStream) {
      await processResourceStream(state, container, key, raw, resolved, fallbackScope);
    }
    return;
  }
  const resolved = deref(state.doc, raw);
  if (!(resolved instanceof PDFRawStream)) return;
  const copy = PDFRawStream.of(resolved.dict.clone(state.doc.context), resolved.getContents());
  const copyRef = state.doc.context.register(copy);
  container.set(key, copyRef);
  state.changed = true;
  await processResourceStream(state, container, key, copyRef, copy, fallbackScope);
};

/**
 * Processes a page annotation appearance value recursively. `/AP /N`, `/R`,
 * `/D` may be a single form stream or a dictionary of appearance-state streams.
 *
 * @param state - Active rewrite state.
 * @param value - Appearance value (stream, ref, or state dictionary).
 * @param container - Owning dictionary for stream entries.
 * @param key - Entry key in `container`.
 * @param fallbackScope - Scope inherited by appearance streams without `/Resources`.
 * @returns Nothing.
 * @throws {Error} On malformed appearance streams.
 */
const processAppearanceValue = async (
  state: RewriteState,
  value: unknown,
  container: PDFDict,
  key: PDFName,
  fallbackScope: ColorRewriteScope,
): Promise<void> => {
  const resolved = deref(state.doc, value);
  if (resolved instanceof PDFRawStream) {
    await processContainedStream(state, container, key, fallbackScope);
    return;
  }
  if (resolved instanceof PDFDict) {
    for (const [childKey] of resolved.entries()) {
      await processAppearanceValue(state, resolved.get(childKey), resolved, childKey, fallbackScope);
    }
  }
};

/**
 * Rewrites page annotation appearance streams (`/Annots[i] /AP /N|/R|/D`)
 * using the page resource scope as their fallback resources.
 *
 * @param state - Active rewrite state.
 * @param page - Page whose annotations are processed.
 * @param pageScope - Page-level colour rewrite scope.
 * @returns Nothing.
 * @throws {Error} On unsupported appearance stream content.
 */
const processPageAnnotations = async (
  state: RewriteState,
  page: ReturnType<PDFDocument['getPages']>[number],
  pageScope: ColorRewriteScope,
): Promise<void> => {
  const annots = deref(state.doc, page.node.get(PDFName.of('Annots')));
  if (!(annots instanceof PDFArray)) return;
  for (let i = 0; i < annots.size(); i += 1) {
    const annot = deref(state.doc, annots.get(i));
    if (!(annot instanceof PDFDict)) continue;
    const apValue = annot.get(PDFName.of('AP'));
    const ap = deref(state.doc, apValue);
    if (!(ap instanceof PDFDict)) continue;
    for (const key of ['N', 'R', 'D'] as const) {
      const entry = ap.get(PDFName.of(key));
      if (entry !== undefined) {
        await processAppearanceValue(state, entry, ap, PDFName.of(key), pageScope);
      }
    }
  }
};

/**
 * Processes a `/Resources` dictionary: canonicalizes/rewrites its `/ColorSpace`
 * entries and recurses into Form XObjects, tiling/shading Patterns, and
 * Shadings. Returns the resource-key rewrite scope for content streams that use
 * this resources dictionary.
 *
 * @param state - Active rewrite state.
 * @param resources - Resources dictionary to process.
 * @returns This resources dictionary's colour rewrite scope.
 * @throws {Error} On unsupported transformations or ICC failures.
 */
const processResources = async (
  state: RewriteState,
  resources: PDFDict,
): Promise<ColorRewriteScope> => {
  const existing = state.resourceScopes.get(resources);
  if (existing !== undefined) return existing;
  const scope: ColorRewriteScope = new Map();
  state.resourceScopes.set(resources, scope);

  const originalColorSpace = resources.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
  if (originalColorSpace !== undefined) {
    const colorSpaces = originalColorSpace.clone(state.doc.context);
    for (const [key, rawValue] of colorSpaces.entries()) {
      const value = deref(state.doc, rawValue);
      if (value instanceof PDFArray) {
        await handleResourceEntry(state, colorSpaces, key, value, scope);
      } else {
        // A direct/non-array override in this scope (e.g. /CS1 /DeviceCMYK) must
        // clear any inherited rewrite for the same resource key.
        scope.delete(key.decodeText());
      }
    }
    if (colorSpaces.entries().some(([key, value]) => originalColorSpace.get(key) !== value)) {
      resources.set(PDFName.of('ColorSpace'), colorSpaces);
    }
  }

  const originalXObject = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (originalXObject !== undefined) {
    const xObjects = originalXObject.clone(state.doc.context);
    for (const [key, rawValue] of xObjects.entries()) {
      const xObject = deref(state.doc, rawValue);
      if (!(xObject instanceof PDFRawStream)) continue;
      const subtype = xObject.dict.lookup(PDFName.of('Subtype'));
      if (subtype === PDFName.of('Image')) {
        if (rawValue instanceof PDFRef) await handleImageXObject(state, rawValue, xObject);
        continue;
      }
      if (subtype === PDFName.of('Form') && rawValue instanceof PDFRef) {
        await processResourceStream(state, xObjects, key, rawValue, xObject, scope);
      }
    }
    if (xObjects.entries().some(([key, value]) => originalXObject.get(key) !== value)) {
      resources.set(PDFName.of('XObject'), xObjects);
    }
  }

  const originalPattern = resources.lookupMaybe(PDFName.of('Pattern'), PDFDict);
  if (originalPattern !== undefined) {
    const patterns = originalPattern.clone(state.doc.context);
    for (const [key, rawValue] of patterns.entries()) {
      const pattern = deref(state.doc, rawValue);
      if (pattern instanceof PDFRawStream) {
        if (rawValue instanceof PDFRef) {
          await processResourceStream(state, patterns, key, rawValue, pattern, scope);
        }
      } else if (pattern instanceof PDFDict) {
        const shading = deref(state.doc, pattern.get(PDFName.of('Shading')));
        if (shading instanceof PDFRawStream) {
          await handleShadingColorSpace(state, shading.dict);
        } else if (shading instanceof PDFDict) {
          await handleShadingColorSpace(state, shading);
        }
      }
    }
    if (patterns.entries().some(([key, value]) => originalPattern.get(key) !== value)) {
      resources.set(PDFName.of('Pattern'), patterns);
    }
  }

  const shadings = resources.lookupMaybe(PDFName.of('Shading'), PDFDict);
  if (shadings !== undefined) {
    for (const rawValue of shadings.values()) {
      const shading = deref(state.doc, rawValue);
      if (shading instanceof PDFRawStream) {
        await handleShadingColorSpace(state, shading.dict);
      } else if (shading instanceof PDFDict) {
        await handleShadingColorSpace(state, shading);
      }
    }
  }

  const extGStates = resources.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
  if (extGStates !== undefined) {
    for (const rawValue of extGStates.values()) {
      const gs = deref(state.doc, rawValue);
      if (!(gs instanceof PDFDict)) continue;
      const smask = deref(state.doc, gs.get(PDFName.of('SMask')));
      if (smask instanceof PDFDict) {
        await processContainedStream(state, smask, PDFName.of('G'), scope);
      }
    }
  }

  return scope;
};

/* ------------------------------------------------------------------ */
/* Public entry point                                                   */
/* ------------------------------------------------------------------ */

/**
 * Rewrites the spot-colour spaces of a Ghostscript-normalized artwork PDF in
 * place so they match the document-wide {@link ResolvedInkPlan}.
 *
 * Traverses every page `/Resources` (plus nested Form XObject, tiling/shading
 * Pattern, Shading, and Image XObject colour spaces) and applies, atomically:
 *
 * 1. **Canonical consistency** — any `/Separation /<name>` whose decoded name
 *    (after alias mapping) is a canonical separation is replaced by the plan's
 *    canonical definition, so all same-name occurrences share one byte-identical
 *    definition.
 * 2. **Ink aliasing** — `/Separation` names and `/DeviceN` colourant names are
 *    remapped through `aliasMap`; duplicate canonical names inside a `/DeviceN`
 *    are merged (`min(1, Σ tint)`), and `/MixingHints` `/PrintingOrder`/
 *    `/Solidities` are set to the plan's global values (never `/DotGain`).
 * 3. **Process conversion** — spots in `processConvertedSpots` are flattened to
 *    `/DeviceCMYK`, with content-stream `cs`/`scn` operators rewritten to
 *    `k`/`K` and 1-channel image samples re-encoded to 4-channel CMYK.
 *
 * Content streams that are unaffected remain byte-identical; only streams whose
 * colour operators change are re-serialized. Unsupported transformations (e.g.
 * inline spot-colour arrays, Shading process conversion, unknown `/DeviceN`
 * colourants) throw an explicit {@link Error} before any mutation.
 *
 * @param doc - Loaded artwork `PDFDocument` to mutate in place.
 * @param inkPlan - Document-wide {@link ResolvedInkPlan}.
 * @param options - Target profile and optional OutputIntent ICC bytes.
 * @returns Whether the document was changed.
 * @throws {Error} When an unsupported transformation is encountered, a Lab
 *   alternate needs an ICC profile that is missing, or ICC conversion fails.
 *
 * @example
 * ```ts
 * const result = await rewriteArtworkSpots(loadedArtworkDoc, inkPlan, {
 *   profile: 'pdfx4',
 *   outputIntentIccProfile: iccBytes,
 * });
 * if (result.changed) {
 *   const bytes = await loadedArtworkDoc.save({ useObjectStreams: false });
 *   // lint bytes ...
 * }
 * ```
 */
export const rewriteArtworkSpots = async (
  doc: PDFDocument,
  inkPlan: ResolvedInkPlan,
  options: ArtworkSpotRewriteOptions = {},
): Promise<ArtworkSpotRewriteResult> => {
  const profile = options.profile ?? 'pdfx4';
  const runRewrite = async (iccPath?: string): Promise<ArtworkSpotRewriteResult> => {
    const factoryOptions: ArtworkFactoryOptions = {
      printingOrder: inkPlan.printingOrder,
      solidities: inkPlan.solidities,
      profile,
    };
    const state: RewriteState = {
      doc,
      inkPlan,
      profile,
      factoryOptions,
      factory: createPdfColorSpaceFactory(doc, factoryOptions),
      labResolver: createLabResolver(iccPath),
      changed: false,
      visitedImageRefs: new Set<string>(),
      visitedStreamRefs: new Set<string>(),
      inheritedStreams: new Map(),
      resourceScopes: new WeakMap(),
    };

    const preScanStreams = new Set<string>();
    const preScanImages = new Set<string>();
    for (const page of doc.getPages()) {
      const resources = page.node.Resources();
      if (resources !== undefined) {
        preScanResources(state, resources, preScanStreams, preScanImages);
      }
      preScanAnnotations(state, page, preScanStreams, preScanImages);
    }
    await state.labResolver.flush();

    for (const page of doc.getPages()) {
      const resources = page.node.Resources();
      if (resources !== undefined) {
        const scope = await processResources(state, resources);
        processContentStreams(state, page.node.get(PDFName.of('Contents')), scope);
        await processPageAnnotations(state, page, scope);
      } else {
        await processPageAnnotations(state, page, new Map<string, ContentColorRewrite>());
      }
    }

    return { changed: state.changed };
  };

  if (options.outputIntentIccProfile !== undefined) {
    return runWithIccProfilePath(options.outputIntentIccProfile, runRewrite);
  }
  return runRewrite();
};
