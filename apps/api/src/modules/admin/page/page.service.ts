import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageRequest, UpdatePageRequest, PageListQuery } from "@paper-gen/dto";

const logger = createLogger("PageService");

const PAGE_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatPage = (page: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = page;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class PageService {
  getAll = async (companyUid: string, query: PageListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.pageInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_INCLUDE,
        })
      : await prisma.pageInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PAGE_INCLUDE,
        });

    const total = await prisma.pageInfo.count({ where });

    return { items: items.map(formatPage), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageInfo.findUnique({ where: { uid }, include: PAGE_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Page not found", "NOT_FOUND");
    }
    return formatPage(entity);
  };

  create = async (companyUid: string, dto: CreatePageRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.pageInfo.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: PAGE_INCLUDE,
      });
      logger.log("Page created", { uid: entity.uid });
      return formatPage(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.pageInfo.update({
        where: { uid },
        data,
        include: PAGE_INCLUDE,
      });
      logger.log("Page updated", { uid });
      return formatPage(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageInfo.delete({ where: { uid } });
    logger.log("Page deleted", { uid });
  };
}