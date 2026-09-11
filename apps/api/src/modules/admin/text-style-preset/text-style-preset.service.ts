import { prisma } from "@paper-gen/db";
import { createLogger, ErrorCode } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { MEDIA_SCOPE_INCLUDE, formatMediaScoped } from "@/lib/media-scope";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateTextStylePresetRequest, UpdateTextStylePresetRequest, TextStylePresetListQuery } from "@paper-gen/dto";

const logger = createLogger("TextStylePresetService");

export class TextStylePresetService {
  getAll = async (companyUid: string, query: TextStylePresetListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: MEDIA_SCOPE_INCLUDE,
        })
      : await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: MEDIA_SCOPE_INCLUDE,
        });

    const total = await prisma.textStylePresetInfo.count({ where });

    return { items: items.map(formatMediaScoped), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.textStylePresetInfo.findUnique({ where: { uid }, include: MEDIA_SCOPE_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "TextStylePreset not found", ErrorCode.NOT_FOUND);
    }
    return formatMediaScoped(entity);
  };

  create = async (companyUid: string, dto: CreateTextStylePresetRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.textStylePresetInfo.create({
        data: {
          mediaUid: dto.mediaUid,
          name: dto.name,
          data: dto.data,
          sort: dto.sort,
          isUse: dto.isUse,
        },
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("TextStylePreset created", { uid: entity.uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateTextStylePresetRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.data !== undefined && { data: dto.data }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.textStylePresetInfo.update({
        where: { uid },
        data,
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("TextStylePreset updated", { uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.textStylePresetInfo.delete({ where: { uid } });
    logger.log("TextStylePreset deleted", { uid });
  };
}