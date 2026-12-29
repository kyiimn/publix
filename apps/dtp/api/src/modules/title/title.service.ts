import { Prisma, prisma, type Title } from "@publix/dtp-db";
import {
  cmykPercentToByte,
  createLogger,
  ErrorCode,
  HttpError,
  isSystemSwatchName,
  validateSwatchGraph,
  type CMYKColorSet,
} from "@publix/core";

const FORBIDDEN_SWATCH_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "default",
]);
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertCompanyPlanner,
  assertTitleAnyRole,
  assertTitleRole,
  listAssignedTitleUids,
} from "@/lib/edition-guard";
import { isAdmin } from "@/lib/request-guards";
import { assertFontOwnership, getCompanyLimits, withCompanyQuotaLock } from "@/lib/scope-assertions";
import {
  DEFAULT_LIMIT,
  type ColorOverrideRequest,
  type ColorOverrideResponse,
  type CreateTitleRequest,
  type FontPolicyRequest,
  type FontPolicyResponse,
  type TitleListQuery,
  type TitleResponse,
  type UpdateTitleRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

const logger = createLogger("TitleService");

const EPOCH_ISO = new Date(0).toISOString();

/**
 * Converts a JSON column input to its Prisma input form.
 *
 * `undefined` leaves the column untouched, `null` becomes `Prisma.JsonNull`
 * (explicit JSON NULL), and any other value is passed through as JSON input.
 *
 * @param value - Raw JSON column value from a parsed DTO.
 * @returns Prisma JSON input, `Prisma.JsonNull`, or `undefined` when unset.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * authorsJson: toJsonInput(dto.authorsJson); // undefined → untouched, null → JsonNull
 * ```
 */
export const toJsonInput = (
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
};

export const formatTitle = (title: Title): TitleResponse => ({
  uid: title.uid,
  companyUid: title.companyUid,
  publicationType: title.publicationType,
  name: title.name,
  subtitle: title.subtitle,
  imprint: title.imprint,
  series: title.series,
  authorsJson: title.authorsJson,
  issn: title.issn,
  onixMetadata: title.onixMetadata,
  sort: title.sort,
  isUse: title.isUse,
  createdAt: title.createdAt.toISOString(),
  updatedAt: title.updatedAt.toISOString(),
});

const formatFontPolicy = (
  titleUid: string,
  policy: {
    uid: string;
    policyMode: "INHERIT_ALL" | "ALLOWLIST" | "EXTEND";
    items: { fontUid: string; sort: number }[];
    createdAt: Date;
    updatedAt: Date;
  } | null,
): FontPolicyResponse =>
  policy === null
    ? {
        uid: "",
        titleUid,
        policyMode: "INHERIT_ALL",
        items: [],
        createdAt: EPOCH_ISO,
        updatedAt: EPOCH_ISO,
      }
    : {
        uid: policy.uid,
        titleUid,
        policyMode: policy.policyMode,
        items: policy.items
          .map((item) => ({ fontUid: item.fontUid, sort: item.sort }))
          .sort((a, b) => a.sort - b.sort),
        createdAt: policy.createdAt.toISOString(),
        updatedAt: policy.updatedAt.toISOString(),
      };

const formatColorOverride = (
  titleUid: string,
  override: {
    uid: string;
    items: {
      swatchKey: string;
      operation: "OVERRIDE" | "EXTEND" | "HIDE";
      c: number | null;
      m: number | null;
      y: number | null;
      k: number | null;
      sort: number;
    }[];
    createdAt: Date;
    updatedAt: Date;
  } | null,
): ColorOverrideResponse =>
  override === null
    ? { uid: "", titleUid, items: [], createdAt: EPOCH_ISO, updatedAt: EPOCH_ISO }
    : {
        uid: override.uid,
        titleUid,
        items: override.items
          .map((item) => ({
            swatchKey: item.swatchKey,
            operation: item.operation,
            c: item.c,
            m: item.m,
            y: item.y,
            k: item.k,
            sort: item.sort,
          }))
          .sort((a, b) => a.sort - b.sort),
        createdAt: override.createdAt.toISOString(),
        updatedAt: override.updatedAt.toISOString(),
      };

export class TitleService {
  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: TitleListQuery,
  ): Promise<{ items: TitleResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, mine, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const useMine = (mine ?? true) && !isAdmin(user);

    let allowedUids: string[] | undefined;
    if (useMine) {
      allowedUids = await listAssignedTitleUids(companyUid, user);
    }

    const where = {
      companyUid,
      ...(allowedUids !== undefined && { uid: { in: allowedUids } }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const rows = effectiveLimit
      ? await prisma.title.findMany({
          where,
          orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.title.findMany({ where, orderBy: [{ sort: "asc" }, { createdAt: "desc" }] });
    const total = await prisma.title.count({ where });
    return { items: rows.map(formatTitle), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<TitleResponse> => {
    const title = await prisma.title.findUnique({ where: { uid } });
    if (!title || title.companyUid !== companyUid) {
      throw new HttpError(404, "출판물을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    await assertTitleAnyRole(user, uid);
    return formatTitle(title);
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateTitleRequest,
  ): Promise<TitleResponse> => {
    await assertCompanyPlanner(user);
    try {
      const title = await withCompanyQuotaLock(companyUid, async (tx) => {
        const limits = await getCompanyLimits(companyUid, tx);
        const count = await tx.title.count({ where: { companyUid } });
        if (limits.maxTitles > 0 && count >= limits.maxTitles) {
          throw new HttpError(422, "출판물 생성 한도를 초과했습니다.", ErrorCode.TITLE_LIMIT_EXCEEDED);
        }
        return tx.title.create({
          data: {
            companyUid,
            publicationType: dto.publicationType,
            name: dto.name,
            subtitle: dto.subtitle ?? null,
            imprint: dto.imprint ?? null,
            series: dto.series ?? null,
            issn: dto.issn ?? null,
            authorsJson: toJsonInput(dto.authorsJson),
            onixMetadata: toJsonInput(dto.onixMetadata),
            createdUserUid: user.uid,
            updatedUserUid: user.uid,
          },
        });
      });
      logger.log("Title created", { uid: title.uid });
      return formatTitle(title);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateTitleRequest,
  ): Promise<TitleResponse> => {
    await assertTitleRole(user, uid, "EDITOR");
    if (dto.publicationType !== undefined) {
      const existing = await prisma.title.findUnique({ where: { uid } });
      if (existing === null || existing.companyUid !== companyUid) {
        throw new HttpError(404, "출판물을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
      }
      if (existing.publicationType !== dto.publicationType) {
        const editionCount = await prisma.edition.count({ where: { titleUid: uid } });
        if (editionCount > 0) {
          throw new HttpError(
            409,
            "발행본이 존재하는 동안에는 publicationType을 변경할 수 없습니다.",
            ErrorCode.ENTITY_IN_USE,
          );
        }
      }
    }
    try {
      const title = await prisma.title.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.publicationType !== undefined && { publicationType: dto.publicationType }),
          ...(dto.subtitle !== undefined && { subtitle: dto.subtitle }),
          ...(dto.imprint !== undefined && { imprint: dto.imprint }),
          ...(dto.series !== undefined && { series: dto.series }),
          ...(dto.issn !== undefined && { issn: dto.issn }),
          ...(dto.authorsJson !== undefined && { authorsJson: toJsonInput(dto.authorsJson) }),
          ...(dto.onixMetadata !== undefined && { onixMetadata: toJsonInput(dto.onixMetadata) }),
          updatedUserUid: user.uid,
        },
      });
      return formatTitle(title);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (companyUid: string, user: AuthUserEntity, uid: string): Promise<void> => {
    if (!isAdmin(user)) {
      throw new HttpError(403, "관리자 권한이 필요합니다.", ErrorCode.ROLE_DENIED);
    }
    const title = await prisma.title.findUnique({ where: { uid } });
    if (!title || title.companyUid !== companyUid) {
      throw new HttpError(404, "출판물을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    await prisma.$transaction(async (tx) => {
      const [editions, articles] = await Promise.all([
        tx.edition.count({ where: { titleUid: uid } }),
        tx.article.count({ where: { titleUid: uid } }),
      ]);
      if (editions > 0 || articles > 0) {
        throw new HttpError(409, "출판물이 사용 중입니다.", ErrorCode.ENTITY_IN_USE);
      }
      await tx.title.delete({ where: { uid } });
    });
    logger.log("Title deleted", { uid });
  };

  getFontPolicy = async (
    user: AuthUserEntity,
    titleUid: string,
  ): Promise<FontPolicyResponse> => {
    await assertTitleRole(user, titleUid, "EDITOR");
    const policy = await prisma.titleFontPolicy.findUnique({
      where: { titleUid },
      include: { items: true },
    });
    return formatFontPolicy(titleUid, policy);
  };

  putFontPolicy = async (
    user: AuthUserEntity,
    titleUid: string,
    dto: FontPolicyRequest,
  ): Promise<FontPolicyResponse> => {
    await assertTitleRole(user, titleUid, "EDITOR");
    const fontUidSet = new Set(dto.items.map((item) => item.fontUid));
    if (fontUidSet.size !== dto.items.length) {
      throw new HttpError(422, "글꼴 정책 항목에 중복된 fontUid가 있습니다.", ErrorCode.VALIDATION_ERROR);
    }
    const distinctFontUids = [...fontUidSet];
    await Promise.all(
      distinctFontUids.map(async (fontUid) => {
        await assertFontOwnership(user.companyUid, fontUid);
        const font = await prisma.font.findUnique({
          where: { uid: fontUid },
          select: { titleUid: true },
        });
        if (font !== null && font.titleUid !== null && font.titleUid !== titleUid) {
          throw new HttpError(
            422,
            "글꼴이 다른 출판물에 속해 있습니다.",
            ErrorCode.VALIDATION_ERROR,
          );
        }
      }),
    );
    try {
      const policy = await prisma.$transaction(async (tx) => {
        const saved = await tx.titleFontPolicy.upsert({
          where: { titleUid },
          create: { titleUid, policyMode: dto.policyMode },
          update: { policyMode: dto.policyMode },
        });
        await tx.titleFontItem.deleteMany({ where: { policyUid: saved.uid } });
        if (dto.items.length > 0) {
          await tx.titleFontItem.createMany({
            data: dto.items.map((item) => ({
              policyUid: saved.uid,
              fontUid: item.fontUid,
              sort: item.sort,
            })),
          });
        }
        return tx.titleFontPolicy.findUnique({
          where: { uid: saved.uid },
          include: { items: true },
        });
      });
      return formatFontPolicy(titleUid, policy);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  getColorOverride = async (
    user: AuthUserEntity,
    titleUid: string,
  ): Promise<ColorOverrideResponse> => {
    await assertTitleRole(user, titleUid, "EDITOR");
    const override = await prisma.titleColorOverride.findUnique({
      where: { titleUid },
      include: { items: true },
    });
    return formatColorOverride(titleUid, override);
  };

  putColorOverride = async (
    user: AuthUserEntity,
    titleUid: string,
    dto: ColorOverrideRequest,
  ): Promise<ColorOverrideResponse> => {
    await assertTitleRole(user, titleUid, "EDITOR");
    const swatchKeySet = new Set(dto.items.map((item) => item.swatchKey));
    if (swatchKeySet.size !== dto.items.length) {
      throw new HttpError(422, "색상 오버라이드 항목에 중복된 swatchKey가 있습니다.", ErrorCode.VALIDATION_ERROR);
    }
    const candidateSwatches: CMYKColorSet = Object.create(null) as CMYKColorSet;
    for (const item of dto.items) {
      if (
        typeof item.swatchKey !== "string" ||
        item.swatchKey.trim().length === 0 ||
        item.swatchKey !== item.swatchKey.trim() ||
        FORBIDDEN_SWATCH_KEYS.has(item.swatchKey) ||
        isSystemSwatchName(item.swatchKey)
      ) {
        throw new HttpError(
          422,
          `유효하지 않거나 보호된 swatchKey입니다: "${item.swatchKey}"`,
          ErrorCode.VALIDATION_ERROR,
        );
      }
      if (item.operation === "HIDE") continue;
      if (
        typeof item.c === "number" &&
        typeof item.m === "number" &&
        typeof item.y === "number" &&
        typeof item.k === "number"
      ) {
        candidateSwatches[item.swatchKey] = {
          c: cmykPercentToByte(item.c),
          m: cmykPercentToByte(item.m),
          y: cmykPercentToByte(item.y),
          k: cmykPercentToByte(item.k),
        };
      }
    }
    const graphIssues = validateSwatchGraph(candidateSwatches);
    if (graphIssues.length > 0) {
      throw new HttpError(
        422,
        `유효하지 않은 색상 스와치 그래프: ${graphIssues[0]!.message}`,
        ErrorCode.VALIDATION_ERROR,
      );
    }
    try {
      const override = await prisma.$transaction(async (tx) => {
        const saved = await tx.titleColorOverride.upsert({
          where: { titleUid },
          create: { titleUid },
          update: {},
        });
        await tx.titleColorItem.deleteMany({ where: { overrideUid: saved.uid } });
        if (dto.items.length > 0) {
          await tx.titleColorItem.createMany({
            data: dto.items.map((item) => ({
              overrideUid: saved.uid,
              swatchKey: item.swatchKey,
              operation: item.operation,
              c: item.c ?? null,
              m: item.m ?? null,
              y: item.y ?? null,
              k: item.k ?? null,
              sort: item.sort,
            })),
          });
        }
        return tx.titleColorOverride.findUnique({
          where: { uid: saved.uid },
          include: { items: true },
        });
      });
      return formatColorOverride(titleUid, override);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}
