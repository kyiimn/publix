import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateHolidayRequest, UpdateHolidayRequest, HolidayListQuery } from "@paper-gen/dto";

const logger = createLogger("HolidayService");

export class HolidayService {
  getAll = async (mediaUid: string, query: HolidayListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const [items, total] = await Promise.all([
      prisma.holiday.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.holiday.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.holiday.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Holiday not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateHolidayRequest) => {
    try {
      const entity = await prisma.holiday.create({
        data: { ...dto, mediaUid },
      });
      logger.log("Holiday created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateHolidayRequest) => {
    await this.getByUid(mediaUid, uid);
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
      });
      logger.log("Holiday updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.holiday.delete({ where: { uid } });
    logger.log("Holiday deleted", { uid });
  };
}