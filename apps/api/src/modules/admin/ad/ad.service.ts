import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateAdRequest, UpdateAdRequest, AdListQuery } from "@paper-gen/dto";

const logger = createLogger("AdService");

const AD_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatAd = (ad: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = ad;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class AdService {
  getAll = async (mediaUid: string, query: AdListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      mediaUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.adInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: AD_INCLUDE,
        })
      : await prisma.adInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: AD_INCLUDE,
        });

    const total = await prisma.adInfo.count({ where });

    return { items: items.map(formatAd), total, page, limit: effectiveLimit };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const ad = await prisma.adInfo.findUnique({ where: { uid }, include: AD_INCLUDE });
    if (!ad || ad.mediaUid !== mediaUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    return formatAd(ad);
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
        include: AD_INCLUDE,
      });
      logger.log("Ad created", { uid: ad.uid });
      return formatAd(ad);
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
        include: AD_INCLUDE,
      });
      logger.log("Ad updated", { uid });
      return formatAd(ad);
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