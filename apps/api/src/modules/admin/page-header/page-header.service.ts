import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageHeaderRequest, UpdatePageHeaderRequest, PageHeaderListQuery } from "@paper-gen/dto";

const logger = createLogger("PageHeaderService");

const PAGE_HEADER_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  pageStruct: { select: { name: true } },
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const formatPageHeader = (pageHeader: any) => {
  const { media, pageStruct, ...rest } = pageHeader;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    pageStructName: pageStruct?.name ?? null,
  };
};

export class PageHeaderService {
  getAll = async (companyUid: string, query: PageHeaderListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pageStructUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pageStructUid !== undefined && { pageStructUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const orderBy =
      sortBy === "pageStructUid"
        ? [{ media: { name: sortOrder } }, { pageStructUid: sortOrder }, { name: sortOrder }]
        : [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }];

    const items = effectiveLimit
      ? await prisma.pageHeader.findMany({
          where,
          orderBy,
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_HEADER_INCLUDE,
        })
      : await prisma.pageHeader.findMany({
          where,
          orderBy,
          include: PAGE_HEADER_INCLUDE,
        });

    const total = await prisma.pageHeader.count({ where });

    return { items: items.map(formatPageHeader), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageHeader.findUnique({ where: { uid }, include: PAGE_HEADER_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageHeader not found", "NOT_FOUND");
    }
    return formatPageHeader(entity);
  };

  create = async (companyUid: string, dto: CreatePageHeaderRequest) => {
    try {
      const data = {
        mediaUid: dto.mediaUid,
        pageStructUid: dto.pageStructUid ?? null,
        name: dto.name,
        description: dto.description ?? null,
        height: dto.height,
      };
      const entity = await prisma.pageHeader.create({
        data,
        include: PAGE_HEADER_INCLUDE,
      });
      logger.log("PageHeader created", { uid: entity.uid });
      return formatPageHeader(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageHeaderRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.pageStructUid !== undefined && { pageStructUid: dto.pageStructUid }),
    };
    try {
      const entity = await prisma.pageHeader.update({
        where: { uid },
        data,
        include: PAGE_HEADER_INCLUDE,
      });
      logger.log("PageHeader updated", { uid });
      return formatPageHeader(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageHeader.delete({ where: { uid } });
    logger.log("PageHeader deleted", { uid });
  };
}