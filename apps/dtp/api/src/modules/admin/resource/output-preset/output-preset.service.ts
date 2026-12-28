import { Prisma, isPrismaError, prisma, type OutputPreset } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import {
  OUTPUT_CONFLICT_ERROR_MESSAGE,
  OUTPUT_CONFLICT_MAX_ATTEMPTS,
  formatErrorMessage,
  normalizePdfStandardValue,
  normalizeSpotColorPolicyValue,
  parseStoredOutputTarget,
  validatePdfxOutputState,
  type PdfStandard,
  type PdfxOutputConfigState,
  type SpotColorPolicySetting,
} from "@publix/dto";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertPresetFieldConflicts,
  DEFAULT_LIMIT,
  normalizeDtpPdfx1aVersionValue,
  type CreateOutputPresetRequest,
  type DtpPdfx1aVersion,
  type OutputPresetListQuery,
  type OutputPresetResponse,
  type OutputTarget,
  type UpdateOutputPresetRequest,
} from "@publix/dtp-dto";

const logger = createLogger("OutputPresetService");

/**
 * Converts a DTO target value to Prisma-compatible JSON input.
 *
 * @param value - Target value from the DTO (`undefined` omits, `null` stores SQL NULL).
 * @returns Prisma-compatible JSON value, `Prisma.DbNull`, or `undefined`.
 * @throws This function does not throw.
 */
const toPrismaJson = (
  value: OutputTarget | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value satisfies Prisma.InputJsonObject;
};

/**
 * Converts a Prisma JSON column value to a typed target object or `null`.
 * Malformed legacy JSON (including malformed plain objects) logs a warning
 * and returns `null` without unsafe casting.
 *
 * @param value - Raw value from Prisma's JSON column.
 * @param context - Record UID and field name for warning diagnostics.
 * @returns Parsed {@link OutputTarget} or `null`.
 * @throws This function does not throw.
 */
const fromPrismaJson = (
  value: unknown,
  context: { uid: string; field: string },
): OutputTarget | null => {
  const result = parseStoredOutputTarget(value === Prisma.DbNull ? null : value);
  if (result.invalid) {
    logger.warn("Malformed legacy OutputTarget JSON in DB", {
      uid: context.uid,
      field: context.field,
      issues: result.issues,
    });
    return null;
  }
  return result.target;
};

/**
 * Validates the PDF/X effective state contract using shared `@publix/dto` logic.
 *
 * Note on HTTP status distinction: DTP calls `assertPresetFieldConflicts` first
 * (returning `422 PRESET_OPTION_CONFLICT` for `enablePressPdf && enableTiff` to
 * match the `preset-resolution` contract), while other PDF/X state violations
 * throw `400 VALIDATION_ERROR`. CTS returns `400 VALIDATION_ERROR` for both.
 *
 * @param state - Effective state after merging the request with stored values.
 * @returns Nothing when valid.
 * @throws {HttpError} 400 when a PDF/X standard (`PDFX4` / `PDFX1A`) violates
 *   effective state invariants.
 */
const assertValidOutputPresetState = (state: PdfxOutputConfigState): void => {
  const error = validatePdfxOutputState(state);
  if (error !== null) {
    throw new HttpError(400, error, ErrorCode.VALIDATION_ERROR);
  }
};

/**
 * Validates and normalizes a raw `pdf_standard` DB column value.
 * Legacy `null` / `undefined` values normalize to `'NONE'`; unknown non-null
 * strings are rejected loudly with HTTP 500 instead of silently downgrading.
 *
 * @param raw - Raw `pdf_standard` DB value.
 * @param uid - Owning OutputPreset UID for error context.
 * @returns Normalized {@link PdfStandard}.
 * @throws {HttpError} 500 `INTERNAL_ERROR` when `raw` is an unknown non-null string.
 */
const normalizePdfStandard = (raw: string | null | undefined, uid: string): PdfStandard => {
  try {
    return normalizePdfStandardValue(raw, `uid=${uid}`);
  } catch (error) {
    logger.error("Unsupported pdfStandard value in DB", { uid, raw });
    throw new HttpError(500, formatErrorMessage(error), ErrorCode.INTERNAL_ERROR);
  }
};

/**
 * Validates and normalizes a raw `spot_color_policy` DB column value.
 * Legacy `null` / `undefined` values normalize to `'convert-to-process'`;
 * unknown non-null strings are rejected loudly with HTTP 500 instead of
 * silently downgrading.
 *
 * @param raw - Raw `spot_color_policy` DB value.
 * @param uid - Owning OutputPreset UID for error context.
 * @returns Normalized {@link SpotColorPolicySetting}.
 * @throws {HttpError} 500 `INTERNAL_ERROR` when `raw` is an unknown non-null string.
 */
const normalizeSpotColorPolicy = (
  raw: string | null | undefined,
  uid: string,
): SpotColorPolicySetting => {
  try {
    return normalizeSpotColorPolicyValue(raw, `uid=${uid}`);
  } catch (error) {
    logger.error("Unsupported spotColorPolicy value in DB", { uid, raw });
    throw new HttpError(500, formatErrorMessage(error), ErrorCode.INTERNAL_ERROR);
  }
};

/**
 * Validates and normalizes a raw `pdfx1a_version` DB column value.
 * Legacy `null` / `undefined` values normalize to `null`; unknown non-null
 * strings are rejected loudly with HTTP 500 instead of silently downgrading.
 *
 * @param raw - Raw `pdfx1a_version` DB value.
 * @param uid - Owning OutputPreset UID for error context.
 * @returns Normalized {@link DtpPdfx1aVersion} or `null`.
 * @throws {HttpError} 500 `INTERNAL_ERROR` when `raw` is an unknown non-null string.
 */
const normalizePdfx1aVersion = (
  raw: string | null | undefined,
  uid: string,
): DtpPdfx1aVersion | null => {
  try {
    return normalizeDtpPdfx1aVersionValue(raw, `uid=${uid}`);
  } catch (error) {
    logger.error("Unsupported pdfx1aVersion value in DB", { uid, raw });
    throw new HttpError(500, formatErrorMessage(error), ErrorCode.INTERNAL_ERROR);
  }
};

/**
 * Formats a Prisma `OutputPreset` row into an API response, normalizing legacy
 * `null` columns to `NONE` / `convert-to-process` while preserving raw
 * `pdfx4OutputIntent` strings when `pdfStandard === 'PDFX4'` or `'PDFX1A'` so
 * clients can warn about unknown stored values. The PDF/X-1a version and
 * flatten fields are preserved only for `'PDFX1A'` and cleared to `null`
 * otherwise.
 *
 * @param preset - Prisma `OutputPreset` record.
 * @returns Normalized {@link OutputPresetResponse}.
 * @throws {HttpError} 500 when the stored `pdfStandard`, `spotColorPolicy`, or
 *   `pdfx1aVersion` value is invalid.
 */
export const formatOutputPreset = (preset: OutputPreset): OutputPresetResponse => {
  const pdfStandard = normalizePdfStandard(preset.pdfStandard, preset.uid);
  const rawSpotColorPolicy = normalizeSpotColorPolicy(preset.spotColorPolicy, preset.uid);
  const rawPdfx1aVersion = normalizePdfx1aVersion(preset.pdfx1aVersion, preset.uid);
  const isPdfx = pdfStandard === "PDFX4" || pdfStandard === "PDFX1A";
  const pdfx4OutputIntent = isPdfx ? (preset.pdfx4OutputIntent ?? null) : null;
  const spotColorPolicy: SpotColorPolicySetting =
    isPdfx ? rawSpotColorPolicy : "convert-to-process";
  const pdfx1aVersion = pdfStandard === "PDFX1A" ? rawPdfx1aVersion : null;
  const pdfx1aFlattenDpi = pdfStandard === "PDFX1A" ? (preset.pdfx1aFlattenDpi ?? null) : null;
  const pdfx1aFlattenQuality = pdfStandard === "PDFX1A" ? (preset.pdfx1aFlattenQuality ?? null) : null;
  return {
    uid: preset.uid,
    companyUid: preset.companyUid,
    name: preset.name,
    enablePdf: preset.enablePdf,
    enablePressPdf: preset.enablePressPdf,
    enableTiff: preset.enableTiff,
    enableCropMarks: preset.enableCropMarks,
    enableBleedMarks: preset.enableBleedMarks,
    pdfTarget: fromPrismaJson(preset.pdfTarget, { uid: preset.uid, field: "pdfTarget" }),
    pressPdfTarget: fromPrismaJson(preset.pressPdfTarget, { uid: preset.uid, field: "pressPdfTarget" }),
    tiffTarget: fromPrismaJson(preset.tiffTarget, { uid: preset.uid, field: "tiffTarget" }),
    pdfStandard,
    pdfx4OutputIntent,
    spotColorPolicy,
    pdfx1aVersion,
    pdfx1aFlattenDpi,
    pdfx1aFlattenQuality,
    createdAt: preset.createdAt.toISOString(),
    updatedAt: preset.updatedAt.toISOString(),
  };
};

export class OutputPresetService {
  /**
   * Lists company-scoped output presets with optional pagination and name search.
   *
   * @param companyUid - Owning company UID.
   * @param query - Pagination, sorting, and search query.
   * @returns Paginated list of normalized presets and total count.
   * @throws {HttpError} 500 if a stored row has an unknown `pdfStandard`; propagates Prisma errors.
   */
  getAll = async (
    companyUid: string,
    query: OutputPresetListQuery,
  ): Promise<{ items: OutputPresetResponse[]; total: number; page?: number; limit?: number }> => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page !== undefined ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const [rows, total] = await Promise.all([
      effectiveLimit !== undefined
        ? prisma.outputPreset.findMany({
            where,
            orderBy: { [sortBy]: sortOrder },
            skip: ((page ?? 1) - 1) * effectiveLimit,
            take: effectiveLimit,
          })
        : prisma.outputPreset.findMany({ where, orderBy: { [sortBy]: sortOrder } }),
      prisma.outputPreset.count({ where }),
    ]);
    return {
      items: rows.map(formatOutputPreset),
      total,
      ...(page !== undefined && { page }),
      ...(effectiveLimit !== undefined && { limit: effectiveLimit }),
    };
  };

  /**
   * Fetches a single company-scoped output preset by UID.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Preset UID.
   * @returns Normalized output preset.
   * @throws {HttpError} 404 when missing or owned by another company.
   */
  getByUid = async (companyUid: string, uid: string): Promise<OutputPresetResponse> => {
    const preset = await prisma.outputPreset.findUnique({ where: { uid } });
    if (!preset || preset.companyUid !== companyUid) {
      throw new HttpError(404, "출력 프리셋을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    return formatOutputPreset(preset);
  };

  /**
   * Creates an output preset after validating PDF/X invariants.
   *
   * Note: `OutputPreset` has no `@@unique([companyUid, name])` constraint in Prisma;
   * any `P2002` unique violation maps to HTTP 422 `DUPLICATE` via `throwPrismaAsHttpError`.
   *
   * @param companyUid - Owning company UID.
   * @param dto - Create payload matching `CreateOutputPresetRequest`.
   * @returns Normalized created preset.
   * @throws {HttpError} 400 on invalid PDF/X state or mapped Prisma DB errors,
   *   422 on conflicting press PDF / TIFF flags (`PRESET_OPTION_CONFLICT`) or
   *   mapped unique constraint violations (`P2002`, `DUPLICATE`).
   */
  create = async (
    companyUid: string,
    dto: CreateOutputPresetRequest,
  ): Promise<OutputPresetResponse> => {
    assertPresetFieldConflicts(dto);
    const pdfStandard: PdfStandard = dto.pdfStandard;
    const isPdfx = pdfStandard === "PDFX4" || pdfStandard === "PDFX1A";
    const pdfx4OutputIntent = isPdfx ? (dto.pdfx4OutputIntent ?? null) : null;
    const spotColorPolicy: SpotColorPolicySetting =
      isPdfx && dto.spotColorPolicy === "preserve" ? "preserve" : "convert-to-process";
    const pdfx1aVersion = pdfStandard === "PDFX1A" ? (dto.pdfx1aVersion ?? null) : null;
    const pdfx1aFlattenDpi = pdfStandard === "PDFX1A" ? (dto.pdfx1aFlattenDpi ?? null) : null;
    const pdfx1aFlattenQuality = pdfStandard === "PDFX1A" ? (dto.pdfx1aFlattenQuality ?? null) : null;
    assertValidOutputPresetState({
      enablePressPdf: dto.enablePressPdf,
      enableTiff: dto.enableTiff,
      pdfStandard,
      pdfx4OutputIntent,
      pdfx1aFlattenDpi,
      pdfx1aFlattenQuality,
    });
    const pdfTarget = toPrismaJson(dto.pdfTarget);
    const pressPdfTarget = toPrismaJson(dto.pressPdfTarget);
    const tiffTarget = toPrismaJson(dto.tiffTarget);
    try {
      const preset = await prisma.outputPreset.create({
        data: {
          companyUid,
          name: dto.name,
          enablePdf: dto.enablePdf,
          enablePressPdf: dto.enablePressPdf,
          enableTiff: dto.enableTiff,
          enableCropMarks: dto.enableCropMarks,
          enableBleedMarks: dto.enableBleedMarks,
          pdfStandard,
          pdfx4OutputIntent,
          spotColorPolicy,
          pdfx1aVersion,
          pdfx1aFlattenDpi,
          pdfx1aFlattenQuality,
          ...(pdfTarget !== undefined && { pdfTarget }),
          ...(pressPdfTarget !== undefined && { pressPdfTarget }),
          ...(tiffTarget !== undefined && { tiffTarget }),
        },
      });
      logger.log("OutputPreset created", { uid: preset.uid });
      return formatOutputPreset(preset);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  /**
   * Updates an output preset with optimistic concurrency guarding `updatedAt`,
   * output-mode, and PDF/X columns (matching the CTS `OutputInfoService` contract)
   * so concurrent edits to JSON targets, `name`, `enablePdf`, and mark flags also conflict.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Preset UID.
   * @param dto - Partial update payload.
   * @returns Normalized updated preset.
   * @throws {HttpError} 404 when missing, 400/422 on invalid state, 409 on concurrent update conflict.
   */
  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateOutputPresetRequest,
  ): Promise<OutputPresetResponse> => {
    for (let attempt = 0; attempt < OUTPUT_CONFLICT_MAX_ATTEMPTS; attempt++) {
      const existingRow = await prisma.outputPreset.findUnique({ where: { uid } });
      if (!existingRow || existingRow.companyUid !== companyUid) {
        throw new HttpError(404, "출력 프리셋을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      const nextPress = dto.enablePressPdf ?? existingRow.enablePressPdf;
      const nextTiff = dto.enableTiff ?? existingRow.enableTiff;
      assertPresetFieldConflicts({ enablePressPdf: nextPress, enableTiff: nextTiff });
      const nextStandard: PdfStandard =
        dto.pdfStandard !== undefined
          ? dto.pdfStandard
          : normalizePdfStandard(existingRow.pdfStandard, uid);
      let nextIntent =
        dto.pdfx4OutputIntent !== undefined
          ? dto.pdfx4OutputIntent
          : existingRow.pdfx4OutputIntent;
      const existingPolicy =
        dto.pdfStandard === undefined && dto.spotColorPolicy === undefined
          ? normalizeSpotColorPolicy(existingRow.spotColorPolicy, uid)
          : undefined;
      let nextPolicy: SpotColorPolicySetting =
        nextStandard === "NONE"
          ? "convert-to-process"
          : dto.spotColorPolicy !== undefined
            ? dto.spotColorPolicy
            : existingPolicy ?? normalizeSpotColorPolicy(existingRow.spotColorPolicy, uid);
      if (nextStandard === "NONE") {
        nextIntent = null;
      }
      const nextPdfx1aVersion: DtpPdfx1aVersion | null =
        nextStandard === "PDFX1A"
          ? dto.pdfx1aVersion !== undefined
            ? dto.pdfx1aVersion
            : normalizePdfx1aVersion(existingRow.pdfx1aVersion, uid)
          : null;
      const nextFlattenDpi: number | null =
        nextStandard === "PDFX1A"
          ? dto.pdfx1aFlattenDpi !== undefined
            ? dto.pdfx1aFlattenDpi
            : existingRow.pdfx1aFlattenDpi
          : null;
      const nextFlattenQuality: number | null =
        nextStandard === "PDFX1A"
          ? dto.pdfx1aFlattenQuality !== undefined
            ? dto.pdfx1aFlattenQuality
            : existingRow.pdfx1aFlattenQuality
          : null;
      assertValidOutputPresetState({
        enablePressPdf: nextPress,
        enableTiff: nextTiff,
        pdfStandard: nextStandard,
        pdfx4OutputIntent: nextIntent,
        pdfx1aFlattenDpi: nextFlattenDpi,
        pdfx1aFlattenQuality: nextFlattenQuality,
      });
      const pdfTarget = toPrismaJson(dto.pdfTarget);
      const pressPdfTarget = toPrismaJson(dto.pressPdfTarget);
      const tiffTarget = toPrismaJson(dto.tiffTarget);
      try {
        const preset = await prisma.outputPreset.update({
          // Optimistic lock guards `updatedAt` alongside output-mode / PDF/X invariant columns
          // so concurrent edits to JSON targets, name, enablePdf, and mark flags also conflict.
          where: {
            uid,
            companyUid,
            name: existingRow.name,
            enablePdf: existingRow.enablePdf,
            enablePressPdf: existingRow.enablePressPdf,
            enableTiff: existingRow.enableTiff,
            enableCropMarks: existingRow.enableCropMarks,
            enableBleedMarks: existingRow.enableBleedMarks,
            pdfStandard: existingRow.pdfStandard ?? null,
            pdfx4OutputIntent: existingRow.pdfx4OutputIntent ?? null,
            spotColorPolicy: existingRow.spotColorPolicy ?? null,
            pdfx1aVersion: existingRow.pdfx1aVersion ?? null,
            pdfx1aFlattenDpi: existingRow.pdfx1aFlattenDpi ?? null,
            pdfx1aFlattenQuality: existingRow.pdfx1aFlattenQuality ?? null,
            updatedAt: existingRow.updatedAt,
          },
          data: {
            ...(dto.name !== undefined && { name: dto.name }),
            ...(dto.enablePdf !== undefined && { enablePdf: dto.enablePdf }),
            ...(dto.enablePressPdf !== undefined && { enablePressPdf: dto.enablePressPdf }),
            ...(dto.enableTiff !== undefined && { enableTiff: dto.enableTiff }),
            ...(dto.enableCropMarks !== undefined && { enableCropMarks: dto.enableCropMarks }),
            ...(dto.enableBleedMarks !== undefined && { enableBleedMarks: dto.enableBleedMarks }),
            ...((dto.pdfStandard !== undefined || dto.pdfx4OutputIntent !== undefined || dto.spotColorPolicy !== undefined || dto.pdfx1aVersion !== undefined || dto.pdfx1aFlattenDpi !== undefined || dto.pdfx1aFlattenQuality !== undefined) && {
              pdfStandard: nextStandard,
              pdfx4OutputIntent: nextIntent,
              spotColorPolicy: nextPolicy,
              pdfx1aVersion: nextPdfx1aVersion,
              pdfx1aFlattenDpi: nextFlattenDpi,
              pdfx1aFlattenQuality: nextFlattenQuality,
            }),
            ...(pdfTarget !== undefined && { pdfTarget }),
            ...(pressPdfTarget !== undefined && { pressPdfTarget }),
            ...(tiffTarget !== undefined && { tiffTarget }),
          },
        });
        logger.log("OutputPreset updated", { uid });
        return formatOutputPreset(preset);
      } catch (error) {
        if (isPrismaError(error) && error.code === "P2025") {
          if (attempt < OUTPUT_CONFLICT_MAX_ATTEMPTS - 1) continue;
          throw new HttpError(409, OUTPUT_CONFLICT_ERROR_MESSAGE, ErrorCode.VERSION_CONFLICT);
        }
        return throwPrismaAsHttpError(error, { name: "name" });
      }
    }
    throw new HttpError(409, OUTPUT_CONFLICT_ERROR_MESSAGE, ErrorCode.VERSION_CONFLICT);
  };

  /**
   * Deletes a company-scoped output preset.
   *
   * Checks existence and ownership via minimal column projection so rows with
   * corrupt `pdfStandard` or `spotColorPolicy` values can still be removed
   * instead of throwing 500.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Preset UID.
   * @returns Nothing.
   * @throws {HttpError} 404 when missing or owned by another company.
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await prisma.outputPreset.findUnique({
      where: { uid },
      select: { uid: true, companyUid: true },
    });
    if (!existing || existing.companyUid !== companyUid) {
      throw new HttpError(404, "출력 프리셋을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    try {
      await prisma.outputPreset.delete({ where: { uid, companyUid } });
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
    logger.log("OutputPreset deleted", { uid });
  };
}
