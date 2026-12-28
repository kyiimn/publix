import { ErrorCode, HttpError } from "@publix/core";
import {
  isPdfOutputIntentPresetId,
  isPdfx1aOutputIntentPresetId,
  isSpotColorPolicy,
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  PRESS_TIFF_CONFLICT_MESSAGE,
  validatePdfxOutputState,
  type SpotColorPolicySetting,
} from "@publix/dto";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import {
  DTP_PDFX1A_VERSION_INVALID_MESSAGE,
  isDtpPdfx1aVersion,
  type DtpPdfx1aVersion,
  type OutputTarget,
} from "../resource/resource.schema.js";
import type {
  ExportPdfOptionsDto,
  ExportPdfx1aDto,
  ExportPdfx4Dto,
  ExportPrintMarksDto,
} from "./output-job.schema.js";

/** Output options resolved from an output preset plus explicit request options. */
export type ResolvedOutputOptions = {
  printMarks?: ExportPrintMarksDto;
  outputMode?: "pages" | "spreads";
  pdfx4?: ExportPdfx4Dto;
  pdfx1a?: ExportPdfx1aDto;
  inkManager?: NonNullable<ExportPdfOptionsDto["inkManager"]>;
  documentUids?: string[];
  resolvedFromPresetUid: string;
};

/**
 * Map preset mark flags to the request print-mark shape.
 *
 * @param preset - Source output preset.
 * @returns Print marks containing only the enabled flags.
 * @throws This function does not throw.
 */
const resolvePresetPrintMarks = (
  preset: OutputPresetResponse,
): ExportPrintMarksDto => ({
  ...(preset.enableCropMarks && { cropMarks: true }),
  ...(preset.enableBleedMarks && { bleedMarks: true }),
});

/**
 * Validate an inherited numeric PDF/X-1a flatten setting from a stored preset.
 *
 * @param value - Stored numeric value to inherit.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @param message - Korean range error message to emit on violation.
 * @returns The validated integer value.
 * @throws {HttpError} 422 `PRESET_OPTION_CONFLICT` when not an integer within `[min, max]`.
 */
const validateInheritedFlattenField = (
  value: number,
  min: number,
  max: number,
  message: string,
): number => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(422, message, ErrorCode.PRESET_OPTION_CONFLICT);
  }
  return value;
};

/**
 * Validate an inherited PDF/X-1a edition from a stored preset.
 *
 * @param value - Stored `pdfx1aVersion` value to inherit.
 * @returns The validated {@link DtpPdfx1aVersion}.
 * @throws {HttpError} 422 `PRESET_OPTION_CONFLICT` when not `'2001'` or `'2003'`.
 */
const validateInheritedPdfx1aVersion = (value: unknown): DtpPdfx1aVersion => {
  if (!isDtpPdfx1aVersion(value)) {
    throw new HttpError(
      422,
      DTP_PDFX1A_VERSION_INVALID_MESSAGE,
      ErrorCode.PRESET_OPTION_CONFLICT,
    );
  }
  return value;
};

/**
 * Map an output preset and optional request options to the effective job options.
 *
 * Rules:
 * - `printMarks`: preset `enableCropMarks` / `enableBleedMarks` map to
 *   `cropMarks` / `bleedMarks`, then explicit request `printMarks` fields are
 *   shallow-merged over the preset marks (including `useRegistrationMarks`;
 *   explicit `false` overrides an enabled preset flag). When no marks are
 *   enabled after merging, `printMarks` is omitted.
 * - `inkManager`: preserved as supplied by the explicit request options.
 * - `pdfx4`: explicit request `pdfx4` wins over the preset's PDF/X-4 defaults and
 *   intentionally allows overriding a `NONE`/non-press preset for a one-off
 *   PDF/X-4 export job.
 *   When `options.pdfx4` is supplied without `spotColorPolicy`, a `PDFX4`
 *   preset's `spotColorPolicy` is inherited (`preserve` if set, otherwise
 *   `convert-to-process`). When `options.pdfx4` is omitted and the preset has
 *   `pdfStandard === 'PDFX4'`, its `pdfx4OutputIntent` and `spotColorPolicy`
 *   are used.
 * - `pdfx1a`: mirror of `pdfx4`. Explicit request `pdfx1a` wins and inherits the
 *   preset's `spotColorPolicy`, `version`, `flattenDpi`, and `flattenQuality`
 *   (when the preset is `PDFX1A`) for any field omitted from the request; when
 *   the preset stores `null` (or is not `PDFX1A`), omitted version/flatten
 *   fields stay omitted so the worker applies `env > default`. When the request
 *   is omitted and the preset has `pdfStandard === 'PDFX1A'`, its
 *   `pdfx4OutputIntent`, `spotColorPolicy`, non-null version, and non-null
 *   flatten fields are used. A request `pdfx4` wins over a `PDFX1A` preset and
 *   a request `pdfx1a` wins over a `PDFX4` preset. Supplying both `pdfx4` and
 *   `pdfx1a` is rejected.
 * - `outputMode`: request only (presets have no output-mode field).
 * - `resolvedFromPresetUid`: always the preset's UID.
 *
 * @param preset - Output preset to resolve.
 * @param options - Optional explicit request options (higher priority).
 * @returns Effective output options with `resolvedFromPresetUid`.
 * @throws {HttpError} 422 `PRESET_OPTION_CONFLICT` when the preset uses `PDFX4` /
 *   `PDFX1A` without `enablePressPdf`, with `enableTiff`, with a `null`/unknown
 *   `pdfx4OutputIntent` (and no matching request override), with an invalid
 *   `spotColorPolicy` that would be inherited, with an invalid inherited
 *   `pdfx1aVersion`, or with an out-of-range `pdfx1aFlattenDpi` /
 *   `pdfx1aFlattenQuality` that would be inherited.
 *
 * @example
 * ```ts
 * const resolved = resolveOutputPresetOptions(
 *   { ...preset, enableCropMarks: true, enableBleedMarks: false },
 *   { outputMode: 'spreads' },
 * );
 * // → { printMarks: { cropMarks: true }, outputMode: 'spreads', resolvedFromPresetUid: preset.uid }
 * ```
 */
export const resolveOutputPresetOptions = (
  preset: OutputPresetResponse,
  options?: ExportPdfOptionsDto,
): ResolvedOutputOptions => {
  assertPresetFieldConflicts(preset);
  if (options?.pdfx4 !== undefined && options?.pdfx1a !== undefined) {
    throw new HttpError(
      422,
      "PDF/X-4와 PDF/X-1a:2001는 함께 사용할 수 없습니다.",
      ErrorCode.PRESET_OPTION_CONFLICT,
    );
  }
  const presetPrintMarks = resolvePresetPrintMarks(preset);
  const definedOptionMarks: ExportPrintMarksDto = {};
  if (options?.printMarks !== undefined) {
    if (options.printMarks.cropMarks !== undefined) {
      definedOptionMarks.cropMarks = options.printMarks.cropMarks;
    }
    if (options.printMarks.bleedMarks !== undefined) {
      definedOptionMarks.bleedMarks = options.printMarks.bleedMarks;
    }
    if (options.printMarks.useRegistrationMarks !== undefined) {
      definedOptionMarks.useRegistrationMarks = options.printMarks.useRegistrationMarks;
    }
  }
  const resolvedPrintMarks: ExportPrintMarksDto = {
    ...presetPrintMarks,
    ...definedOptionMarks,
  };
  const hasPrintMarks = Object.values(resolvedPrintMarks).some((value) => value === true);

  const presetIsPdfx4 = preset.pdfStandard === "PDFX4";
  const needsPresetPolicy =
    presetIsPdfx4 &&
    options?.pdfx1a === undefined &&
    (options?.pdfx4 === undefined || options.pdfx4.spotColorPolicy === undefined);
  let presetPolicy: SpotColorPolicySetting | undefined;
  if (needsPresetPolicy) {
    if (!isSpotColorPolicy(preset.spotColorPolicy)) {
      throw new HttpError(
        422,
        `PDF/X-4 프리셋의 특별색 정책이 올바르지 않습니다: ${String(preset.spotColorPolicy)}`,
        ErrorCode.PRESET_OPTION_CONFLICT,
      );
    }
    presetPolicy = preset.spotColorPolicy;
  }
  let resolvedPdfx4: ExportPdfx4Dto | undefined;
  if (options?.pdfx4 !== undefined) {
    const policy = options.pdfx4.spotColorPolicy ?? presetPolicy;
    resolvedPdfx4 = {
      outputIntent: options.pdfx4.outputIntent,
      ...(policy !== undefined && { spotColorPolicy: policy }),
      ...(options.pdfx4.assumeSrgbForUntaggedRgb !== undefined && {
        assumeSrgbForUntaggedRgb: options.pdfx4.assumeSrgbForUntaggedRgb,
      }),
      ...(options.pdfx4.rejectLegacyAi !== undefined && {
        rejectLegacyAi: options.pdfx4.rejectLegacyAi,
      }),
      ...(options.pdfx4.jpxPolicy !== undefined && { jpxPolicy: options.pdfx4.jpxPolicy }),
      ...(options.pdfx4.conformance !== undefined && { conformance: options.pdfx4.conformance }),
      ...(options.pdfx4.externalProfileRef !== undefined && {
        externalProfileRef: options.pdfx4.externalProfileRef,
      }),
    };
  } else if (presetIsPdfx4 && options?.pdfx1a === undefined) {
    const pdfx4Error = validatePdfxOutputState({
      enablePressPdf: preset.enablePressPdf,
      enableTiff: preset.enableTiff,
      pdfStandard: preset.pdfStandard,
      pdfx4OutputIntent: preset.pdfx4OutputIntent,
    });
    if (pdfx4Error !== null || !isPdfOutputIntentPresetId(preset.pdfx4OutputIntent)) {
      throw new HttpError(
        422,
        pdfx4Error ?? "PDF/X-4 프리셋에 알려진 ICC 프로파일이 없습니다.",
        ErrorCode.PRESET_OPTION_CONFLICT,
      );
    }
    resolvedPdfx4 = {
      outputIntent: preset.pdfx4OutputIntent,
      ...(presetPolicy !== undefined && { spotColorPolicy: presetPolicy }),
    };
  }

  const presetIsPdfx1a = preset.pdfStandard === "PDFX1A";
  const needsPresetPolicy1a =
    presetIsPdfx1a &&
    options?.pdfx4 === undefined &&
    (options?.pdfx1a === undefined || options.pdfx1a.spotColorPolicy === undefined);
  let presetPolicy1a: SpotColorPolicySetting | undefined;
  if (needsPresetPolicy1a) {
    if (!isSpotColorPolicy(preset.spotColorPolicy)) {
      throw new HttpError(
        422,
        `PDF/X-1a:2001 프리셋의 특별색 정책이 올바르지 않습니다: ${String(preset.spotColorPolicy)}`,
        ErrorCode.PRESET_OPTION_CONFLICT,
      );
    }
    presetPolicy1a = preset.spotColorPolicy;
  }
  let resolvedPdfx1a: ExportPdfx1aDto | undefined;
  if (options?.pdfx1a !== undefined) {
    const policy = options.pdfx1a.spotColorPolicy ?? presetPolicy1a;
    const version =
      options.pdfx1a.version !== undefined
        ? options.pdfx1a.version
        : presetIsPdfx1a &&
            preset.pdfx1aVersion !== null &&
            preset.pdfx1aVersion !== undefined
          ? validateInheritedPdfx1aVersion(preset.pdfx1aVersion)
          : undefined;
    const flattenDpi =
      options.pdfx1a.flattenDpi !== undefined
        ? options.pdfx1a.flattenDpi
        : presetIsPdfx1a &&
            preset.pdfx1aFlattenDpi !== null &&
            preset.pdfx1aFlattenDpi !== undefined
          ? validateInheritedFlattenField(
              preset.pdfx1aFlattenDpi,
              PDFX1A_MIN_FLATTEN_DPI,
              PDFX1A_MAX_FLATTEN_DPI,
              PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
            )
          : undefined;
    const flattenQuality =
      options.pdfx1a.flattenQuality !== undefined
        ? options.pdfx1a.flattenQuality
        : presetIsPdfx1a &&
            preset.pdfx1aFlattenQuality !== null &&
            preset.pdfx1aFlattenQuality !== undefined
          ? validateInheritedFlattenField(
              preset.pdfx1aFlattenQuality,
              PDFX1A_MIN_FLATTEN_QUALITY,
              PDFX1A_MAX_FLATTEN_QUALITY,
              PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
            )
          : undefined;
    resolvedPdfx1a = {
      outputIntent: options.pdfx1a.outputIntent,
      ...(version !== undefined && { version }),
      ...(policy !== undefined && { spotColorPolicy: policy }),
      ...(options.pdfx1a.assumeSrgbForUntaggedRgb !== undefined && {
        assumeSrgbForUntaggedRgb: options.pdfx1a.assumeSrgbForUntaggedRgb,
      }),
      ...(options.pdfx1a.rejectLegacyAi !== undefined && {
        rejectLegacyAi: options.pdfx1a.rejectLegacyAi,
      }),
      ...(flattenDpi !== undefined && { flattenDpi }),
      ...(flattenQuality !== undefined && { flattenQuality }),
    };
  } else if (presetIsPdfx1a && options?.pdfx4 === undefined) {
    if (!isPdfx1aOutputIntentPresetId(preset.pdfx4OutputIntent)) {
      if (!preset.enablePressPdf || preset.enableTiff) {
        const flagError = validatePdfxOutputState({
          enablePressPdf: preset.enablePressPdf,
          enableTiff: preset.enableTiff,
          pdfStandard: preset.pdfStandard,
          pdfx4OutputIntent: preset.pdfx4OutputIntent,
        });
        if (flagError !== null) {
          throw new HttpError(422, flagError, ErrorCode.PRESET_OPTION_CONFLICT);
        }
      }
      throw new HttpError(
        422,
        "PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다.",
        ErrorCode.PRESET_OPTION_CONFLICT,
      );
    }
    const pdfx1aError = validatePdfxOutputState({
      enablePressPdf: preset.enablePressPdf,
      enableTiff: preset.enableTiff,
      pdfStandard: preset.pdfStandard,
      pdfx4OutputIntent: preset.pdfx4OutputIntent,
      pdfx1aFlattenDpi: preset.pdfx1aFlattenDpi,
      pdfx1aFlattenQuality: preset.pdfx1aFlattenQuality,
    });
    if (pdfx1aError !== null) {
      throw new HttpError(422, pdfx1aError, ErrorCode.PRESET_OPTION_CONFLICT);
    }
    const presetVersion =
      preset.pdfx1aVersion !== null && preset.pdfx1aVersion !== undefined
        ? validateInheritedPdfx1aVersion(preset.pdfx1aVersion)
        : undefined;
    resolvedPdfx1a = {
      outputIntent: preset.pdfx4OutputIntent,
      ...(presetVersion !== undefined && { version: presetVersion }),
      ...(presetPolicy1a !== undefined && { spotColorPolicy: presetPolicy1a }),
      ...(preset.pdfx1aFlattenDpi !== null &&
        preset.pdfx1aFlattenDpi !== undefined && {
          flattenDpi: preset.pdfx1aFlattenDpi,
        }),
      ...(preset.pdfx1aFlattenQuality !== null &&
        preset.pdfx1aFlattenQuality !== undefined && {
          flattenQuality: preset.pdfx1aFlattenQuality,
        }),
    };
  }

  return {
    ...(hasPrintMarks && { printMarks: resolvedPrintMarks }),
    ...(options?.outputMode !== undefined && { outputMode: options.outputMode }),
    ...(resolvedPdfx4 !== undefined && { pdfx4: resolvedPdfx4 }),
    ...(resolvedPdfx1a !== undefined && { pdfx1a: resolvedPdfx1a }),
    ...(options?.inkManager !== undefined && { inkManager: options.inkManager }),
    ...(options?.documentUids !== undefined && { documentUids: options.documentUids }),
    resolvedFromPresetUid: preset.uid,
  };
};

/**
 * Check whether an output target uses FTP delivery.
 *
 * @param target - Target to inspect, or `null`.
 * @returns `true` when the target type is `FTP`.
 * @throws This function does not throw.
 */
const isFtpTarget = (target: OutputTarget | null): boolean =>
  target !== null && target.type === "FTP";

/**
 * List preset fields that are active but not supported by the DTP output
 * pipeline. Callers MUST reject these explicitly instead of silently ignoring
 * them.
 *
 * @param preset - Output preset to inspect.
 * @returns Field names to reject (empty array when fully supported).
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * findUnsupportedPresetFields({ ...preset, enableTiff: true });
 * // → ['enableTiff']
 * ```
 */
export const findUnsupportedPresetFields = (
  preset: OutputPresetResponse,
): string[] => {
  const fields: string[] = [];
  if (preset.enableTiff) fields.push("enableTiff");
  if (preset.enablePdf) fields.push("enablePdf");
  if (
    isFtpTarget(preset.pdfTarget) ||
    isFtpTarget(preset.pressPdfTarget) ||
    isFtpTarget(preset.tiffTarget)
  ) {
    fields.push("ftpDelivery");
  }
  return fields;
};

/**
 * Assert that a preset does not enable mutually exclusive outputs
 * (press PDF and TIFF at the same time).
 *
 * @param preset - Output preset flags to validate.
 * @returns Nothing when the preset has no conflicting fields.
 * @throws {HttpError} 422 `PRESET_OPTION_CONFLICT` when both press PDF and TIFF are enabled.
 *
 * @example
 * ```ts
 * assertPresetFieldConflicts({ enablePressPdf: true, enableTiff: true });
 * // throws HttpError(422, ..., 'PRESET_OPTION_CONFLICT')
 * ```
 */
export const assertPresetFieldConflicts = (
  preset: Pick<OutputPresetResponse, "enablePressPdf" | "enableTiff">,
): void => {
  if (preset.enablePressPdf && preset.enableTiff) {
    throw new HttpError(
      422,
      PRESS_TIFF_CONFLICT_MESSAGE,
      ErrorCode.PRESET_OPTION_CONFLICT,
    );
  }
};
