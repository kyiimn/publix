import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateColorInfoRequest, UpdateColorInfoRequest, ColorInfoListQuery } from "@paper-gen/dto";

const logger = createLogger("ColorInfoService");

const COLOR_INFO_INCLUDE = { company: { select: { name: true } } } as const;

const formatColorInfo = (colorInfo: { company: { name: string }; [k: string]: unknown }) => {
  const { company, ...rest } = colorInfo;
  return { ...rest, companyName: company.name };
};

export class ColorInfoService {
  getAll = async (companyUid: string, query: ColorInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.colorInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: COLOR_INFO_INCLUDE,
        })
      : await prisma.colorInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: COLOR_INFO_INCLUDE,
        });

    const total = await prisma.colorInfo.count({ where });

    return { items: items.map(formatColorInfo), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const colorInfo = await prisma.colorInfo.findUnique({ where: { uid }, include: COLOR_INFO_INCLUDE });
    if (!colorInfo || colorInfo.companyUid !== companyUid) {
      throw new HttpError(404, "ColorInfo not found", "NOT_FOUND");
    }
    return formatColorInfo(colorInfo);
  };

  getMeta = async (companyUid: string): Promise<{ updatedAt: Date }> => {
    const result = await prisma.colorInfo.aggregate({
      where: { companyUid },
      _max: { updatedAt: true },
    });
    return { updatedAt: result._max.updatedAt ?? new Date(0) };
  };

  create = async (companyUid: string, dto: CreateColorInfoRequest) => {
    try {
      const colorInfo = await prisma.colorInfo.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          cyan: dto.cyan,
          magenta: dto.magenta,
          yellow: dto.yellow,
          black: dto.black,
          sort: dto.sort,
          isUse: dto.isUse,
          companyUid,
        },
        include: COLOR_INFO_INCLUDE,
      });
      logger.log("ColorInfo created", { uid: colorInfo.uid });
      return formatColorInfo(colorInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateColorInfoRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.cyan !== undefined && { cyan: dto.cyan }),
      ...(dto.magenta !== undefined && { magenta: dto.magenta }),
      ...(dto.yellow !== undefined && { yellow: dto.yellow }),
      ...(dto.black !== undefined && { black: dto.black }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const colorInfo = await prisma.colorInfo.update({
        where: { uid },
        data,
        include: COLOR_INFO_INCLUDE,
      });
      logger.log("ColorInfo updated", { uid });
      return formatColorInfo(colorInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.colorInfo.delete({ where: { uid } });
    logger.log("ColorInfo deleted", { uid });
  };
}