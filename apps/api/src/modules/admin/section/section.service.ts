import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateSectionRequest, UpdateSectionRequest, SectionListQuery } from "@paper-gen/dto";

const logger = createLogger("SectionService");

const SECTION_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatSection = (section: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = section;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class SectionService {
  getAll = async (mediaUid: string, query: SectionListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      mediaUid,
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { code: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };

    const items = effectiveLimit
      ? await prisma.sectionInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: SECTION_INCLUDE,
        })
      : await prisma.sectionInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: SECTION_INCLUDE,
        });

    const total = await prisma.sectionInfo.count({ where });

    return { items: items.map(formatSection), total, page, limit: effectiveLimit };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.sectionInfo.findUnique({ where: { uid }, include: SECTION_INCLUDE });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Section not found", "NOT_FOUND");
    }
    return formatSection(entity);
  };

  create = async (mediaUid: string, dto: CreateSectionRequest) => {
    try {
      const entity = await prisma.sectionInfo.create({
        data: { ...dto, mediaUid },
        include: SECTION_INCLUDE,
      });
      logger.log("Section created", { uid: entity.uid });
      return formatSection(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateSectionRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.sectionInfo.update({
        where: { uid },
        data,
        include: SECTION_INCLUDE,
      });
      logger.log("Section updated", { uid });
      return formatSection(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.sectionInfo.delete({ where: { uid } });
    logger.log("Section deleted", { uid });
  };
}