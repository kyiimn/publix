import { prisma } from "@publix/cts-db";
import { createLogger, ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { MEDIA_SCOPE_INCLUDE, formatMediaScoped } from "@/lib/media-scope";
import { DEFAULT_LIMIT, type CreateTextStylePresetRequest, type UpdateTextStylePresetRequest, type TextStylePresetListQuery, type ReorderTextStylePresetRequest } from "@publix/cts-dto";

const logger = createLogger("TextStylePresetService");

export class TextStylePresetService {
  getAll = async (companyUid: string, query: TextStylePresetListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, styleType, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(styleType !== undefined && { styleType }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: MEDIA_SCOPE_INCLUDE,
        })
      : await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: MEDIA_SCOPE_INCLUDE,
        });

    const total = await prisma.textStylePresetInfo.count({ where });

    return { items: items.map(formatMediaScoped), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.textStylePresetInfo.findUnique({ where: { uid }, include: MEDIA_SCOPE_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "TextStylePreset not found", ErrorCode.NOT_FOUND);
    }
    return formatMediaScoped(entity);
  };

  create = async (companyUid: string, dto: CreateTextStylePresetRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.textStylePresetInfo.create({
        data: {
          mediaUid: dto.mediaUid,
          styleType: dto.styleType,
          name: dto.name,
          data: dto.data,
          sort: dto.sort,
          isUse: dto.isUse,
        },
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("TextStylePreset created", { uid: entity.uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateTextStylePresetRequest) => {
    const existing = await this.getByUid(companyUid, uid);
    if (existing.styleType === "CHARACTER" && dto.data?.paragraphStyle !== undefined) {
      throw new HttpError(400, "Character style cannot have paragraphStyle", ErrorCode.VALIDATION_ERROR);
    }
    if (existing.styleType === "CHARACTER" && dto.data?.nextStyle !== undefined) {
      throw new HttpError(400, "Character style cannot have nextStyle", ErrorCode.VALIDATION_ERROR);
    }
    const normalizedData = dto.data !== undefined
      ? existing.styleType === "CHARACTER"
        ? {
            ...(dto.data.basedOn !== undefined && { basedOn: dto.data.basedOn }),
            textStyle: dto.data.textStyle ?? {},
          }
        : {
            ...(dto.data.basedOn !== undefined && { basedOn: dto.data.basedOn }),
            ...(dto.data.nextStyle !== undefined && { nextStyle: dto.data.nextStyle }),
            textStyle: dto.data.textStyle ?? {},
            paragraphStyle: dto.data.paragraphStyle ?? {},
          }
      : undefined;
    const data = {
      ...(normalizedData !== undefined && { data: normalizedData }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.textStylePresetInfo.update({
        where: { uid },
        data,
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("TextStylePreset updated", { uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.textStylePresetInfo.delete({ where: { uid } });
    logger.log("TextStylePreset deleted", { uid });
  };

  /**
   * 한 매체 내 프리셋 순서를 일괄 재정렬한다.
   * `uids`의 배열 인덱스가 새 `sort` 값이 된다.
   *
   * PostgreSQL은 deferred unique constraint를 지원하지 않으므로(Prisma
   * `setDeferredMode`는 MySQL 전용), 트랜잭션 안에서 전 행을 음수 임시
   * 오프셋으로 먼저 밀어낸 뒤 최종 값을 쓴다 — 직접 스왑을 포함한 모든
   * 중간 상태에서 P2002가 발생하지 않는다.
   *
   * 모든 uid가 해당 매체에 속해야 하며(소유 검증), 누락·미소속 uid는 404.
   *
   * @param companyUid - 업체 UID (JWT companyUid)
   * @param dto - 매체 UID + 전체 순서 목록
   * @returns 재정렬된 프리셋 목록 (media 스코프 정보 포함)
   * @throws HttpError 404 - 목록에 없는 uid 또는 타 매체 프리셋 포함
   * @throws HttpError 422 - DB 제약 위반 (prisma error 매핑)
   */
  reorder = async (companyUid: string, dto: ReorderTextStylePresetRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);

    const rows = await prisma.textStylePresetInfo.findMany({
      where: { mediaUid: dto.mediaUid, styleType: dto.styleType, uid: { in: dto.uids } },
      select: { uid: true },
    });
    const foundUids = new Set(rows.map((r) => r.uid));
    const missing = dto.uids.filter((uid) => !foundUids.has(uid));
    if (missing.length > 0) {
      throw new HttpError(404, `TextStylePreset not found: ${missing.join(", ")}`, ErrorCode.NOT_FOUND);
    }

    try {
      const entities = await prisma.$transaction(async (tx) => {
        // 1차 패스: 전체를 음수 임시 sort로 이동 — 목표 범위(0..n-1)와 겹치지 않는다
        await tx.textStylePresetInfo.updateMany({
          where: { mediaUid: dto.mediaUid, styleType: dto.styleType, uid: { in: dto.uids } },
          data: { sort: { decrement: 1_000_000 } },
        });
        // 2차 패스: 배열 인덱스 = 최종 sort
        const updated = await Promise.all(
          dto.uids.map((uid, index) =>
            tx.textStylePresetInfo.update({
              where: { uid },
              data: { sort: index },
              include: MEDIA_SCOPE_INCLUDE,
            }),
          ),
        );
        return updated;
      });
      logger.log("TextStylePreset reordered", { mediaUid: dto.mediaUid, count: dto.uids.length });
      return entities.map(formatMediaScoped);
    } catch (error) {
      throwPrismaAsHttpError(error, { sort: "sort" });
    }
  };
}