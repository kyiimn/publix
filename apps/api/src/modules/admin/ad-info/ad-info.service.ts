import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateAdInfoRequest, UpdateAdInfoRequest, AdInfoListQuery } from "@paper-gen/dto";

const logger = createLogger("AdInfoService");

const AD_INFO_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatAdInfo = (adInfo: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = adInfo;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class AdInfoService {
  getAll = async (companyUid: string, query: AdInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.adInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: AD_INFO_INCLUDE,
        })
      : await prisma.adInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: AD_INFO_INCLUDE,
        });

    const total = await prisma.adInfo.count({ where });

    return { items: items.map(formatAdInfo), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const adInfo = await prisma.adInfo.findUnique({ where: { uid }, include: AD_INFO_INCLUDE });
    if (!adInfo || adInfo.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdInfo not found", "NOT_FOUND");
    }
    return formatAdInfo(adInfo);
  };

  create = async (companyUid: string, dto: CreateAdInfoRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const adInfo = await prisma.adInfo.create({
        data: {
          name: dto.name,
          ...(dto.description !== undefined && { description: dto.description }),
          height: dto.height,
          width: dto.width,
          isUse: dto.isUse,
          sort: dto.sort,
          mediaUid: dto.mediaUid,
        },
        include: AD_INFO_INCLUDE,
      });
      logger.log("AdInfo created", { uid: adInfo.uid });
      return formatAdInfo(adInfo);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateAdInfoRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const adInfo = await prisma.adInfo.update({
        where: { uid },
        data,
        include: AD_INFO_INCLUDE,
      });
      logger.log("AdInfo updated", { uid });
      return formatAdInfo(adInfo);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.adInfo.delete({ where: { uid } });
    logger.log("AdInfo deleted", { uid });
  };
}
