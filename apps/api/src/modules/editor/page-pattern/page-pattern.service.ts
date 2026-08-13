import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { buildStoragePath } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type {
  CreatePagePatternRequest,
  UpdatePagePatternRequest,
  PagePatternListQuery,
  PagePatternResponse,
} from "@paper-gen/dto";

const logger = createLogger("PagePatternService");

const PAGE_PATTERN_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  createdUser: { select: { name: true } },
  updatedUser: { select: { name: true } },
} as const;

type PagePatternWithRelations = {
  uid: string;
  mediaUid: string;
  title: string;
  description: string | null;
  position: "static" | "absolute" | null;
  type: "ELEMENT" | "TEXTSTYLE";
  createdUserUid: string | null;
  createdAt: Date;
  updatedUserUid: string | null;
  updatedAt: Date;
  media: { companyUid: string; name: string; company: { name: string } };
  createdUser: { name: string } | null;
  updatedUser: { name: string } | null;
};

/**
 * Prisma 조회 결과를 API 응답 형태로 변환한다.
 * `media`/`createdUser`/`updatedUser` 관계를 평탄화한다.
 *
 * @param entity - Prisma 조회 결과 (관계 포함)
 * @returns company/media/user 정보가 평탄화된 응답 객체
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const formatPagePattern = (entity: PagePatternWithRelations): PagePatternResponse => {
  const { media, createdUser, updatedUser, createdAt, updatedAt, ...rest } = entity;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    createdUserName: createdUser?.name ?? null,
    updatedUserName: updatedUser?.name ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
};

/**
 * storage에서 pattern JSON 본문을 읽어 반환한다.
 *
 * @param companyUid - 회사 범위
 * @param uid        - PagePattern uid
 * @param createdAt  - 경로 분할 기준 생성일
 * @returns documentData 객체, 파일이 없으면 빈 객체
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const readPatternDocument = async (
  companyUid: string,
  uid: string,
  createdAt: Date,
): Promise<Record<string, unknown>> => {
  const relativePath = buildStoragePath("pattern", companyUid, uid, "json", { createdAt });
  try {
    const buffer = await storage.read(relativePath);
    return JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
  } catch {
    logger.warn("Pattern file missing, returning empty document", { uid, relativePath });
    return {};
  }
};

export class PagePatternService {
  /**
   * 페이지 패턴 목록을 조회한다.
   *
   * @param companyUid - 회사 범위
   * @param query      - 목록 조회 쿼리 (페이징, 정렬, 필터)
   * @returns 패턴 목록과 총 개수
   * @throws 이 함수는 예외를 발생시키지 않습니다.
   */
  getAll = async (companyUid: string, query: PagePatternListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, type } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(type !== undefined && { type }),
      ...(search !== undefined && { title: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.pagePattern.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_PATTERN_INCLUDE,
        })
      : await prisma.pagePattern.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: PAGE_PATTERN_INCLUDE,
        });

    const total = await prisma.pagePattern.count({ where });

    return { items: items.map(formatPagePattern), total, page, limit: effectiveLimit };
  };

  /**
   * 단일 페이지 패턴을 조회하고 storage에서 documentData를 읽어 반환한다.
   *
   * @param companyUid - 회사 범위
   * @param uid        - PagePattern uid
   * @returns documentData가 포함된 패턴 응답
   * @throws HttpError 404 if PagePattern not found or outside company scope
   */
  getByUid = async (companyUid: string, uid: string): Promise<PagePatternResponse> => {
    const entity = await prisma.pagePattern.findUnique({
      where: { uid },
      include: PAGE_PATTERN_INCLUDE,
    });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePattern not found", "NOT_FOUND");
    }
    const documentData = await readPatternDocument(companyUid, uid, entity.createdAt);
    return { ...formatPagePattern(entity), documentData };
  };

  /**
   * 페이지 패턴을 생성하고 documentData를 storage에 저장한다.
   *
   * @param companyUid - 회사 범위
   * @param userUid     - 생성자 uid
   * @param dto         - 생성 요청 DTO
   * @returns 생성된 패턴 응답
   * @throws HttpError 422 on duplicate title, 400 on other DB errors
   */
  create = async (
    companyUid: string,
    userUid: string,
    dto: CreatePagePatternRequest,
  ): Promise<PagePatternResponse> => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.pagePattern.create({
        data: {
          mediaUid: dto.mediaUid,
          type: dto.type,
          title: dto.title,
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.position !== undefined && { position: dto.position }),
          createdUserUid: userUid,
          updatedUserUid: userUid,
        },
        include: PAGE_PATTERN_INCLUDE,
      });

      const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
      const relativePath = await storage.save("pattern", companyUid, entity.uid, jsonBuffer, "json", {
        createdAt: entity.createdAt,
      });
      logger.log("PagePattern file saved", { uid: entity.uid, relativePath });

      return formatPagePattern(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { title: "title" });
    }
  };

  /**
   * 페이지 패턴을 수정하고 documentData가 제공되면 storage 파일을 교체한다.
   *
   * @param companyUid - 회사 범위
   * @param userUid     - 수정자 uid
   * @param uid         - PagePattern uid
   * @param dto         - 수정 요청 DTO
   * @returns 수정된 패턴 응답
   * @throws HttpError 404 if PagePattern not found or outside company scope
   */
  update = async (
    companyUid: string,
    userUid: string,
    uid: string,
    dto: UpdatePagePatternRequest,
  ): Promise<PagePatternResponse> => {
    const existing = await prisma.pagePattern.findUnique({
      where: { uid },
      select: { createdAt: true, media: { select: { companyUid: true } } },
    });
    if (!existing || existing.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePattern not found", "NOT_FOUND");
    }

    const data = {
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.position !== undefined && { position: dto.position }),
      updatedUserUid: userUid,
    };

    try {
      const entity = await prisma.pagePattern.update({
        where: { uid },
        data,
        include: PAGE_PATTERN_INCLUDE,
      });

      if (dto.documentData !== undefined) {
        const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
        const relativePath = await storage.save("pattern", companyUid, uid, jsonBuffer, "json", {
          createdAt: entity.createdAt,
        });
        logger.log("PagePattern file updated", { uid, relativePath });
      }

      logger.log("PagePattern updated", { uid });
      return formatPagePattern(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * 페이지 패턴과 storage 파일을 삭제한다.
   *
   * @param companyUid - 회사 범위
   * @param uid        - PagePattern uid
   * @throws HttpError 404 if PagePattern not found or outside company scope
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await prisma.pagePattern.findUnique({
      where: { uid },
      select: { createdAt: true, media: { select: { companyUid: true } } },
    });
    if (!existing || existing.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePattern not found", "NOT_FOUND");
    }

    try {
      await storage.delete(buildStoragePath("pattern", companyUid, uid, "json", { createdAt: existing.createdAt }));
    } catch (error) {
      logger.warn("Failed to delete pattern file", { uid, error });
    }
    await prisma.pagePattern.delete({ where: { uid } });
    logger.log("PagePattern deleted", { uid });
  };
}