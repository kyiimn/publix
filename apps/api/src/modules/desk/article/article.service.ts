import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateArticleRequest, UpdateArticleRequest, ArticleListQuery } from "@paper-gen/dto";

const logger = createLogger("ArticleService");

const ARTICLE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  dept: { select: { name: true } },
  edition: { select: { name: true } },
  section: { select: { name: true } },
  region: { select: { name: true } },
} as const;

type ArticleWithRelations = {
  media: { companyUid: string; name: string; company: { name: string } };
  dept: { name: string };
  edition: { name: string };
  section: { name: string };
  region: { name: string } | null;
  [k: string]: unknown;
};

const formatArticle = (article: ArticleWithRelations) => {
  const { media, dept, edition, section, region, ...rest } = article;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    deptName: dept.name,
    editionName: edition.name,
    sectionName: section.name,
    regionName: region?.name ?? null,
  };
};

export class ArticleService {
  getAll = async (companyUid: string, query: ArticleListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, deptUid, pubDate, editionUid, sectionUid, regionUid, pageNumber, isLock } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(deptUid !== undefined && { deptUid }),
      ...(pubDate !== undefined && { pubDate }),
      ...(editionUid !== undefined && { editionUid }),
      ...(sectionUid !== undefined && { sectionUid }),
      ...(regionUid !== undefined && { regionUid }),
      ...(pageNumber !== undefined && { page: pageNumber }),
      ...(isLock !== undefined && { isLock }),
      ...(search !== undefined && { title: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.article.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: ARTICLE_INCLUDE,
        })
      : await prisma.article.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: ARTICLE_INCLUDE,
        });

    const total = await prisma.article.count({ where });

    return { items: items.map(formatArticle), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const article = await prisma.article.findUnique({ where: { uid }, include: ARTICLE_INCLUDE });
    if (!article || article.media.companyUid !== companyUid) {
      throw new HttpError(404, "Article not found", "NOT_FOUND");
    }
    return formatArticle(article as ArticleWithRelations);
  };

  create = async (companyUid: string, dto: CreateArticleRequest) => {
    try {
      const article = await prisma.article.create({
        data: {
          mediaUid: dto.mediaUid,
          deptUid: dto.deptUid,
          pubDate: dto.pubDate,
          editionUid: dto.editionUid,
          sectionUid: dto.sectionUid,
          page: dto.page,
          title: dto.title,
          content: dto.content,
          ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
          ...(dto.byline !== undefined && { byline: dto.byline }),
          isFixed: dto.isFixed,
          isLock: dto.isLock,
          ...(dto.orgId !== undefined && { orgId: dto.orgId }),
          version: dto.version,
        },
        include: ARTICLE_INCLUDE,
      });
      logger.log("Article created", { uid: article.uid });
      return formatArticle(article as unknown as ArticleWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateArticleRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.mediaUid !== undefined && { mediaUid: dto.mediaUid }),
      ...(dto.deptUid !== undefined && { deptUid: dto.deptUid }),
      ...(dto.pubDate !== undefined && { pubDate: dto.pubDate }),
      ...(dto.editionUid !== undefined && { editionUid: dto.editionUid }),
      ...(dto.sectionUid !== undefined && { sectionUid: dto.sectionUid }),
      ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
      ...(dto.page !== undefined && { page: dto.page }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.content !== undefined && { content: dto.content }),
      ...(dto.byline !== undefined && { byline: dto.byline }),
      ...(dto.isFixed !== undefined && { isFixed: dto.isFixed }),
      ...(dto.isLock !== undefined && { isLock: dto.isLock }),
      ...(dto.orgId !== undefined && { orgId: dto.orgId }),
      ...(dto.version !== undefined && { version: dto.version }),
    };
    try {
      const article = await prisma.article.update({
        where: { uid },
        data,
        include: ARTICLE_INCLUDE,
      });
      logger.log("Article updated", { uid });
      return formatArticle(article as unknown as ArticleWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.article.delete({ where: { uid } });
    logger.log("Article deleted", { uid });
  };
}