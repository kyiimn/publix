import { Prisma, prisma, type Article } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertEditionAction,
  assertEditionEditable,
  assertEditionMutable,
  assertTitleAnyRole,
  assertTitleRole,
  listViewableTitleUids,
  loadEditionOwned,
} from "@/lib/edition-guard";
import { assertDocumentOwnership } from "@/lib/scope-assertions";
import {
  DEFAULT_LIMIT,
  type ArticleListQuery,
  type ArticlePlacementResponse,
  type ArticleResponse,
  type CreateArticleRequest,
  type PlaceArticleRequest,
  type UpdateArticleRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("ArticleService");

export const formatArticle = (article: Article): ArticleResponse => ({
  uid: article.uid,
  companyUid: article.companyUid,
  titleUid: article.titleUid,
  name: article.name,
  body: article.body,
  version: article.version,
  createdUserUid: article.createdUserUid,
  updatedUserUid: article.updatedUserUid,
  createdAt: article.createdAt.toISOString(),
  updatedAt: article.updatedAt.toISOString(),
});

export class ArticleService {
  private loadArticleOwned = async (companyUid: string, uid: string): Promise<Article> => {
    const article = await prisma.article.findUnique({ where: { uid } });
    if (!article || article.companyUid !== companyUid) {
      throw new HttpError(404, "Article not found", ErrorCode.NOT_FOUND);
    }
    return article;
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: ArticleListQuery,
  ): Promise<{ items: ArticleResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, titleUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    let where: Prisma.ArticleWhereInput = { companyUid };

    if (titleUid !== undefined) {
      await assertTitleAnyRole(user, titleUid);
      where = { companyUid, titleUid };
    } else {
      const titleUids = await listViewableTitleUids(companyUid, user);
      where = { companyUid, titleUid: { in: titleUids } };
    }

    const rows = effectiveLimit
      ? await prisma.article.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.article.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.article.count({ where });
    return { items: rows.map(formatArticle), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<ArticleResponse> => {
    const article = await this.loadArticleOwned(companyUid, uid);
    await assertTitleAnyRole(user, article.titleUid);
    return formatArticle(article);
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateArticleRequest,
  ): Promise<ArticleResponse> => {
    await assertTitleRole(user, dto.titleUid, "EDITOR");
    try {
      const article = await prisma.article.create({
        data: {
          companyUid,
          titleUid: dto.titleUid,
          name: dto.name,
          body: dto.body ?? null,
          version: 1,
          createdUserUid: user.uid,
          updatedUserUid: user.uid,
        },
      });
      logger.log("Article created", { uid: article.uid });
      return formatArticle(article);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateArticleRequest,
  ): Promise<ArticleResponse> => {
    const article = await this.loadArticleOwned(companyUid, uid);
    await assertTitleRole(user, article.titleUid, "EDITOR");
    const updated = await prisma.article.update({
      where: { uid },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.body !== undefined && { body: dto.body }),
        version: { increment: 1 },
        updatedUserUid: user.uid,
      },
    });
    return formatArticle(updated);
  };

  delete = async (companyUid: string, user: AuthUserEntity, uid: string): Promise<void> => {
    const article = await this.loadArticleOwned(companyUid, uid);
    await assertTitleRole(user, article.titleUid, "EDITOR");
    await prisma.article.delete({ where: { uid } });
    logger.log("Article deleted", { uid });
  };

  place = async (
    companyUid: string,
    user: AuthUserEntity,
    articleUid: string,
    dto: PlaceArticleRequest,
  ): Promise<{ body: string | null; placedVersionNo: number }> => {
    const article = await this.loadArticleOwned(companyUid, articleUid);
    await assertTitleRole(user, article.titleUid, "EDITOR");
    const edition = await loadEditionOwned(companyUid, dto.editionUid);
    if (edition.titleUid !== article.titleUid) {
      throw new HttpError(422, "Article and edition belong to different titles", ErrorCode.VALIDATION_ERROR);
    }
    await assertEditionAction(user, dto.editionUid, "EDIT");
    await assertDocumentOwnership(companyUid, dto.documentUid);

    const placedVersionNo = article.version;
    await prisma.$transaction(async (tx) => {
      const currentEdition = await tx.edition.findFirst({
        where: { uid: dto.editionUid, companyUid },
      });
      if (!currentEdition) {
        throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
      }
      assertEditionMutable(currentEdition);
      assertEditionEditable(currentEdition);
      const document = await tx.document.findFirst({
        where: { uid: dto.documentUid, companyUid },
        select: { editionUid: true },
      });
      if (!document || document.editionUid !== dto.editionUid) {
        throw new HttpError(422, "Document does not belong to this edition", ErrorCode.VALIDATION_ERROR);
      }
      await tx.articlePlacement.upsert({
        where: { documentUid_storyId: { documentUid: dto.documentUid, storyId: dto.storyId } },
        create: {
          companyUid,
          editionUid: dto.editionUid,
          documentUid: dto.documentUid,
          storyId: dto.storyId,
          articleUid,
          placedVersionNo,
        },
        update: {
          companyUid,
          editionUid: dto.editionUid,
          articleUid,
          placedVersionNo,
        },
      });
    });
    logger.log("Article placed", { articleUid, documentUid: dto.documentUid });
    return { body: article.body, placedVersionNo };
  };

  listPlacements = async (
    companyUid: string,
    user: AuthUserEntity,
    articleUid: string,
  ): Promise<{ items: ArticlePlacementResponse[]; total: number }> => {
    const article = await this.loadArticleOwned(companyUid, articleUid);
    await assertTitleAnyRole(user, article.titleUid);
    const placements = await prisma.articlePlacement.findMany({ where: { companyUid, articleUid } });
    const items: ArticlePlacementResponse[] = placements.map((placement) => ({
      uid: placement.uid,
      companyUid: placement.companyUid,
      editionUid: placement.editionUid,
      documentUid: placement.documentUid,
      storyId: placement.storyId,
      articleUid: placement.articleUid,
      placedVersionNo: placement.placedVersionNo,
      currentVersionNo: article.version,
      isOutdated: placement.placedVersionNo < article.version,
      createdAt: placement.createdAt.toISOString(),
      updatedAt: placement.updatedAt.toISOString(),
    }));
    return { items, total: items.length };
  };

  deletePlacement = async (
    companyUid: string,
    user: AuthUserEntity,
    placementUid: string,
  ): Promise<void> => {
    const placement = await prisma.articlePlacement.findUnique({ where: { uid: placementUid } });
    if (!placement || placement.companyUid !== companyUid) {
      throw new HttpError(404, "ArticlePlacement not found", ErrorCode.NOT_FOUND);
    }
    await assertEditionAction(user, placement.editionUid, "EDIT");
    await prisma.articlePlacement.delete({ where: { uid: placementUid } });
    logger.log("Article placement removed", { placementUid });
  };
}
