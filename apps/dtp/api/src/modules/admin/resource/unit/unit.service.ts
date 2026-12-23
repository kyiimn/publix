import { prisma, type Unit } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateUnitRequest, UnitResponse, UpdateUnitRequest } from "@publix/dtp-dto";

const logger = createLogger("UnitService");

export const formatUnit = (unit: Unit): UnitResponse => ({
  uid: unit.uid,
  companyUid: unit.companyUid,
  fontSize: unit.fontSize,
  lineGap: unit.lineGap,
  letterSpacing: unit.letterSpacing,
});

export class UnitService {
  getAll = async (companyUid: string): Promise<{ items: UnitResponse[]; total: number }> => {
    const rows = await prisma.unit.findMany({ where: { companyUid } });
    return { items: rows.map(formatUnit), total: rows.length };
  };

  getByUid = async (companyUid: string, uid: string): Promise<UnitResponse> => {
    const unit = await prisma.unit.findUnique({ where: { uid } });
    if (!unit || unit.companyUid !== companyUid) {
      throw new HttpError(404, "단위를 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    return formatUnit(unit);
  };

  create = async (companyUid: string, dto: CreateUnitRequest): Promise<UnitResponse> => {
    try {
      const unit = await prisma.unit.create({
        data: {
          companyUid,
          fontSize: dto.fontSize,
          lineGap: dto.lineGap,
          letterSpacing: dto.letterSpacing,
        },
      });
      logger.log("Unit created", { uid: unit.uid });
      return formatUnit(unit);
    } catch (error) {
      return throwPrismaAsHttpError(error, { companyUid: "companyUid" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateUnitRequest,
  ): Promise<UnitResponse> => {
    await this.getByUid(companyUid, uid);
    const unit = await prisma.unit.update({
      where: { uid },
      data: {
        ...(dto.fontSize !== undefined && { fontSize: dto.fontSize }),
        ...(dto.lineGap !== undefined && { lineGap: dto.lineGap }),
        ...(dto.letterSpacing !== undefined && { letterSpacing: dto.letterSpacing }),
      },
    });
    return formatUnit(unit);
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.unit.delete({ where: { uid } });
    logger.log("Unit deleted", { uid });
  };
}
