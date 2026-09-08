import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateUnitInfoRequest, UpdateUnitInfoRequest, UnitInfoResponse } from "@paper-gen/dto";
import { FontSizeUnit, LineGapUnit, LetterSpacingUnit } from "@paper-gen/dto";

const logger = createLogger("UnitInfoService");

/** DB에 설정 행이 없을 때 upsert 생성 시 채워지는 기본값 — UnitInfo 컬럼 default와 동일해야 한다. */
export const UNIT_INFO_DEFAULT: UnitInfoResponse = {
  uid: "",
  companyUid: "",
  fontSize: FontSizeUnit.MM,
  lineGap: LineGapUnit.PERCENT,
  letterSpacing: LetterSpacingUnit.PERCENT,
};

/**
 * UnitInfo 저장 로직.
 * 업체당 단일 행(1:1 설정)이므로 uid 기반 CRUD가 아니라 companyUid 스코프의
 * 조회(GET, 미존재 시 404)와 upsert(PUT)만 제공한다.
 */
export class UnitInfoService {
  /**
   * 업체의 단위 설정을 조회한다.
   * 설정 행이 없으면 404를 반환한다 — 최초 상태는 "설정 없음"이며,
   * 클라이언트가 404를 받으면 DB 컬럼 기본값(mm/%/%)으로 UI를 구성한다.
   *
   * @param companyUid - 업체 UID (JWT companyUid)
   * @returns 단위 설정 응답
   * @throws HttpError 404 - 설정 행이 없는 경우 (최초 상태)
   */
  get = async (companyUid: string): Promise<UnitInfoResponse> => {
    const unitInfo = await prisma.unitInfo.findUnique({ where: { companyUid } });
    if (!unitInfo) {
      throw new HttpError(404, "UnitInfo not found", "NOT_FOUND");
    }
    return {
      uid: unitInfo.uid,
      companyUid: unitInfo.companyUid,
      fontSize: unitInfo.fontSize as UnitInfoResponse["fontSize"],
      lineGap: unitInfo.lineGap as UnitInfoResponse["lineGap"],
      letterSpacing: unitInfo.letterSpacing as UnitInfoResponse["letterSpacing"],
    };
  };

  /**
   * 업체의 단위 설정을 저장한다 (upsert).
   * 기존 항목이 없으면 신규 생성, 있으면 제공된 필드만 patch한다.
   *
   * 이 설정은 글자크기/행간/자간의 전역 표시 단위이므로 변경 영향(기존 지면구조·
   * 면머리·템플릿·기존 지면의 단위 해석)을 로그 스냅샷(before/after)으로 남긴다.
   *
   * @param companyUid - 업체 UID (JWT companyUid)
   * @param dto - 단위 설정 값 (부분 patch 허용)
   * @returns 저장 결과 — 생성/수정 여부(before)와 저장 후 설정
   * @throws HttpError 422 - DB 제약 위반 (prisma error 매핑)
   */
  save = async (
    companyUid: string,
    dto: CreateUnitInfoRequest | UpdateUnitInfoRequest,
  ): Promise<{ created: boolean; before: UnitInfoResponse | null; unitInfo: UnitInfoResponse }> => {
    try {
      const existing = await prisma.unitInfo.findUnique({ where: { companyUid } });

      const saved = await prisma.unitInfo.upsert({
        where: { companyUid },
        create: {
          companyUid,
          fontSize: dto.fontSize ?? UNIT_INFO_DEFAULT.fontSize,
          lineGap: dto.lineGap ?? UNIT_INFO_DEFAULT.lineGap,
          letterSpacing: dto.letterSpacing ?? UNIT_INFO_DEFAULT.letterSpacing,
        },
        update: {
          ...(dto.fontSize !== undefined && { fontSize: dto.fontSize }),
          ...(dto.lineGap !== undefined && { lineGap: dto.lineGap }),
          ...(dto.letterSpacing !== undefined && { letterSpacing: dto.letterSpacing }),
        },
      });
      logger.debug("unit info saved", {
        companyUid,
        fontSize: saved.fontSize,
        created: existing === null,
      });

      const formatRow = (row: typeof saved): UnitInfoResponse => ({
        uid: row.uid,
        companyUid: row.companyUid,
        fontSize: row.fontSize as UnitInfoResponse["fontSize"],
        lineGap: row.lineGap as UnitInfoResponse["lineGap"],
        letterSpacing: row.letterSpacing as UnitInfoResponse["letterSpacing"],
      });

      return {
        created: existing === null,
        before: existing === null ? null : formatRow(existing),
        unitInfo: formatRow(saved),
      };
    } catch (error) {
      throwPrismaAsHttpError(error, { companyUid: "companyUid" });
    }
  };
}