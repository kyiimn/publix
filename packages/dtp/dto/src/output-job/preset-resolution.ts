import { ErrorCode, HttpError } from "@publix/core";
import {
  isPdfOutputIntentPresetId,
  isSpotColorPolicy,
  PRESS_TIFF_CONFLICT_MESSAGE,
  validatePdfx4OutputState,
  type SpotColorPolicySetting,
} from "@publix/dto";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import type { OutputTarget } from "../resource/resource.schema.js";
import type {
  ExportPdfOptionsDto,
  ExportPdfx4Dto,
  ExportPrintMarksDto,
} from "./output-job.schema.js";

/** Output options resolved from an output preset plus explicit request options. */
export type ResolvedOutputOptions = {
  printMarks?: ExportPrintMarksDto;
  outputMode?: "pages" | "spreads";
  pdfx4?: ExportPdfx4Dto;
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
 * Map an output preset and optional request options to the effective job options.
 *
 * Rules:
 * - `printMarks`: explicit request `printMarks` wins; otherwise preset
 *   `enableCropMarks` / `enableBleedMarks` map to `cropMarks` / `bleedMarks`.
 *   When neither is enabled, `printMarks` is omitted.
 * - `pdfx4`: explicit request `pdfx4` wins over the preset's PDF/X-4 defaults and
 *   intentionally allows overriding a `NONE`/non-press preset for a one-off
 *   PDF/X-4 export job.
 *   When `options.pdfx4` is supplied without `spotColorPolicy`, a `PDFX4`
 *   preset's `spotColorPolicy` is inherited (`preserve` if set, otherwise
 *   `convert-to-process`). When `options.pdfx4` is omitted and the preset has
 *   `pdfStandard === 'PDFX4'`, its `pdfx4OutputIntent` and `spotColorPolicy`
 *   are used.
 * - `outputMode`: request only (presets have no output-mode field).
 * - `resolvedFromPresetUid`: always the preset's UID.
 *
 * @param preset - Output preset to resolve.
 * @param options - Optional explicit request options (higher priority).
 * @returns Effective output options with `resolvedFromPresetUid`.
 * @throws {HttpError} 422 `PRESET_OPTION_CONFLICT` when the preset uses `PDFX4`
 *   without `enablePressPdf`, with `enableTiff`, with a `null`/unknown
 *   `pdfx4OutputIntent` (and no request `pdfx4` override), or with an invalid
 *   `spotColorPolicy` that would be inherited.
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
  const resolvedPrintMarks =
    options?.printMarks !== undefined
      ? options.printMarks
      : resolvePresetPrintMarks(preset);
  const hasPrintMarks = Object.keys(resolvedPrintMarks).length > 0;

  const presetIsPdfx4 = preset.pdfStandard === "PDFX4";
  const needsPresetPolicy = presetIsPdfx4
    && (options?.pdfx4 === undefined || options.pdfx4.spotColorPolicy === undefined);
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
    };
  } else if (presetIsPdfx4) {
    const pdfx4Error = validatePdfx4OutputState({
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

  return {
    ...(hasPrintMarks && { printMarks: resolvedPrintMarks }),
    ...(options?.outputMode !== undefined && { outputMode: options.outputMode }),
    ...(resolvedPdfx4 !== undefined && { pdfx4: resolvedPdfx4 }),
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
