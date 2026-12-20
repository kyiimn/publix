import { ErrorCode, HttpError } from "@publix/core";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import type { OutputTarget } from "../resource/resource.schema.js";
import type {
  ExportPdfOptionsDto,
  ExportPrintMarksDto,
} from "./output-job.schema.js";

/** Output options resolved from an output preset plus explicit request options. */
export type ResolvedOutputOptions = {
  printMarks?: ExportPrintMarksDto;
  outputMode?: "pages" | "spreads";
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
 * - `outputMode`: request only (presets have no output-mode field).
 * - `resolvedFromPresetUid`: always the preset's UID.
 *
 * @param preset - Output preset to resolve.
 * @param options - Optional explicit request options (higher priority).
 * @returns Effective output options with `resolvedFromPresetUid`.
 * @throws This function does not throw.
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
  const resolvedPrintMarks =
    options?.printMarks !== undefined
      ? options.printMarks
      : resolvePresetPrintMarks(preset);
  const hasPrintMarks = Object.keys(resolvedPrintMarks).length > 0;

  return {
    ...(hasPrintMarks && { printMarks: resolvedPrintMarks }),
    ...(options?.outputMode !== undefined && { outputMode: options.outputMode }),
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
      "Press PDF and TIFF output cannot both be enabled",
      ErrorCode.PRESET_OPTION_CONFLICT,
    );
  }
};
