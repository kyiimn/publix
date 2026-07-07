import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateAdRequest, UpdateAdRequest, AdListQuery } from "@paper-gen/dto";

const logger = createLogger("AdService");

export class AdService {
  getAll = async (mediaUid: string, query: AdListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const [items, total] = await Promise.all([
      prisma.adInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.adInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const ad = await prisma.adInfo.findUnique({ where: { uid } });
    if (!ad || ad.mediaUid !== mediaUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    return ad;
  };

  create = async (mediaUid: string, dto: CreateAdRequest) => {
    try {
      const ad = await prisma.adInfo.create({
        data: {
          name: dto.name,
          ...(dto.description !== undefined && { description: dto.description }),
          height: dto.height,
          width: dto.width,
          isUse: dto.isUse,
          sort: dto.sort,
          mediaUid,
        },
      });
      logger.log("Ad created", { uid: ad.uid });
      return ad;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateAdRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const ad = await prisma.adInfo.update({
        where: { uid },
        data,
      });
      logger.log("Ad updated", { uid });
      return ad;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.adInfo.delete({ where: { uid } });
    logger.log("Ad deleted", { uid });
  };
}