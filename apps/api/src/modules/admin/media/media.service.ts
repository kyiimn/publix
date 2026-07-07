import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateMediaRequest, UpdateMediaRequest, MediaListQuery } from "@paper-gen/dto";

const logger = createLogger("MediaService");

export class MediaService {
  getAll = async (companyUid: string, query: MediaListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const skip = (page - 1) * limit;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const [items, total] = await Promise.all([
      prisma.mediaInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.mediaInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const media = await prisma.mediaInfo.findUnique({ where: { uid } });
    if (!media || media.companyUid !== companyUid) {
      throw new HttpError(404, "Media not found", "NOT_FOUND");
    }
    return media;
  };

  create = async (companyUid: string, dto: CreateMediaRequest) => {
    try {
      const media = await prisma.mediaInfo.create({
        data: {
          mediaId: dto.mediaId,
          name: dto.name,
          pressNum: dto.pressNum,
          ...(dto.serverJobTime !== undefined && { serverJobTime: dto.serverJobTime }),
          isUse: dto.isUse,
          companyUid,
        },
      });
      logger.log("Media created", { uid: media.uid });
      return media;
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
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const media = await prisma.mediaInfo.update({
        where: { uid },
        data,
      });
      logger.log("Media updated", { uid });
      return media;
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