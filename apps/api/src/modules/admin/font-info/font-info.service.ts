import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateFontInfoRequest, UpdateFontInfoRequest, FontInfoListQuery } from "@paper-gen/dto";

const logger = createLogger("FontInfoService");

const FONT_INFO_INCLUDE = { company: { select: { name: true } } } as const;

const formatFontInfo = (fontInfo: { company: { name: string }; [k: string]: unknown }) => {
  const { company, ...rest } = fontInfo;
  return { ...rest, companyName: company.name };
};

export class FontInfoService {
  getAll = async (companyUid: string, query: FontInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.fontInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: FONT_INFO_INCLUDE,
        })
      : await prisma.fontInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: FONT_INFO_INCLUDE,
        });

    const total = await prisma.fontInfo.count({ where });

    return { items: items.map(formatFontInfo), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const fontInfo = await prisma.fontInfo.findUnique({ where: { uid }, include: FONT_INFO_INCLUDE });
    if (!fontInfo || fontInfo.companyUid !== companyUid) {
      throw new HttpError(404, "FontInfo not found", "NOT_FOUND");
    }
    return formatFontInfo(fontInfo);
  };

  create = async (companyUid: string, dto: CreateFontInfoRequest) => {
    try {
      const data = { ...dto, companyUid, description: dto.description ?? null };
      const fontInfo = await prisma.fontInfo.create({
        data,
        include: FONT_INFO_INCLUDE,
      });
      logger.log("FontInfo created", { uid: fontInfo.uid });
      return formatFontInfo(fontInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateFontInfoRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.fileName !== undefined && { fileName: dto.fileName }),
      ...(dto.fileSize !== undefined && { fileSize: dto.fileSize }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const fontInfo = await prisma.fontInfo.update({
        where: { uid },
        data,
        include: FONT_INFO_INCLUDE,
      });
      logger.log("FontInfo updated", { uid });
      return formatFontInfo(fontInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.fontInfo.delete({ where: { uid } });
    logger.log("FontInfo deleted", { uid });
  };
}