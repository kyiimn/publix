import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageStructRequest, UpdatePageStructRequest, PageStructListQuery } from "@paper-gen/dto";

const logger = createLogger("PageStructService");

const PAGE_STRUCT_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatPageStruct = (pageStruct: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = pageStruct;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class PageStructService {
  getAll = async (companyUid: string, query: PageStructListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.pageStructInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_STRUCT_INCLUDE,
        })
      : await prisma.pageStructInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PAGE_STRUCT_INCLUDE,
        });

    const total = await prisma.pageStructInfo.count({ where });

    return { items: items.map(formatPageStruct), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageStructInfo.findUnique({ where: { uid }, include: PAGE_STRUCT_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageStruct not found", "NOT_FOUND");
    }
    return formatPageStruct(entity);
  };

  create = async (companyUid: string, dto: CreatePageStructRequest) => {
    try {
      const entity = await prisma.pageStructInfo.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: PAGE_STRUCT_INCLUDE,
      });
      logger.log("PageStruct created", { uid: entity.uid });
      return formatPageStruct(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageStructRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.paddingTop !== undefined && { paddingTop: dto.paddingTop }),
      ...(dto.paddingBottom !== undefined && { paddingBottom: dto.paddingBottom }),
      ...(dto.paddingLeft !== undefined && { paddingLeft: dto.paddingLeft }),
      ...(dto.paddingRight !== undefined && { paddingRight: dto.paddingRight }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.columns !== undefined && { columns: dto.columns }),
      ...(dto.gap !== undefined && { gap: dto.gap }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.pageStructInfo.update({
        where: { uid },
        data,
        include: PAGE_STRUCT_INCLUDE,
      });
      logger.log("PageStruct updated", { uid });
      return formatPageStruct(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageStructInfo.delete({ where: { uid } });
    logger.log("PageStruct deleted", { uid });
  };
}