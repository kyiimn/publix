import { Prisma, isPrismaError, prisma } from "@publix/cts-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import {
  OUTPUT_CONFLICT_ERROR_MESSAGE,
  OUTPUT_CONFLICT_MAX_ATTEMPTS,
  PRESS_TIFF_CONFLICT_MESSAGE,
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
  DEFAULT_LIMIT,
  type CreateOutputInfoRequest,
  type OutputInfoListQuery,
  type OutputInfoResponse,
  type OutputTarget,
  type UpdateOutputInfoRequest,
} from "@publix/cts-dto";

const logger = createLogger("OutputInfoService");

const OUTPUT_INCLUDE = { company: { select: { name: true } } } as const;

/**
 * Convert a DTO target value to Prisma-compatible JSON input.
 * - `undefined` → omit (don't update the field)
 * - `null` → `Prisma.DbNull` (set the JSON column to SQL NULL)
 * - object → pass through as JSON
 *
 * @param value - The target value from the DTO
 * @returns Prisma-compatible value for a `Json?` column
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
 * Convert a Prisma JSON column value to a typed target object or `null`.
 * Prisma returns `Prisma.DbNull` for SQL NULL in JSON columns.
 * Malformed legacy JSON (including malformed plain objects) logs a warning
 * and returns `null` without unsafe casting.
 *
 * @param value - The raw value from Prisma's JSON column
 * @param context - Record UID and field name for warning diagnostics
 * @returns Typed {@link OutputTarget} or `null`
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

type OutputInfoWithCompany = Prisma.OutputInfoGetPayload<{ include: typeof OUTPUT_INCLUDE }>;

/**
 * Validates and normalizes a raw `pdf_standard` DB column value.
 * Legacy `null` / `undefined` values normalize to `'NONE'`; unknown non-null
 * strings are rejected loudly with HTTP 500 instead of silently downgrading.
 *
 * @param raw - Raw `pdf_standard` DB value.
 * @param uid - Owning OutputInfo UID for error context.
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

const normalizeSpotColorPolicy = (raw: string | null | undefined, uid: string): SpotColorPolicySetting => {
  try {
    return normalizeSpotColorPolicyValue(raw, `uid=${uid}`);
  } catch (error) {
    logger.error("Unsupported spotColorPolicy value in DB", { uid, raw });
    throw new HttpError(500, formatErrorMessage(error), ErrorCode.INTERNAL_ERROR);
  }
};

/**
 * Format a Prisma row into an {@link OutputInfoResponse}, converting `DbNull` → `null`
 * and timestamps to ISO 8601 strings.
 *
 * @param row - Prisma result row with included company relation
 * @returns API response object with `companyName` and normalized JSON/date fields
 * @throws {HttpError} 500 when the stored `pdfStandard` or `spotColorPolicy` value is invalid.
 */
const formatOutputInfo = (row: OutputInfoWithCompany): OutputInfoResponse => {
  const { company, ...rest } = row;
  const pdfStandard = normalizePdfStandard(rest.pdfStandard, rest.uid);
  const spotColorPolicy: SpotColorPolicySetting =
    pdfStandard === "NONE"
      ? "convert-to-process"
      : normalizeSpotColorPolicy(rest.spotColorPolicy, rest.uid);
  return {
    uid: rest.uid,
    companyUid: rest.companyUid,
    companyName: company.name,
    name: rest.name,
    enablePdf: rest.enablePdf,
    enablePressPdf: rest.enablePressPdf,
    enableTiff: rest.enableTiff,
    enableCropMarks: rest.enableCropMarks,
    enableBleedMarks: rest.enableBleedMarks,
    pdfStandard,
    pdfx4OutputIntent:
      pdfStandard === "PDFX4" || pdfStandard === "PDFX1A" ? (rest.pdfx4OutputIntent ?? null) : null,
    spotColorPolicy,
    pdfx1aFlattenDpi: pdfStandard === "PDFX1A" ? (rest.pdfx1aFlattenDpi ?? null) : null,
    pdfx1aFlattenQuality: pdfStandard === "PDFX1A" ? (rest.pdfx1aFlattenQuality ?? null) : null,
    pdfTarget: fromPrismaJson(rest.pdfTarget, { uid: rest.uid, field: "pdfTarget" }),
    pressPdfTarget: fromPrismaJson(rest.pressPdfTarget, { uid: rest.uid, field: "pressPdfTarget" }),
    tiffTarget: fromPrismaJson(rest.tiffTarget, { uid: rest.uid, field: "tiffTarget" }),
    createdAt: rest.createdAt.toISOString(),
    updatedAt: rest.updatedAt.toISOString(),
  };
};

/**
 * Validates the output mode mutual exclusion and PDF/X effective state contract
 * using shared `@publix/dto` logic.
 *
 * Note on HTTP status distinction: CTS returns `400 VALIDATION_ERROR` for
 * `enablePressPdf && enableTiff` directly within this service's input contract,
 * whereas DTP delegates to `assertPresetFieldConflicts` which returns
 * `422 PRESET_OPTION_CONFLICT` to match its preset-resolution contract.
 *
 * @param state - Effective state after merging the request with stored values.
 * @returns Nothing when valid.
 * @throws {HttpError} 400 `VALIDATION_ERROR` when `enablePressPdf` and `enableTiff`
 *   are both enabled, or when a PDF/X standard (`PDFX4` / `PDFX1A`) is combined with
 *   TIFF, press PDF disabled, or a missing/unknown OutputIntent preset.
 */
const assertValidPdfxOutputState = (state: PdfxOutputConfigState): void => {
  if (state.enablePressPdf && state.enableTiff) {
    throw new HttpError(400, PRESS_TIFF_CONFLICT_MESSAGE, ErrorCode.VALIDATION_ERROR);
  }
  const error = validatePdfxOutputState(state);
  if (error !== null) {
    throw new HttpError(400, error, ErrorCode.VALIDATION_ERROR);
  }
};

export class OutputInfoService {
  /**
   * Lists company-scoped output info entries with optional pagination and name search.
   *
   * @param companyUid - Owning company UID.
   * @param query - Pagination, sorting, and search query.
   * @returns Paginated output info list and total count.
   * @throws {HttpError} 500 if a stored row has an unknown `pdfStandard`; propagates Prisma errors.
   */
  getAll = async (
    companyUid: string,
    query: OutputInfoListQuery,
  ): Promise<{ items: OutputInfoResponse[]; total: number; page?: number; limit?: number }> => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page !== undefined ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit !== undefined
      ? await prisma.outputInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
          include: OUTPUT_INCLUDE,
        })
      : await prisma.outputInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: OUTPUT_INCLUDE,
        });

    const total = await prisma.outputInfo.count({ where });

    return {
      items: items.map(formatOutputInfo),
      total,
      ...(page !== undefined && { page }),
      ...(effectiveLimit !== undefined && { limit: effectiveLimit }),
    };
  };

  /**
   * Fetches a single company-scoped output info record by UID.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Output info UID.
   * @returns Formatted output info record.
   * @throws {HttpError} 404 when the record does not exist or belongs to another company;
   *   500 when the stored `pdfStandard` value is invalid.
   */
  getByUid = async (companyUid: string, uid: string): Promise<OutputInfoResponse> => {
    const row = await prisma.outputInfo.findUnique({ where: { uid }, include: OUTPUT_INCLUDE });
    if (!row || row.companyUid !== companyUid) {
      throw new HttpError(404, "전송 정보를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    return formatOutputInfo(row);
  };

  /**
   * Creates a company-scoped output info record after validating PDF/X invariants.
   *
   * @param companyUid - Owning company UID.
   * @param dto - Create payload matching `CreateOutputInfoRequest`.
   * @returns Formatted created record.
   * @throws {HttpError} 400 on invalid PDF/X state, or mapped Prisma constraint errors.
   */
  create = async (companyUid: string, dto: CreateOutputInfoRequest): Promise<OutputInfoResponse> => {
    const pdfStandard: PdfStandard = dto.pdfStandard;
    const pdfx4OutputIntent =
      pdfStandard === "PDFX4" || pdfStandard === "PDFX1A" ? (dto.pdfx4OutputIntent ?? null) : null;
    const spotColorPolicy: SpotColorPolicySetting =
      pdfStandard === "NONE" ? "convert-to-process" : (dto.spotColorPolicy ?? "convert-to-process");
    const pdfx1aFlattenDpi = pdfStandard === "PDFX1A" ? (dto.pdfx1aFlattenDpi ?? null) : null;
    const pdfx1aFlattenQuality = pdfStandard === "PDFX1A" ? (dto.pdfx1aFlattenQuality ?? null) : null;
    assertValidPdfxOutputState({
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
      const row = await prisma.outputInfo.create({
        data: {
          companyUid,
          name: dto.name,
          enablePdf: dto.enablePdf,
          enablePressPdf: dto.enablePressPdf,
          enableTiff: dto.enableTiff,
          enableCropMarks: dto.enableCropMarks,
          enableBleedMarks: dto.enableBleedMarks,
          ...(pdfTarget !== undefined && { pdfTarget }),
          ...(pressPdfTarget !== undefined && { pressPdfTarget }),
          ...(tiffTarget !== undefined && { tiffTarget }),
          pdfStandard,
          pdfx4OutputIntent,
          spotColorPolicy,
          pdfx1aFlattenDpi,
          pdfx1aFlattenQuality,
        },
        include: OUTPUT_INCLUDE,
      });
      logger.log("OutputInfo created", { uid: row.uid });
      return formatOutputInfo(row);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "이름", companyUid: "업체" });
    }
  };

  /**
   * Updates a company-scoped output info record with optimistic concurrency control
   * over `updatedAt` and scalar fields (output flags, marks, name, and PDF/X settings)
   * so concurrent JSON target edits also conflict cleanly.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Output info UID.
   * @param dto - Partial update payload.
   * @returns Formatted updated record.
   * @throws {HttpError} 404 when missing, 400 on invalid PDF/X state, 409 on conflict,
   *   500 when the stored `pdfStandard` value is invalid.
   */
  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateOutputInfoRequest,
  ): Promise<OutputInfoResponse> => {
    for (let attempt = 0; attempt < OUTPUT_CONFLICT_MAX_ATTEMPTS; attempt++) {
      const existing = await prisma.outputInfo.findUnique({ where: { uid }, include: OUTPUT_INCLUDE });
      if (!existing || existing.companyUid !== companyUid) {
        throw new HttpError(404, "전송 정보를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      const currentIntent = existing.pdfx4OutputIntent ?? null;
      const currentFlattenDpi = existing.pdfx1aFlattenDpi ?? null;
      const currentFlattenQuality = existing.pdfx1aFlattenQuality ?? null;
      const nextPress = dto.enablePressPdf !== undefined ? dto.enablePressPdf : existing.enablePressPdf;
      const nextTiff = dto.enableTiff !== undefined ? dto.enableTiff : existing.enableTiff;
      const nextStandard: PdfStandard = dto.pdfStandard !== undefined
        ? dto.pdfStandard
        : normalizePdfStandard(existing.pdfStandard, existing.uid);
      const nextSpotColorPolicy: SpotColorPolicySetting =
        nextStandard === "NONE"
          ? "convert-to-process"
          : dto.spotColorPolicy !== undefined
            ? dto.spotColorPolicy
            : normalizeSpotColorPolicy(existing.spotColorPolicy, existing.uid);
      let nextIntent: string | null;
      let nextFlattenDpi: number | null;
      let nextFlattenQuality: number | null;
      if (nextStandard === "PDFX1A") {
        nextIntent = dto.pdfx4OutputIntent !== undefined ? dto.pdfx4OutputIntent : currentIntent;
        nextFlattenDpi = dto.pdfx1aFlattenDpi !== undefined ? dto.pdfx1aFlattenDpi : currentFlattenDpi;
        nextFlattenQuality = dto.pdfx1aFlattenQuality !== undefined ? dto.pdfx1aFlattenQuality : currentFlattenQuality;
      } else if (nextStandard === "PDFX4") {
        nextIntent = dto.pdfx4OutputIntent !== undefined ? dto.pdfx4OutputIntent : currentIntent;
        nextFlattenDpi = null;
        nextFlattenQuality = null;
      } else {
        nextIntent = null;
        nextFlattenDpi = null;
        nextFlattenQuality = null;
      }
      assertValidPdfxOutputState({
        enablePressPdf: nextPress,
        enableTiff: nextTiff,
        pdfStandard: nextStandard,
        pdfx4OutputIntent: nextIntent,
        pdfx1aFlattenDpi: nextFlattenDpi,
        pdfx1aFlattenQuality: nextFlattenQuality,
      });

      const data: Prisma.OutputInfoUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.enablePdf !== undefined) data.enablePdf = dto.enablePdf;
      if (dto.enablePressPdf !== undefined) data.enablePressPdf = dto.enablePressPdf;
      if (dto.enableTiff !== undefined) data.enableTiff = dto.enableTiff;
      if (dto.enableCropMarks !== undefined) data.enableCropMarks = dto.enableCropMarks;
      if (dto.enableBleedMarks !== undefined) data.enableBleedMarks = dto.enableBleedMarks;
      const pdfTarget = toPrismaJson(dto.pdfTarget);
      if (pdfTarget !== undefined) data.pdfTarget = pdfTarget;
      const pressPdfTarget = toPrismaJson(dto.pressPdfTarget);
      if (pressPdfTarget !== undefined) data.pressPdfTarget = pressPdfTarget;
      const tiffTarget = toPrismaJson(dto.tiffTarget);
      if (tiffTarget !== undefined) data.tiffTarget = tiffTarget;
      if (
        dto.pdfStandard !== undefined ||
        dto.pdfx4OutputIntent !== undefined ||
        dto.spotColorPolicy !== undefined ||
        dto.pdfx1aFlattenDpi !== undefined ||
        dto.pdfx1aFlattenQuality !== undefined
      ) {
        data.pdfStandard = nextStandard;
        data.pdfx4OutputIntent = nextIntent;
        data.spotColorPolicy = nextSpotColorPolicy;
        data.pdfx1aFlattenDpi = nextFlattenDpi;
        data.pdfx1aFlattenQuality = nextFlattenQuality;
      }
      try {
        const row = await prisma.outputInfo.update({
          where: {
            uid,
            companyUid,
            name: existing.name,
            enablePdf: existing.enablePdf,
            enablePressPdf: existing.enablePressPdf,
            enableTiff: existing.enableTiff,
            enableCropMarks: existing.enableCropMarks,
            enableBleedMarks: existing.enableBleedMarks,
            pdfStandard: existing.pdfStandard ?? null,
            pdfx4OutputIntent: existing.pdfx4OutputIntent ?? null,
            spotColorPolicy: existing.spotColorPolicy ?? null,
            pdfx1aFlattenDpi: existing.pdfx1aFlattenDpi ?? null,
            pdfx1aFlattenQuality: existing.pdfx1aFlattenQuality ?? null,
            updatedAt: existing.updatedAt,
          },
          data,
          include: OUTPUT_INCLUDE,
        });
        logger.log("OutputInfo updated", { uid });
        return formatOutputInfo(row);
      } catch (error) {
        if (isPrismaError(error) && error.code === "P2025") {
          if (attempt < OUTPUT_CONFLICT_MAX_ATTEMPTS - 1) continue;
          throw new HttpError(409, OUTPUT_CONFLICT_ERROR_MESSAGE, ErrorCode.VERSION_CONFLICT);
        }
        throwPrismaAsHttpError(error, { name: "이름", companyUid: "업체" });
      }
    }
    throw new HttpError(409, OUTPUT_CONFLICT_ERROR_MESSAGE, ErrorCode.VERSION_CONFLICT);
  };

  /**
   * Deletes a company-scoped output info record.
   *
   * Checks existence and ownership via minimal column projection so rows with
   * corrupt `pdfStandard` values can still be removed instead of throwing 500.
   *
   * @param companyUid - Owning company UID.
   * @param uid - Output info UID.
   * @returns Nothing.
   * @throws {HttpError} 404 when the record does not exist or belongs to another company.
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await prisma.outputInfo.findUnique({
      where: { uid },
      select: { uid: true, companyUid: true },
    });
    if (!existing || existing.companyUid !== companyUid) {
      throw new HttpError(404, "전송 정보를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    try {
      await prisma.outputInfo.delete({ where: { uid, companyUid } });
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "이름", companyUid: "업체" });
    }
    logger.log("OutputInfo deleted", { uid });
  };
}
