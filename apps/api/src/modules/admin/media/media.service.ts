import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateMediaRequest, UpdateMediaRequest, MediaListQuery } from "@paper-gen/dto";

const logger = createLogger("MediaService");

const MEDIA_INCLUDE = { company: { select: { name: true } } } as const;

type PrismaMedia = { company: { name: string }; publishDays: string; outputSetting: unknown; [k: string]: unknown };

const DEFAULT_OUTPUT_SETTING = { PDF_PC: false, PDF_PRESS: false, TIFF: false } as const;

const formatMedia = (media: PrismaMedia) => {
  const { company, ...rest } = media;
  const rawSetting = media.outputSetting as Record<string, unknown> | null | undefined;
  const outputSetting: { PDF_PC: boolean; PDF_PRESS: boolean; TIFF: boolean } = {
    PDF_PC: typeof rawSetting?.PDF_PC === 'boolean' ? rawSetting.PDF_PC : DEFAULT_OUTPUT_SETTING.PDF_PC,
    PDF_PRESS: typeof rawSetting?.PDF_PRESS === 'boolean' ? rawSetting.PDF_PRESS : DEFAULT_OUTPUT_SETTING.PDF_PRESS,
    TIFF: typeof rawSetting?.TIFF === 'boolean' ? rawSetting.TIFF : DEFAULT_OUTPUT_SETTING.TIFF,
  };
  return {
    ...rest,
    companyName: company.name,
    publishDays: media.publishDays ? media.publishDays.split(",").map(Number) : [],
    outputSetting,
  };
};

export class MediaService {
  getAll = async (companyUid: string, query: MediaListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.mediaInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: MEDIA_INCLUDE,
        })
      : await prisma.mediaInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: MEDIA_INCLUDE,
        });

    const total = await prisma.mediaInfo.count({ where });

    return { items: items.map(formatMedia), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const media = await prisma.mediaInfo.findUnique({ where: { uid }, include: MEDIA_INCLUDE });
    if (!media || media.companyUid !== companyUid) {
      throw new HttpError(404, "Media not found", "NOT_FOUND");
    }
    return formatMedia(media);
  };

  create = async (companyUid: string, dto: CreateMediaRequest) => {
    try {
      const media = await prisma.mediaInfo.create({
        data: {
          mediaId: dto.mediaId,
          name: dto.name,
          pressNum: dto.pressNum,
          ...(dto.serverJobTime !== undefined && { serverJobTime: dto.serverJobTime }),
          publishDays: dto.publishDays.join(","),
          outputSetting: dto.outputSetting ?? DEFAULT_OUTPUT_SETTING,
          isUse: dto.isUse,
          companyUid,
        },
        include: MEDIA_INCLUDE,
      });
      logger.log("Media created", { uid: media.uid });
      return formatMedia(media);
    } catch (error) {
      throwPrismaAsHttpError(error, { mediaId: "mediaId", companyUid: "companyUid" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateMediaRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.pressNum !== undefined && { pressNum: dto.pressNum }),
      ...(dto.serverJobTime !== undefined && { serverJobTime: dto.serverJobTime }),
      ...(dto.publishDays !== undefined && { publishDays: dto.publishDays.join(",") }),
      ...(dto.outputSetting !== undefined && { outputSetting: dto.outputSetting }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const media = await prisma.mediaInfo.update({
        where: { uid },
        data,
        include: MEDIA_INCLUDE,
      });
      logger.log("Media updated", { uid });
      return formatMedia(media);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.mediaInfo.delete({ where: { uid } });
    logger.log("Media deleted", { uid });
  };
}