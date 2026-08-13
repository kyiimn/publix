import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import { buildStoragePath } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import type { CreatePageTemplateRequest, UpdatePageTemplateRequest, PageTemplateListQuery, CopyPageTemplateRequest } from "@paper-gen/dto";

const logger = createLogger("PageTemplateService");

const PAGE_TEMPLATE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  pageHeader: { select: { name: true, pageStructUid: true, pageStruct: { select: { name: true } } } },
} as const;

const formatPageTemplate = (
  pageTemplate: {
    media: { companyUid: string; name: string; company: { name: string } };
    pageHeader: { name: string; pageStructUid: string | null; pageStruct: { name: string } | null };
    [k: string]: unknown;
  },
) => {
  const { media, pageHeader, ...rest } = pageTemplate;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    pageHeaderName: pageHeader.name,
    pageHeaderPageStructUid: pageHeader.pageStructUid,
    pageHeaderPageStructName: pageHeader.pageStruct?.name ?? null,
  };
};

export class PageTemplateService {
  getAll = async (companyUid: string, query: PageTemplateListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pageStructUid, pageHeaderUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pageStructUid !== undefined && { pageHeader: { pageStructUid } }),
      ...(pageHeaderUid !== undefined && { pageHeaderUid }),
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

  create = async (companyUid: string, dto: CreatePageTemplateRequest, userUid: string) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.pageTemplate.create({
        data: {
          mediaUid: dto.mediaUid,
          pageHeaderUid: dto.pageHeaderUid,
          title: dto.title,
          ...(dto.description !== undefined && { description: dto.description }),
          createdUserUid: userUid,
        },
        include: PAGE_TEMPLATE_INCLUDE,
      });

      const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
      const relativePath = await storage.save("template", companyUid, entity.uid, jsonBuffer, "json");
      logger.log("PageTemplate file saved", { uid: entity.uid, relativePath });

      logger.log("PageTemplate created", { uid: entity.uid });
      return formatPageTemplate(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { title: "title" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageTemplateRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.pageHeaderUid !== undefined && { pageHeaderUid: dto.pageHeaderUid }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
      updatedUserUid: userUid,
    };
    try {
      const entity = await prisma.pageTemplate.update({
        where: { uid },
        data,
        include: PAGE_TEMPLATE_INCLUDE,
      });

      if (dto.documentData !== undefined) {
        const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
        const relativePath = await storage.save("template", companyUid, uid, jsonBuffer, "json");
        logger.log("PageTemplate file updated", { uid, relativePath });
      }

      logger.log("PageTemplate updated", { uid });
      return formatPageTemplate(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    try {
      await storage.delete(buildStoragePath("template", companyUid, uid, "json"));
    } catch (error) {
      logger.warn("Failed to delete template file", { uid, error });
    }
    await prisma.pageTemplate.delete({ where: { uid } });
    logger.log("PageTemplate deleted", { uid });
  };

  copy = async (companyUid: string, sourceUid: string, dto: CopyPageTemplateRequest, userUid: string) => {
    const source = await prisma.pageTemplate.findUnique({ where: { uid: sourceUid }, include: PAGE_TEMPLATE_INCLUDE });
    if (!source || source.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageTemplate not found", "NOT_FOUND");
    }

    const title = dto.title ?? `${source.title} (사본)`;
    const description = dto.description !== undefined ? dto.description : source.description;

    try {
      const entity = await prisma.pageTemplate.create({
        data: {
          mediaUid: source.mediaUid,
          pageHeaderUid: source.pageHeaderUid,
          title,
          ...(description !== null ? { description } : {}),
          createdUserUid: userUid,
        },
        include: PAGE_TEMPLATE_INCLUDE,
      });

      const sourcePath = buildStoragePath("template", companyUid, sourceUid, "json");
      const sourceBuffer = await storage.read(sourcePath);
      const jsonBuffer = sourceBuffer;
      const relativePath = await storage.save("template", companyUid, entity.uid, jsonBuffer, "json");
      logger.log("PageTemplate copied file", { sourceUid, newUid: entity.uid, relativePath });

      logger.log("PageTemplate copied", { sourceUid, newUid: entity.uid });
      return formatPageTemplate(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { title: "title" });
    }
  };
}