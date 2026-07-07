import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateAdRegionRequest, UpdateAdRegionRequest, AdRegionListQuery } from "@paper-gen/dto";

const logger = createLogger("AdRegionService");

export class AdRegionService {
  getAll = async (mediaUid: string, query: AdRegionListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { code: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.adRegionInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.adRegionInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.adRegionInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "AdRegion not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateAdRegionRequest) => {
    try {
      const entity = await prisma.adRegionInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("AdRegion created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateAdRegionRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.adRegionInfo.update({
        where: { uid },
        data,
      });
      logger.log("AdRegion updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.adRegionInfo.delete({ where: { uid } });
    logger.log("AdRegion deleted", { uid });
  };
}