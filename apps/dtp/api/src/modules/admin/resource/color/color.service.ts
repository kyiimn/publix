import { prisma, type Color } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  DEFAULT_LIMIT,
  type ColorListQuery,
  type ColorResponse,
  type CreateColorRequest,
  type UpdateColorRequest,
} from "@publix/dtp-dto";

const logger = createLogger("ColorService");

export const formatColor = (color: Color): ColorResponse => ({
  uid: color.uid,
  companyUid: color.companyUid,
  name: color.name,
  description: color.description,
  c: color.c,
  m: color.m,
  y: color.y,
  k: color.k,
  sort: color.sort,
  isUse: color.isUse,
  createdAt: color.createdAt.toISOString(),
  updatedAt: color.updatedAt.toISOString(),
});

export class ColorService {
  getAll = async (
    companyUid: string,
    query: ColorListQuery,
  ): Promise<{ items: ColorResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(isUse !== undefined && { isUse }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const rows = effectiveLimit
      ? await prisma.color.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.color.findMany({ where, orderBy: { [sortBy]: sortOrder } });
    const total = await prisma.color.count({ where });
    return { items: rows.map(formatColor), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<ColorResponse> => {
    const color = await prisma.color.findUnique({ where: { uid } });
    if (!color || color.companyUid !== companyUid) {
      throw new HttpError(404, "Color not found", ErrorCode.NOT_FOUND);
    }
    return formatColor(color);
  };

  create = async (companyUid: string, dto: CreateColorRequest): Promise<ColorResponse> => {
    try {
      const color = await prisma.color.create({
        data: {
          companyUid,
          name: dto.name,
          description: dto.description ?? null,
          c: dto.c,
          m: dto.m,
          y: dto.y,
          k: dto.k,
          sort: dto.sort,
          isUse: dto.isUse,
        },
      });
      logger.log("Color created", { uid: color.uid });
      return formatColor(color);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateColorRequest,
  ): Promise<ColorResponse> => {
    await this.getByUid(companyUid, uid);
    try {
      const color = await prisma.color.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.c !== undefined && { c: dto.c }),
          ...(dto.m !== undefined && { m: dto.m }),
          ...(dto.y !== undefined && { y: dto.y }),
          ...(dto.k !== undefined && { k: dto.k }),
          ...(dto.sort !== undefined && { sort: dto.sort }),
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
        },
      });
      return formatColor(color);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.color.delete({ where: { uid } });
    logger.log("Color deleted", { uid });
  };
}
