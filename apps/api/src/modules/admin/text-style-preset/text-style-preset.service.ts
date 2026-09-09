import { prisma } from "@paper-gen/db";
import { createLogger, ErrorCode } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateTextStylePresetRequest, UpdateTextStylePresetRequest, TextStylePresetListQuery } from "@paper-gen/dto";

const logger = createLogger("TextStylePresetService");

const TEXT_STYLE_PRESET_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

/**
 * Prisma 조회 결과를 API 응답 형태로 변환한다.
 * `media` 관계를 펼쳐서 `companyUid`, `companyName`, `mediaName`을 최상위에 추가한다.
 *
 * @param preset - Prisma 조회 결과 (media 관계 포함)
 * @returns `media`를 제거하고 company/media 정보를 평탄화한 응답 객체
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const formatTextStylePreset = (preset: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = preset;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class TextStylePresetService {
  getAll = async (companyUid: string, query: TextStylePresetListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: TEXT_STYLE_PRESET_INCLUDE,
        })
      : await prisma.textStylePresetInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: TEXT_STYLE_PRESET_INCLUDE,
        });

    const total = await prisma.textStylePresetInfo.count({ where });

    return { items: items.map(formatTextStylePreset), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.textStylePresetInfo.findUnique({ where: { uid }, include: TEXT_STYLE_PRESET_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "TextStylePreset not found", ErrorCode.NOT_FOUND);
    }
    return formatTextStylePreset(entity);
  };

  create = async (companyUid: string, dto: CreateTextStylePresetRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.textStylePresetInfo.create({
        data: {
          mediaUid: dto.mediaUid,
          name: dto.name,
          data: dto.data,
          sort: dto.sort,
          isUse: dto.isUse,
        },
        include: TEXT_STYLE_PRESET_INCLUDE,
      });
      logger.log("TextStylePreset created", { uid: entity.uid });
      return formatTextStylePreset(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateTextStylePresetRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.data !== undefined && { data: dto.data }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.textStylePresetInfo.update({
        where: { uid },
        data,
        include: TEXT_STYLE_PRESET_INCLUDE,
      });
      logger.log("TextStylePreset updated", { uid });
      return formatTextStylePreset(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", sort: "sort" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.textStylePresetInfo.delete({ where: { uid } });
    logger.log("TextStylePreset deleted", { uid });
  };
}