import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateAdRegionRequest, UpdateAdRegionRequest, AdRegionListQuery } from "@paper-gen/dto";

const logger = createLogger("AdRegionService");

const AD_REGION_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatAdRegion = (adRegion: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = adRegion;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class AdRegionService {
  getAll = async (companyUid: string, query: AdRegionListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { code: { contains: search, mode: "insensitive" as const } },
        ],
      }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.adRegionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: AD_REGION_INCLUDE,
        })
      : await prisma.adRegionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: AD_REGION_INCLUDE,
        });

    const total = await prisma.adRegionInfo.count({ where });

    return { items: items.map(formatAdRegion), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.adRegionInfo.findUnique({ where: { uid }, include: AD_REGION_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdRegion not found", "NOT_FOUND");
    }
    return formatAdRegion(entity);
  };

  create = async (companyUid: string, dto: CreateAdRegionRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.adRegionInfo.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: AD_REGION_INCLUDE,
      });
      logger.log("AdRegion created", { uid: entity.uid });
      return formatAdRegion(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateAdRegionRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.adRegionInfo.update({
        where: { uid },
        data,
        include: AD_REGION_INCLUDE,
      });
      logger.log("AdRegion updated", { uid });
      return formatAdRegion(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.adRegionInfo.delete({ where: { uid } });
    logger.log("AdRegion deleted", { uid });
  };
}