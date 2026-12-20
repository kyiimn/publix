import { Prisma, prisma, type OutputPreset } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertPresetFieldConflicts,
  DEFAULT_LIMIT,
  type CreateOutputPresetRequest,
  type OutputPresetListQuery,
  type OutputPresetResponse,
  type OutputTarget,
  type UpdateOutputPresetRequest,
} from "@publix/dtp-dto";

const logger = createLogger("OutputPresetService");

const toPrismaJson = (
  value: Record<string, unknown> | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as unknown as Prisma.InputJsonValue;
};

const fromPrismaJson = (value: unknown): OutputTarget | null => {
  if (value === null || value === Prisma.DbNull) return null;
  return value as OutputTarget;
};

export const formatOutputPreset = (preset: OutputPreset): OutputPresetResponse => ({
  uid: preset.uid,
  companyUid: preset.companyUid,
  name: preset.name,
  enablePdf: preset.enablePdf,
  enablePressPdf: preset.enablePressPdf,
  enableTiff: preset.enableTiff,
  enableCropMarks: preset.enableCropMarks,
  enableBleedMarks: preset.enableBleedMarks,
  pdfTarget: fromPrismaJson(preset.pdfTarget),
  pressPdfTarget: fromPrismaJson(preset.pressPdfTarget),
  tiffTarget: fromPrismaJson(preset.tiffTarget),
  createdAt: preset.createdAt.toISOString(),
  updatedAt: preset.updatedAt.toISOString(),
});

export class OutputPresetService {
  getAll = async (
    companyUid: string,
    query: OutputPresetListQuery,
  ): Promise<{ items: OutputPresetResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const rows = effectiveLimit
      ? await prisma.outputPreset.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.outputPreset.findMany({ where, orderBy: { [sortBy]: sortOrder } });
    const total = await prisma.outputPreset.count({ where });
    return { items: rows.map(formatOutputPreset), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<OutputPresetResponse> => {
    const preset = await prisma.outputPreset.findUnique({ where: { uid } });
    if (!preset || preset.companyUid !== companyUid) {
      throw new HttpError(404, "OutputPreset not found", ErrorCode.NOT_FOUND);
    }
    return formatOutputPreset(preset);
  };

  create = async (
    companyUid: string,
    dto: CreateOutputPresetRequest,
  ): Promise<OutputPresetResponse> => {
    assertPresetFieldConflicts(dto);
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
          ...(dto.pdfTarget !== undefined && {
            pdfTarget: toPrismaJson(dto.pdfTarget as Record<string, unknown> | null),
          }),
          ...(dto.pressPdfTarget !== undefined && {
            pressPdfTarget: toPrismaJson(dto.pressPdfTarget as Record<string, unknown> | null),
          }),
          ...(dto.tiffTarget !== undefined && {
            tiffTarget: toPrismaJson(dto.tiffTarget as Record<string, unknown> | null),
          }),
        },
      });
      logger.log("OutputPreset created", { uid: preset.uid });
      return formatOutputPreset(preset);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateOutputPresetRequest,
  ): Promise<OutputPresetResponse> => {
    const existing = await this.getByUid(companyUid, uid);
    assertPresetFieldConflicts({
      enablePressPdf: dto.enablePressPdf ?? existing.enablePressPdf,
      enableTiff: dto.enableTiff ?? existing.enableTiff,
    });
    try {
      const preset = await prisma.outputPreset.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.enablePdf !== undefined && { enablePdf: dto.enablePdf }),
          ...(dto.enablePressPdf !== undefined && { enablePressPdf: dto.enablePressPdf }),
          ...(dto.enableTiff !== undefined && { enableTiff: dto.enableTiff }),
          ...(dto.enableCropMarks !== undefined && { enableCropMarks: dto.enableCropMarks }),
          ...(dto.enableBleedMarks !== undefined && { enableBleedMarks: dto.enableBleedMarks }),
          ...(dto.pdfTarget !== undefined && {
            pdfTarget: toPrismaJson(dto.pdfTarget as Record<string, unknown> | null),
          }),
          ...(dto.pressPdfTarget !== undefined && {
            pressPdfTarget: toPrismaJson(dto.pressPdfTarget as Record<string, unknown> | null),
          }),
          ...(dto.tiffTarget !== undefined && {
            tiffTarget: toPrismaJson(dto.tiffTarget as Record<string, unknown> | null),
          }),
        },
      });
      return formatOutputPreset(preset);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.outputPreset.delete({ where: { uid } });
    logger.log("OutputPreset deleted", { uid });
  };
}
