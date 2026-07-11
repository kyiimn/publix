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
  getAll = async (companyUid: string, query: AdListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.adInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: AD_INCLUDE,
        })
      : await prisma.adInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: AD_INCLUDE,
        });

    const total = await prisma.adInfo.count({ where });

    return { items: items.map(formatAd), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const ad = await prisma.adInfo.findUnique({ where: { uid }, include: AD_INCLUDE });
    if (!ad || ad.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    return formatAd(ad);
  };

  create = async (companyUid: string, dto: CreateAdRequest) => {
    try {
      const ad = await prisma.adInfo.create({
        data: {
          name: dto.name,
          ...(dto.description !== undefined && { description: dto.description }),
          height: dto.height,
          width: dto.width,
          position: dto.position,
          isUse: dto.isUse,
          sort: dto.sort,
          mediaUid: dto.mediaUid,
        },
        include: AD_INCLUDE,
      });
      logger.log("Ad created", { uid: ad.uid });
      return formatAd(ad);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateAdRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.position !== undefined && { position: dto.position }),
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

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.adInfo.delete({ where: { uid } });
    logger.log("Ad deleted", { uid });
  };
}