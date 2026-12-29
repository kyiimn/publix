/**
 * PDF 도면 유틸 공용 변환 상수/헬퍼.
 *
 * draw-* 유틸들이 공유하는 mm→pt 변환과 CMYK 색상 정규화를 한 곳에 모은다.
 * 공개 색상 방출 헬퍼(`emitFillColorOps`/`emitStrokeColorOps`)는 `pdf/index.ts`에서
 * 재export하고, 나머지는 내부 헬퍼로 유지한다.
 *
 * @module pdf/pdf-units
 */
import { cmyk, grayscale, rgb, type Color } from 'pdf-lib';
import {
  PDFDict,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  setFillingColor,
  setStrokingColor,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import { clampTintPercent } from '@publix/core';
import type { CMYKColor } from './draw-border.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry } from './spot-color-space.js';

/** 1 mm = 72/25.4 pt — 인쇄 표준 변환 (RULES.md#units) */
export const MM_TO_PT = 72 / 25.4;

/** Colour operator target space for shared PDF drawing helpers. */
export type PdfColorTargetSpace = 'CMYK' | 'Gray' | 'RGB';

/**
 * Emission options shared by {@link emitFillColorOps} and {@link emitStrokeColorOps}.
 */
export type PdfColorEmitOptions = {
  /** Target OutputIntent colour space for process (`cmyk`/`paper`) colours. */
  targetColorSpace?: PdfColorTargetSpace | undefined;
  /** Opt into the legacy unprofiled Gray/RGB arithmetic fallback (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean | undefined;
};

const TINT_QUANTIZE_SCALE = 1e8;

const clampUnit = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
};

const normalizeByteChannel = (value: number, label: string): number => {
  if (!Number.isFinite(value)) {
    throw new RangeError(`PDF colour channel "${label}" must be finite, got ${String(value)}`);
  }
  return Math.max(0, Math.min(255, value)) / 255;
};

/**
 * 0~255 CMYK 색상을 pdf-lib `cmyk()`(0~1)로 정규화한다.
 *
 * @param color - 0~255 범위의 CMYK 색상
 * @returns pdf-lib 색상 객체
 *
 * @example
 * toPdfCmyk({ c: 0, m: 0, y: 0, k: 255 }); // cmyk(0, 0, 0, 1)
 */
export const toPdfCmyk = (color: CMYKColor): ReturnType<typeof cmyk> =>
  cmyk(
    normalizeByteChannel(color.c, 'c'),
    normalizeByteChannel(color.m, 'm'),
    normalizeByteChannel(color.y, 'y'),
    normalizeByteChannel(color.k, 'k'),
  );

/**
 * Converts 0–255 CMYK source colour values into a pdf-lib colour object in the
 * requested OutputIntent colour space (byte-identical CMYK by default).
 *
 * Non-CMYK Gray/RGB arithmetic conversion is an **unprofiled screen/debug
 * approximation** only and is disabled by default for PDF/X output. PDF/X
 * paths must supply ICC-converted colours or explicitly opt into the legacy
 * unprofiled fallback via `allowUnprofiledFallback: true` (never for print).
 *
 * @param color - 0–255 CMYK source colour.
 * @param targetColorSpace - Target colour space (default `'CMYK'`).
 * @param options - `allowUnprofiledFallback` opts into the legacy approximation.
 * @returns pdf-lib CMYK, Grayscale, or RGB colour object.
 * @throws {Error} For Gray/RGB unless `allowUnprofiledFallback` is true.
 *
 * @example
 * ```ts
 * toPdfTargetColor({ c: 0, m: 0, y: 0, k: 255 }, 'Gray', { allowUnprofiledFallback: true });
 * ```
 */
export const toPdfTargetColor = (
  color: CMYKColor,
  targetColorSpace: PdfColorTargetSpace = 'CMYK',
  options: { allowUnprofiledFallback?: boolean } = {},
): Color => {
  const c = normalizeByteChannel(color.c, 'c');
  const m = normalizeByteChannel(color.m, 'm');
  const y = normalizeByteChannel(color.y, 'y');
  const k = normalizeByteChannel(color.k, 'k');
  if ((targetColorSpace === 'Gray' || targetColorSpace === 'RGB') &&
      options.allowUnprofiledFallback !== true) {
    throw new Error(
      `Unprofiled ${targetColorSpace} colour conversion is not allowed for PDF/X output; use ICC-converted colours`,
    );
  }
  if (targetColorSpace === 'Gray') {
    const gray = 1 - Math.min(1, k + 0.30 * c + 0.59 * m + 0.11 * y);
    return grayscale(clampUnit(gray));
  }
  if (targetColorSpace === 'RGB') {
    const invK = 1 - k;
    return rgb(
      clampUnit((1 - c) * invK),
      clampUnit((1 - m) * invK),
      clampUnit((1 - y) * invK),
    );
  }
  return cmyk(c, m, y, k);
};

/**
 * Normalizes a spot/registration tint (0–100) to a PDF colour value (0–1).
 *
 * Non-finite tints collapse to `0`; finite tints are clamped to `[0, 100]`
 * and quantized to 8 decimal places for ISO 32000-1 Annex C.2 / RIP compatibility.
 *
 * @param tint - Raw tint percentage (0–100).
 * @returns Normalized PDF colour value in `[0, 1]`.
 * @throws This function does not throw.
 */
const normalizeTint = (tint: number): number => {
  const quantized = Math.round((clampTintPercent(tint) / 100) * TINT_QUANTIZE_SCALE) / TINT_QUANTIZE_SCALE;
  return Object.is(quantized, -0) ? 0 : quantized;
};

/**
 * Type guard checking whether a PDF value is a transparency `/Group` dictionary
 * (`/S /Transparency`). Shared by image snippets and the document renderer so
 * transparency-group detection cannot drift.
 *
 * @param value - Candidate PDF value.
 * @returns True when `value` is a `PDFDict` whose `/S` is `/Transparency`.
 * @throws This function does not throw.
 */
export const isTransparencyGroupDict = (value: unknown): value is PDFDict => {
  if (!(value instanceof PDFDict)) return false;
  const subtype = value.lookup(PDFName.of('S'));
  return subtype instanceof PDFName && subtype.decodeText() === 'Transparency';
};

/**
 * Resolves a colour-space registry for spot-kind emission, throwing an explicit
 * error when absent (spot/registration/DeviceN operators require a registry).
 *
 * @param registry - Optional page-local colour-space registry.
 * @param kind - Spot-colour kind used to describe the error.
 * @returns The non-null registry.
 * @throws {Error} When `registry` is `undefined`.
 */
const requireRegistry = (
  registry: PdfColorSpaceRegistry | undefined,
  kind: 'registration' | 'separation' | 'devicen',
): PdfColorSpaceRegistry => {
  if (registry === undefined) {
    throw new Error(`${kind} colour emission requires a colour-space registry`);
  }
  return registry;
};

/**
 * Emits the operators that select the fill or stroke colour for a resolved PDF
 * colour. Returns `null` for `none` (drawing must be skipped).
 *
 * Process colours (`paper`, `cmyk`) emit pdf-lib `setFillingColor`/`setStrokingColor`
 * with the target-space conversion (byte-identical legacy CMYK path). Spot kinds
 * (`registration`, `separation`, `devicen`) register their colour space with the
 * registry and emit `cs`/`scn` (`fill`) or `CS`/`SCN` (`stroke`) operators.
 *
 * @param color - Fully-resolved PDF colour.
 * @param registry - Page-local colour-space registry (required for spot kinds).
 * @param targetColorSpace - Target OutputIntent colour space (process colours).
 * @param fill - `true` for fill operators, `false` for stroke operators.
 * @returns Colour-selection operators, or `null` when drawing must be skipped.
 * @throws {Error} When a spot kind is used without a registry, or a `devicen`
 *   colour has no colourants.
 *
 * @example
 * ```ts
 * // separation → /CS0 cs, 0.5 scn
 * emitColorOps(
 *   { kind: 'separation', spotName: 'Gold', tint: 50, alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } } },
 *   registry,
 *   'CMYK',
 *   true,
 * );
 * ```
 */
const emitColorOps = (
  color: ResolvedPdfColor,
  registry: PdfColorSpaceRegistry | undefined,
  targetColorSpace: PdfColorTargetSpace,
  fill: boolean,
  allowUnprofiledFallback = false,
): PDFOperator[] | null => {
  const setProcessColor = fill ? setFillingColor : setStrokingColor;
  const colorspaceName = fill
    ? PDFOperatorNames.NonStrokingColorspace
    : PDFOperatorNames.StrokingColorspace;
  const colorNName = fill
    ? PDFOperatorNames.NonStrokingColorN
    : PDFOperatorNames.StrokingColorN;

  switch (color.kind) {
    case 'none':
      return null;
    case 'paper':
      return [setProcessColor(toPdfTargetColor({ c: 0, m: 0, y: 0, k: 0 }, targetColorSpace, { allowUnprofiledFallback }))];
    case 'cmyk':
      return [setProcessColor(toPdfTargetColor(color.cmyk, targetColorSpace, { allowUnprofiledFallback }))];
    case 'registration': {
      const key = requireRegistry(registry, 'registration').registerRegistration();
      return [
        PDFOperator.of(colorspaceName, [key]),
        PDFOperator.of(colorNName, [PDFNumber.of(normalizeTint(color.tint))]),
      ];
    }
    case 'separation': {
      const key = requireRegistry(registry, 'separation').registerSeparation({
        spotName: color.spotName,
        alternate: color.alternate,
        ...(color.solidity !== undefined && { solidity: color.solidity }),
        ...(color.inkType !== undefined && { inkType: color.inkType }),
      });
      return [
        PDFOperator.of(colorspaceName, [key]),
        PDFOperator.of(colorNName, [PDFNumber.of(normalizeTint(color.tint))]),
      ];
    }
    case 'devicen': {
      if (color.colorants.length === 0) {
        throw new Error('DeviceN colour emission requires at least one colourant');
      }
      const key = requireRegistry(registry, 'devicen').registerDeviceN({
        colorants: color.colorants.map((c) => ({
          name: c.name,
          type: c.type,
          ...(c.alternate !== undefined && { alternate: c.alternate }),
          ...(c.cmyk !== undefined && { cmyk: c.cmyk }),
          ...(c.solidity !== undefined && { solidity: c.solidity }),
          ...(c.inkType !== undefined && { inkType: c.inkType }),
        })),
      });
      return [
        PDFOperator.of(colorspaceName, [key]),
        PDFOperator.of(
          colorNName,
          color.colorants.map((c) => PDFNumber.of(normalizeTint(c.tint))),
        ),
      ];
    }
  }
};

/**
 * Returns operators to select the fill colour, or `null` when drawing must be
 * skipped (`none`).
 *
 * @param page - Target PDF page (unused for process colours; kept for API symmetry).
 * @param color - Fully-resolved PDF colour.
 * @param registry - Page-local colour-space registry (required for spot kinds).
 * @param options - Emission options (target colour space).
 * @returns Fill-colour operators, or `null` for `none`.
 * @throws {Error} When a spot kind is used without a registry, or a `devicen`
 *   colour has no colourants.
 *
 * @example
 * ```ts
 * emitFillColorOps(page, { kind: 'paper' }); // → ['0 0 0 0 k']
 * ```
 */
export const emitFillColorOps = (
  page: PDFPage,
  color: ResolvedPdfColor,
  registry?: PdfColorSpaceRegistry,
  options?: PdfColorEmitOptions,
): PDFOperator[] | null =>
  emitColorOps(color, registry, options?.targetColorSpace ?? 'CMYK', true, options?.allowUnprofiledFallback ?? false);

/**
 * Returns operators to select the stroke colour, or `null` when drawing must be
 * skipped (`none`).
 *
 * @param page - Target PDF page (unused for process colours; kept for API symmetry).
 * @param color - Fully-resolved PDF colour.
 * @param registry - Page-local colour-space registry (required for spot kinds).
 * @param options - Emission options (target colour space).
 * @returns Stroke-colour operators, or `null` for `none`.
 * @throws {Error} When a spot kind is used without a registry, or a `devicen`
 *   colour has no colourants.
 *
 * @example
 * ```ts
 * emitStrokeColorOps(page, { kind: 'cmyk', cmyk: { c: 0, m: 0, y: 0, k: 255 } }); // → ['0 0 0 1 K']
 * ```
 */
export const emitStrokeColorOps = (
  page: PDFPage,
  color: ResolvedPdfColor,
  registry?: PdfColorSpaceRegistry,
  options?: PdfColorEmitOptions,
): PDFOperator[] | null =>
  emitColorOps(color, registry, options?.targetColorSpace ?? 'CMYK', false, options?.allowUnprofiledFallback ?? false);

/**
 * Extracts the effective overprint flag from a resolved colour (`true` only when
 * the colour explicitly carries `overprint: true`). `paper`/`none` never overprint.
 *
 * @param color - Fully-resolved PDF colour.
 * @returns `true` when overprint is requested.
 * @throws This function does not throw.
 */
export const isResolvedOverprint = (color: ResolvedPdfColor | undefined): boolean =>
  color !== undefined
  && (color.kind === 'cmyk'
    || color.kind === 'registration'
    || color.kind === 'separation'
    || color.kind === 'devicen')
  && color.overprint === true;

/**
 * Extracts the explicit knockout flag (`overprint: false`) from a resolved
 * colour. `paper`/`none` are never knockout paint.
 *
 * @param color - Fully-resolved PDF colour or undefined.
 * @returns `true` when the colour explicitly requests knockout.
 * @throws This function does not throw.
 */
export const isResolvedExplicitKnockout = (color: ResolvedPdfColor | undefined): boolean =>
  color !== undefined
  && (color.kind === 'cmyk'
    || color.kind === 'registration'
    || color.kind === 'separation'
    || color.kind === 'devicen')
  && color.overprint === false;

/**
 * Extracts the effective overprint mode (`/OPM`) from a resolved colour.
 * `paper`/`none` have no overprint mode.
 *
 * @param color - Fully-resolved PDF colour.
 * @returns Overprint mode (`0 | 1`) or `undefined`.
 * @throws This function does not throw.
 */
export const getResolvedOverprintMode = (color: ResolvedPdfColor | undefined): 0 | 1 | undefined =>
  color !== undefined
  && (color.kind === 'cmyk'
    || color.kind === 'registration'
    || color.kind === 'separation'
    || color.kind === 'devicen')
    ? color.overprintMode
    : undefined;
