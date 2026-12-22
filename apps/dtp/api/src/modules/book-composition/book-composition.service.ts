import {
  Prisma,
  prisma,
  type BookCompositionTemplate,
  type BookCompositionTemplateItem,
} from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertCompanyPlanner,
  assertTitleAnyRole,
  assertTitleRole,
} from "@/lib/edition-guard";
import {
  assertTitleOwnership,
  assertUserOwnership,
} from "@/lib/scope-assertions";
import { toJsonInput } from "@/modules/title/title.service";
import {
  DEFAULT_LIMIT,
  type BookCompositionItemRequest,
  type BookCompositionListQuery,
  type BookCompositionResponse,
  type BookNumberingOptionsDto,
  type CreateBookCompositionRequest,
  type ReplaceBookCompositionItemsRequest,
  type UpdateBookCompositionRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("BookCompositionService");

type CompositionWithItems = BookCompositionTemplate & {
  items: BookCompositionTemplateItem[];
};

const formatComposition = (
  row: CompositionWithItems,
): BookCompositionResponse => ({
  uid: row.uid,
  companyUid: row.companyUid,
  titleUid: row.titleUid,
  name: row.name,
  description: row.description,
  numberingOptions:
    row.numberingOptions !== null
      ? (row.numberingOptions as unknown as BookNumberingOptionsDto)
      : null,
  sort: row.sort,
  isUse: row.isUse,
  items: [...row.items]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((item) => ({
      uid: item.uid,
      compositionUid: item.compositionUid,
      documentTemplateUid: item.documentTemplateUid,
      documentName: item.documentName,
      assigneeUserUid: item.assigneeUserUid,
      isStyleSource: item.isStyleSource,
      expectedPages: item.expectedPages,
      sortOrder: item.sortOrder,
    })),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const includeItems = { items: { orderBy: { sortOrder: "asc" as const } } };

export class BookCompositionService {
  private loadOwned = async (
    companyUid: string,
    uid: string,
  ): Promise<CompositionWithItems> => {
    const row = await prisma.bookCompositionTemplate.findUnique({
      where: { uid },
      include: includeItems,
    });
    if (row === null || row.companyUid !== companyUid) {
      throw new HttpError(404, "Book composition not found", ErrorCode.NOT_FOUND);
    }
    return row;
  };

  private assertWriteAccess = async (
    user: AuthUserEntity,
    titleUid: string | null,
  ): Promise<void> => {
    if (titleUid !== null) {
      await assertTitleRole(user, titleUid, "PLANNER");
      return;
    }
    await assertCompanyPlanner(user);
  };

  private assertReadAccess = async (
    user: AuthUserEntity,
    titleUid: string | null,
  ): Promise<void> => {
    if (titleUid !== null) {
      await assertTitleAnyRole(user, titleUid);
    }
  };

  private validateItems = async (
    companyUid: string,
    compositionTitleUid: string | null,
    items: readonly BookCompositionItemRequest[],
  ): Promise<void> => {
    const styleSourceCount = items.filter((item) => item.isStyleSource === true).length;
    if (styleSourceCount > 1) {
      throw new HttpError(
        422,
        "스타일 소스 슬롯은 최대 1개",
        ErrorCode.VALIDATION_ERROR,
      );
    }

    const distinctTemplateUids = [...new Set(items.map((item) => item.documentTemplateUid))];
    const templates = await prisma.documentTemplate.findMany({
      where: { uid: { in: distinctTemplateUids } },
      select: { uid: true, companyUid: true, titleUid: true, isUse: true },
    });
    const templateMap = new Map(templates.map((template) => [template.uid, template]));

    for (const templateUid of distinctTemplateUids) {
      const template = templateMap.get(templateUid);
      if (template === undefined) {
        throw new HttpError(404, "Document template not found", ErrorCode.NOT_FOUND);
      }
      if (template.companyUid !== companyUid) {
        throw new HttpError(
          403,
          "Document template does not belong to your company",
          ErrorCode.SCOPE_MISMATCH,
        );
      }
      if (!template.isUse) {
        throw new HttpError(
          422,
          "Document template is inactive",
          ErrorCode.VALIDATION_ERROR,
        );
      }
      if (template.titleUid !== null && template.titleUid !== compositionTitleUid) {
        throw new HttpError(
          422,
          "Document template belongs to a different title",
          ErrorCode.VALIDATION_ERROR,
        );
      }
    }

    const distinctAssigneeUids = [
      ...new Set(
        items
          .map((item) => item.assigneeUserUid)
          .filter((uid): uid is string => uid !== undefined && uid !== null),
      ),
    ];
    for (const assigneeUserUid of distinctAssigneeUids) {
      await assertUserOwnership(companyUid, assigneeUserUid);
    }
  };

  private toItemRows = (
    compositionUid: string,
    items: readonly BookCompositionItemRequest[],
  ): Array<{
    compositionUid: string;
    documentTemplateUid: string;
    documentName: string;
    assigneeUserUid: string | null;
    isStyleSource: boolean;
    expectedPages: number | null;
    sortOrder: number;
  }> =>
    items.map((item, index) => ({
      compositionUid,
      documentTemplateUid: item.documentTemplateUid,
      documentName: item.documentName,
      assigneeUserUid: item.assigneeUserUid ?? null,
      isStyleSource: item.isStyleSource ?? false,
      expectedPages: item.expectedPages ?? null,
      sortOrder: index,
    }));

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: BookCompositionListQuery,
  ): Promise<{
    items: BookCompositionResponse[];
    total: number;
    page: number | undefined;
    limit: number | undefined;
  }> => {
    const { page, limit, titleUid, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    if (titleUid !== undefined) {
      await assertTitleAnyRole(user, titleUid);
    }
    const where = {
      companyUid,
      ...(titleUid === undefined
        ? { titleUid: null }
        : { OR: [{ titleUid: null }, { titleUid }] }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const rows = effectiveLimit
      ? await prisma.bookCompositionTemplate.findMany({
          where,
          orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
          include: includeItems,
        })
      : await prisma.bookCompositionTemplate.findMany({
          where,
          orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
          include: includeItems,
        });
    const total = await prisma.bookCompositionTemplate.count({ where });
    return { items: rows.map(formatComposition), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<BookCompositionResponse> => {
    const row = await this.loadOwned(companyUid, uid);
    await this.assertReadAccess(user, row.titleUid);
    return formatComposition(row);
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateBookCompositionRequest,
  ): Promise<BookCompositionResponse> => {
    const titleUid = dto.titleUid ?? null;
    if (titleUid !== null) {
      await assertTitleOwnership(companyUid, titleUid);
    }
    await this.assertWriteAccess(user, titleUid);
    await this.validateItems(companyUid, titleUid, dto.items);

    try {
      const created = await prisma.$transaction(async (tx) => {
        const composition = await tx.bookCompositionTemplate.create({
          data: {
            companyUid,
            titleUid,
            name: dto.name,
            description: dto.description ?? null,
            ...(dto.numberingOptions !== undefined && {
              numberingOptions:
                dto.numberingOptions === null
                  ? Prisma.DbNull
                  : toJsonInput(dto.numberingOptions),
            }),
            createdUserUid: user.uid,
            updatedUserUid: user.uid,
          },
        });
        await tx.bookCompositionTemplateItem.createMany({
          data: this.toItemRows(composition.uid, dto.items),
        });
        return tx.bookCompositionTemplate.findUnique({
          where: { uid: composition.uid },
          include: includeItems,
        });
      });
      if (created === null) {
        throw new HttpError(404, "Book composition not found", ErrorCode.NOT_FOUND);
      }
      logger.log("BookComposition created", { uid: created.uid });
      return formatComposition(created);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateBookCompositionRequest,
  ): Promise<BookCompositionResponse> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    try {
      const updated = await prisma.bookCompositionTemplate.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.numberingOptions !== undefined && {
            numberingOptions:
              dto.numberingOptions === null
                ? Prisma.DbNull
                : toJsonInput(dto.numberingOptions),
          }),
          ...(dto.sort !== undefined && { sort: dto.sort }),
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
          updatedUserUid: user.uid,
        },
        include: includeItems,
      });
      return formatComposition(updated);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  replaceItems = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: ReplaceBookCompositionItemsRequest,
  ): Promise<BookCompositionResponse> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    await this.validateItems(companyUid, existing.titleUid, dto.items);
    try {
      const updated = await prisma.$transaction(async (tx) => {
        const current = await tx.bookCompositionTemplate.findFirst({
          where: { uid, companyUid },
        });
        if (current === null) {
          throw new HttpError(404, "Book composition not found", ErrorCode.NOT_FOUND);
        }
        await tx.bookCompositionTemplateItem.deleteMany({
          where: { compositionUid: uid },
        });
        await tx.bookCompositionTemplateItem.createMany({
          data: this.toItemRows(uid, dto.items),
        });
        await tx.bookCompositionTemplate.update({
          where: { uid },
          data: { updatedUserUid: user.uid },
        });
        return tx.bookCompositionTemplate.findUnique({
          where: { uid },
          include: includeItems,
        });
      });
      if (updated === null) {
        throw new HttpError(404, "Book composition not found", ErrorCode.NOT_FOUND);
      }
      return formatComposition(updated);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<void> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    await prisma.bookCompositionTemplate.delete({ where: { uid } });
    logger.log("BookComposition deleted", { uid });
  };
}
