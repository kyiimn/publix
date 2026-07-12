import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageTemplateRequest, UpdatePageTemplateRequest, PageTemplateListQuery } from "@paper-gen/dto";

const logger = createLogger("PageTemplateService");

const PAGE_TEMPLATE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  pageStruct: { select: { name: true } },
} as const;

const formatPageTemplate = (
  pageTemplate: {
    media: { companyUid: string; name: string; company: { name: string } };
    pageStruct: { name: string };
    [k: string]: unknown;
  },
) => {
  const { media, pageStruct, ...rest } = pageTemplate;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    pageStructName: pageStruct.name,
  };
};

export class PageTemplateService {
  getAll = async (companyUid: string, query: PageTemplateListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pageStructUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pageStructUid !== undefined && { pageStructUid }),
      ...(search !== undefined && { title: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.pageTemplate.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_TEMPLATE_INCLUDE,
        })
      : await prisma.pageTemplate.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PAGE_TEMPLATE_INCLUDE,
        });

    const total = await prisma.pageTemplate.count({ where });

    return { items: items.map(formatPageTemplate), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageTemplate.findUnique({ where: { uid }, include: PAGE_TEMPLATE_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageTemplate not found", "NOT_FOUND");
    }
    return formatPageTemplate(entity);
  };

  create = async (companyUid: string, dto: CreatePageTemplateRequest) => {
    try {
      const entity = await prisma.pageTemplate.create({
        data: {
          mediaUid: dto.mediaUid,
          pageStructUid: dto.pageStructUid,
          title: dto.title,
          ...(dto.description !== undefined && { description: dto.description }),
        },
        include: PAGE_TEMPLATE_INCLUDE,
      });
      logger.log("PageTemplate created", { uid: entity.uid });
      return formatPageTemplate(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { title: "title" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageTemplateRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.pageStructUid !== undefined && { pageStructUid: dto.pageStructUid }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
    };
    try {
      const entity = await prisma.pageTemplate.update({
        where: { uid },
        data,
        include: PAGE_TEMPLATE_INCLUDE,
      });
      logger.log("PageTemplate updated", { uid });
      return formatPageTemplate(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageTemplate.delete({ where: { uid } });
    logger.log("PageTemplate deleted", { uid });
  };
}