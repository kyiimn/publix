import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { MEDIA_SCOPE_INCLUDE, formatMediaScoped } from "@/lib/media-scope";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateAdInfoRequest, UpdateAdInfoRequest, AdInfoListQuery } from "@paper-gen/dto";

const logger = createLogger("AdInfoService");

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
          include: MEDIA_SCOPE_INCLUDE,
        })
      : await prisma.adInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: MEDIA_SCOPE_INCLUDE,
        });

    const total = await prisma.adInfo.count({ where });

    return { items: items.map(formatMediaScoped), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const adInfo = await prisma.adInfo.findUnique({ where: { uid }, include: MEDIA_SCOPE_INCLUDE });
    if (!adInfo || adInfo.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdInfo not found", "NOT_FOUND");
    }
    return formatMediaScoped(adInfo);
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
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("AdInfo created", { uid: adInfo.uid });
      return formatMediaScoped(adInfo);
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
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("AdInfo updated", { uid });
      return formatMediaScoped(adInfo);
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
