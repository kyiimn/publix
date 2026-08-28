import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreatePageStructRequest, UpdatePageStructRequest, PageStructListQuery } from "@paper-gen/dto";

const logger = createLogger("PageStructService");

const PAGE_STRUCT_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

/**
 * Prisma 조회 결과를 API 응답 형태로 변환한다.
 * `media` 관계를 펼쳐서 `companyUid`, `companyName`, `mediaName`을 최상위에 추가한다.
 *
 * @param pageStruct - Prisma 조회 결과 (media 관계 포함)
 * @returns `media`를 제거하고 company/media 정보를 평탄화한 응답 객체
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const formatPageStruct = (pageStruct: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = pageStruct;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class PageStructService {
  getAll = async (companyUid: string, query: PageStructListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.pageStructInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_STRUCT_INCLUDE,
        })
      : await prisma.pageStructInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PAGE_STRUCT_INCLUDE,
        });

    const total = await prisma.pageStructInfo.count({ where });

    return { items: items.map(formatPageStruct), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageStructInfo.findUnique({ where: { uid }, include: PAGE_STRUCT_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageStruct not found", "NOT_FOUND");
    }
    return formatPageStruct(entity);
  };

  create = async (companyUid: string, dto: CreatePageStructRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.pageStructInfo.create({
        data: {
          mediaUid: dto.mediaUid,
          name: dto.name,
          data: dto.data,
          sort: dto.sort,
          isUse: dto.isUse,
        },
        include: PAGE_STRUCT_INCLUDE,
      });
      logger.log("PageStruct created", { uid: entity.uid });
      return formatPageStruct(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageStructRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.data !== undefined && { data: dto.data }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.pageStructInfo.update({
        where: { uid },
        data,
        include: PAGE_STRUCT_INCLUDE,
      });
      logger.log("PageStruct updated", { uid });
      return formatPageStruct(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.pageStructInfo.delete({ where: { uid } });
    logger.log("PageStruct deleted", { uid });
  };
}