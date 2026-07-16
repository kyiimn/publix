import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageHeaderRequest, UpdatePageHeaderRequest, PageHeaderListQuery } from "@paper-gen/dto";

const logger = createLogger("PageHeaderService");

const PAGE_HEADER_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
} as const;

/**
 * Formats a Prisma PageHeader entity (with media relation included) into a
 * flat response shape, flattening company/media fields to the top level.
 *
 * @param pageHeader - Prisma entity with `media` relation included
 * @returns Flattened response object with companyUid, companyName, mediaName
 */
const formatPageHeader = (
  pageHeader: {
    media: { companyUid: string; name: string; company: { name: string } };
    [k: string]: unknown;
  },
) => {
  const { media, ...rest } = pageHeader;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
  };
};

export class PageHeaderService {
  getAll = async (companyUid: string, query: PageHeaderListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.pageHeader.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_HEADER_INCLUDE,
        })
      : await prisma.pageHeader.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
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
      const entity = await prisma.pageHeader.create({
        data: {
          mediaUid: dto.mediaUid,
          name: dto.name,
          ...(dto.description !== undefined && { description: dto.description }),
          height: dto.height,
        },
        include: PAGE_HEADER_INCLUDE,
      });
      logger.log("PageHeader created", { uid: entity.uid });
      return formatPageHeader(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageHeaderRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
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
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageHeader.delete({ where: { uid } });
    logger.log("PageHeader deleted", { uid });
  };
}