import { prisma } from "@publix/cts-db";
import { createLogger } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import {
  DEFAULT_LIMIT,
  type CreateHolidayRequest,
  type UpdateHolidayRequest,
  type HolidayListQuery,
  type BatchCreateByPublicHolidayRequest,
  type DeleteAllHolidayQuery,
  type PublicHolidayItemResponse,
} from "@publix/cts-dto";
import { KOREAN_PUBLIC_HOLIDAYS, resolvePublicHolidays } from "./korean-public-holidays.js";
import { lunarToSolar } from "./lunar-calendar.js";

const logger = createLogger("HolidayService");

const HOLIDAY_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatHoliday = (holiday: { media: { companyUid: string; name: string; company: { name: string } } | null; [k: string]: unknown }) => {
  const { media, ...rest } = holiday;
  return {
    ...rest,
    companyUid: media?.companyUid ?? null,
    companyName: media?.company.name ?? null,
    mediaName: media?.name ?? null,
  };
};

export class HolidayService {
  getAll = async (companyUid: string, query: HolidayListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, year } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(year !== undefined && { year }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.holiday.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { year: sortOrder }, { month: sortOrder }, { day: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: HOLIDAY_INCLUDE,
        })
      : await prisma.holiday.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { year: sortOrder }, { month: sortOrder }, { day: sortOrder }],
          include: HOLIDAY_INCLUDE,
        });

    const total = await prisma.holiday.count({ where });

    return { items: items.map(formatHoliday), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.holiday.findUnique({ where: { uid }, include: HOLIDAY_INCLUDE });
    if (!entity || entity.media?.companyUid !== companyUid) {
      throw new HttpError(404, "Holiday not found", "NOT_FOUND");
    }
    return formatHoliday(entity);
  };

  create = async (companyUid: string, dto: CreateHolidayRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.holiday.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: HOLIDAY_INCLUDE,
      });
      logger.log("Holiday created", { uid: entity.uid });
      return formatHoliday(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateHolidayRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.year !== undefined && { year: dto.year }),
      ...(dto.month !== undefined && { month: dto.month }),
      ...(dto.day !== undefined && { day: dto.day }),
    };
    try {
      const entity = await prisma.holiday.update({
        where: { uid },
        data,
        include: HOLIDAY_INCLUDE,
      });
      logger.log("Holiday updated", { uid });
      return formatHoliday(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.holiday.delete({ where: { uid } });
    logger.log("Holiday deleted", { uid });
  };

  batchCreateByPublicHoliday = async (companyUid: string, dto: BatchCreateByPublicHolidayRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    const { mediaUid, year, holidays: selectedHolidayNames } = dto;

    const allResolved = resolvePublicHolidays(year, lunarToSolar);

    const selected = allResolved.filter(h => selectedHolidayNames.includes(h.name));

    const dates = selected.map(h => ({
      name: h.name,
      year: h.year,
      month: h.month,
      day: h.day,
      mediaUid,
    }));

    const result = await prisma.holiday.createMany({
      data: dates,
      skipDuplicates: true,
    });

    const items = await prisma.holiday.findMany({
      where: { mediaUid, year },
      orderBy: [{ month: 'asc' }, { day: 'asc' }],
      include: HOLIDAY_INCLUDE,
    });

    return {
      created: result.count,
      skipped: dates.length - result.count,
      items: items.map(formatHoliday),
    };
  };

  deleteAllByQuery = async (companyUid: string, query: DeleteAllHolidayQuery) => {
    const { mediaUid, year } = query;
    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(year !== undefined && { year }),
    };
    const result = await prisma.holiday.deleteMany({ where });
    logger.log("Holidays deleted by query", { count: result.count });
    return { deleted: result.count };
  };

  getPublicHolidayList = (year: number): PublicHolidayItemResponse[] => {
    const resolved = resolvePublicHolidays(year, lunarToSolar);
    return resolved.map((item) => {
      const originalName = item.name.replace("(대체휴일)", "");
      const definition = KOREAN_PUBLIC_HOLIDAYS.find((h) => h.name === originalName);
      return {
        name: item.name,
        year: item.year,
        month: item.month,
        day: item.day,
        isLunar: definition?.isLunar ?? false,
        substituteHoliday: definition?.substituteHoliday ?? false,
      };
    });
  };
}