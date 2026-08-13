import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership, assertDeptOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateArticleRequest, UpdateArticleRequest, ArticleListQuery } from "@paper-gen/dto";

const logger = createLogger("ArticleService");

const ARTICLE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  dept: { select: { name: true } },
  edition: { select: { name: true } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  createdUser: { select: { name: true } },
  updatedUser: { select: { name: true } },
} as const;

type ArticleWithRelations = {
  uid: string;
  version: number;
  media: { companyUid: string; name: string; company: { name: string } };
  dept: { name: string };
  edition: { name: string };
  section: { name: string };
  region: { name: string } | null;
  createdUser: { name: string } | null;
  updatedUser: { name: string } | null;
};

type FormattedArticle = {
  uid: string;
  version: number;
  companyUid: string;
  companyName: string;
  mediaName: string;
  deptName: string;
  editionName: string;
  sectionName: string;
  regionName: string | null;
  createdUserName: string | null;
  updatedUserName: string | null;
  [k: string]: unknown;
};

/**
 * 200자 원고지 매수 계산.
 * 원고지 1매 = 20자 × 10줄 = 200자.
 * 각 줄을 20자 단위로 올림 (5자만 써도 20자 차지).
 * 빈 줄도 20자로 계산.
 * 단, 마지막 줄이 완전히 비어있으면 (텍스트가 개행으로 끝나는 경우) 제외.
 * 전체 칸 수를 200으로 나누어 소수점 첫째 자리까지 올림 = 매수.
 *
 * @param content - 기사 본문 (plain text)
 * @returns 원고지 매수 (소수점 첫째 자리, 최소 0)
 */
const calculateManuscriptPages = (content: string): number => {
  if (!content || content.length === 0) return 0;

  const lines = content.split('\n');

  // 마지막 요소가 빈 문자열이면 제거 (개행으로 끝나는 경우)
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }

  // 각 줄을 20자 단위로 올림하여 칸 수 계산
  let totalCells = 0;
  for (const line of lines) {
    // 빈 줄도 20자(1줄) 차지
    const lineCells = line.length === 0 ? 20 : Math.ceil(line.length / 20) * 20;
    totalCells += lineCells;
  }

  // 200자(20자×10줄)로 나누어 소수점 첫째 자리까지 올림
  return Math.ceil((totalCells / 200) * 10) / 10;
};

const formatArticle = (article: ArticleWithRelations): FormattedArticle => {
  const { media, dept, edition, section, region, createdUser, updatedUser, ...rest } = article;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    deptName: dept.name,
    editionName: edition.name,
    sectionName: section.name,
    regionName: region?.name ?? null,
    createdUserName: createdUser?.name ?? null,
    updatedUserName: updatedUser?.name ?? null,
  };
};

export class ArticleService {
  getAll = async (companyUid: string, query: ArticleListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, deptUid, pubDate, editionUid, sectionUid, regionUid, pageNumber, isLock, isFixed } = query;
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
      ...(isFixed !== undefined && { isFixed }),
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

  create = async (companyUid: string, dto: CreateArticleRequest, userUid?: string) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    await assertDeptOwnership(companyUid, dto.deptUid);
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
          charCount: dto.content.length,
          manuscriptPages: calculateManuscriptPages(dto.content),
          ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
          ...(dto.byline !== undefined && { byline: dto.byline }),
          isFixed: dto.isFixed,
          isLock: dto.isLock,
          ...(dto.orgId !== undefined && { orgId: dto.orgId }),
          version: dto.version,
          ...(userUid && { createdUserUid: userUid }),
        },
        include: ARTICLE_INCLUDE,
      });
      logger.log("Article created", { uid: article.uid });
      return formatArticle(article as unknown as ArticleWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  lock = async (companyUid: string, uid: string, userUid: string) => {
    const article = await prisma.article.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });

    if (!article || article.media.companyUid !== companyUid) {
      throw new HttpError(404, "Article not found", "NOT_FOUND");
    }

    if (article.isLock === true) {
      if (article.lockUserUid !== userUid) {
        throw new HttpError(409, "Article is locked by another user", "ARTICLE_LOCKED");
      }
      // Idempotent: already locked by this user
      return this.getByUid(companyUid, uid);
    }

    const locked = await prisma.article.update({
      where: { uid },
      data: { isLock: true, lockUserUid: userUid, updatedAt: article.updatedAt },
      include: ARTICLE_INCLUDE,
    });
    logger.log("Article locked", { uid, userUid });
    return formatArticle(locked as unknown as ArticleWithRelations);
  };

  unlock = async (companyUid: string, uid: string, userUid: string) => {
    const article = await prisma.article.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });

    if (!article || article.media.companyUid !== companyUid) {
      throw new HttpError(404, "Article not found", "NOT_FOUND");
    }

    if (article.isLock === true && article.lockUserUid !== userUid) {
      throw new HttpError(409, "Article is locked by another user", "ARTICLE_LOCKED");
    }

    const unlocked = await prisma.article.update({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: article.updatedAt },
      include: ARTICLE_INCLUDE,
    });
    logger.log("Article unlocked", { uid, userUid });
    return formatArticle(unlocked as unknown as ArticleWithRelations);
  };

  update = async (companyUid: string, uid: string, dto: UpdateArticleRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);

    // Lock enforcement: only the lock holder can save
    const lockState = await prisma.article.findUnique({ where: { uid }, select: { isLock: true, lockUserUid: true } });

    if (lockState?.isLock === true && lockState.lockUserUid !== userUid) {
      throw new HttpError(409, "Article is locked by another user", "ARTICLE_LOCKED");
    }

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
      ...(dto.content !== undefined && {
        charCount: dto.content.length,
        manuscriptPages: calculateManuscriptPages(dto.content),
      }),
      ...(dto.byline !== undefined && { byline: dto.byline }),
      ...(dto.isFixed !== undefined && { isFixed: dto.isFixed }),
      ...(dto.orgId !== undefined && { orgId: dto.orgId }),
      ...(userUid && { updatedUserUid: userUid }),
      // Auto-unlock + version bump on every save
      isLock: false,
      lockUserUid: null,
      version: { increment: 1 },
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