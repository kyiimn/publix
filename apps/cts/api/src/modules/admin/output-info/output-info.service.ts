import { Prisma, prisma } from "@publix/cts-db";
import { createLogger } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT, type CreateOutputInfoRequest, type UpdateOutputInfoRequest, type OutputInfoListQuery } from "@publix/cts-dto";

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
 */
const toPrismaJson = (value: Record<string, unknown> | null | undefined): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as unknown as Prisma.InputJsonValue;
};

/**
 * Convert a Prisma JSON column value to a plain object or null for the API response.
 * Prisma returns `Prisma.DbNull` for SQL NULL in JSON columns.
 *
 * @param value - The raw value from Prisma's JSON column
 * @returns Plain object or null
 */
const fromPrismaJson = (value: unknown): Record<string, unknown> | null => {
  if (value === null || value === Prisma.DbNull) return null;
  return value as Record<string, unknown>;
};

type OutputInfoWithCompany = {
  uid: string;
  companyUid: string;
  name: string;
  enablePdf: boolean;
  enablePressPdf: boolean;
  enableTiff: boolean;
  enableCropMarks: boolean;
  enableBleedMarks: boolean;
  pdfTarget: unknown;
  pressPdfTarget: unknown;
  tiffTarget: unknown;
  createdAt: Date;
  updatedAt: Date;
  company: { name: string };
};

/**
 * Format a Prisma row into an API response, converting DbNull → null.
 *
 * @param row - Prisma result row with included company relation
 * @returns API response object with companyName and normalized JSON fields
 */
const formatOutputInfo = (row: OutputInfoWithCompany) => {
  const { company, ...rest } = row;
  return {
    ...rest,
    pdfTarget: fromPrismaJson(rest.pdfTarget),
    pressPdfTarget: fromPrismaJson(rest.pressPdfTarget),
    tiffTarget: fromPrismaJson(rest.tiffTarget),
    companyName: company.name,
  };
};

export class OutputInfoService {
  getAll = async (companyUid: string, query: OutputInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.outputInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: OUTPUT_INCLUDE,
        })
      : await prisma.outputInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: OUTPUT_INCLUDE,
        });

    const total = await prisma.outputInfo.count({ where });

    return { items: items.map(formatOutputInfo), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const row = await prisma.outputInfo.findUnique({ where: { uid }, include: OUTPUT_INCLUDE });
    if (!row || row.companyUid !== companyUid) {
      throw new HttpError(404, "OutputInfo not found", "NOT_FOUND");
    }
    return formatOutputInfo(row as unknown as OutputInfoWithCompany);
  };

  create = async (companyUid: string, dto: CreateOutputInfoRequest) => {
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
          pdfTarget: toPrismaJson(dto.pdfTarget as Record<string, unknown> | null | undefined),
          pressPdfTarget: toPrismaJson(dto.pressPdfTarget as Record<string, unknown> | null | undefined),
          tiffTarget: toPrismaJson(dto.tiffTarget as Record<string, unknown> | null | undefined),
        },
        include: OUTPUT_INCLUDE,
      });
      logger.log("OutputInfo created", { uid: row.uid });
      return formatOutputInfo(row as unknown as OutputInfoWithCompany);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateOutputInfoRequest) => {
    await this.getByUid(companyUid, uid);
    const data: Prisma.OutputInfoUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.enablePdf !== undefined) data.enablePdf = dto.enablePdf;
    if (dto.enablePressPdf !== undefined) data.enablePressPdf = dto.enablePressPdf;
    if (dto.enableTiff !== undefined) data.enableTiff = dto.enableTiff;
    if (dto.enableCropMarks !== undefined) data.enableCropMarks = dto.enableCropMarks;
    if (dto.enableBleedMarks !== undefined) data.enableBleedMarks = dto.enableBleedMarks;
    if (dto.pdfTarget !== undefined) data.pdfTarget = toPrismaJson(dto.pdfTarget as Record<string, unknown> | null | undefined);
    if (dto.pressPdfTarget !== undefined) data.pressPdfTarget = toPrismaJson(dto.pressPdfTarget as Record<string, unknown> | null | undefined);
    if (dto.tiffTarget !== undefined) data.tiffTarget = toPrismaJson(dto.tiffTarget as Record<string, unknown> | null | undefined);
    try {
      const row = await prisma.outputInfo.update({
        where: { uid },
        data,
        include: OUTPUT_INCLUDE,
      });
      logger.log("OutputInfo updated", { uid });
      return formatOutputInfo(row as unknown as OutputInfoWithCompany);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.outputInfo.delete({ where: { uid } });
    logger.log("OutputInfo deleted", { uid });
  };
}