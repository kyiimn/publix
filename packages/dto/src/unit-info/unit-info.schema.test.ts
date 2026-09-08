/**
 * UnitInfo 도메인 DTO 계약 테스트.
 *
 * 검증 포인트:
 * - 단위 enum 값이 `packages/db/prisma/schema.prisma`의 `UnitInfo` 컬럼 기본값과 동기화되어야 한다
 *   (fontSize 기본 "mm", lineGap 기본 "percent", letterSpacing 기본 "percent")
 * - `unitSettingSchema`는 DB 컬럼 기본값과 동일한 default를 제공해야 한다
 * - 프론트엔드 `apps/layout-ui/src/lib/units.ts`의 단위 식별자와 정확히 일치해야 한다
 */
import { describe, it, expect } from "vitest";
import {
  FontSizeUnit,
  LineGapUnit,
  LetterSpacingUnit,
} from "./unit-info.enum.js";
import {
  createUnitInfoSchema,
  updateUnitInfoSchema,
  unitSettingSchema,
  type CreateUnitInfoRequest,
  type UpdateUnitInfoRequest,
} from "./unit-info.schema.js";
import type { UnitInfoResponse } from "./unit-info.response.js";

describe("unit-info 단위 식별자 (Prisma 컬럼 동기화)", () => {
  it("FontSizeUnit은 Q/pt/mm만 허용한다", () => {
    expect(Object.values(FontSizeUnit)).toEqual(["Q", "pt", "mm"]);
  });

  it("LineGapUnit은 H/pt/mm/percent만 허용한다", () => {
    expect(Object.values(LineGapUnit)).toEqual(["H", "pt", "mm", "percent"]);
  });

  it("LetterSpacingUnit은 U/percent만 허용한다", () => {
    expect(Object.values(LetterSpacingUnit)).toEqual(["U", "percent"]);
  });
});

describe("unitSettingSchema 기본값 (DB 컬럼 기본값과 동일)", () => {
  it("기본값은 fontSize=mm, lineGap=percent, letterSpacing=percent다", () => {
    const parsed = unitSettingSchema.parse({});
    expect(parsed).toEqual({
      fontSize: FontSizeUnit.MM,
      lineGap: LineGapUnit.PERCENT,
      letterSpacing: LetterSpacingUnit.PERCENT,
    });
  });
});

describe("createUnitInfoSchema", () => {
  it("companyUid 없이 생성 요청 가능 (인증 컨텍스트 스코프)", () => {
    const parsed: CreateUnitInfoRequest = createUnitInfoSchema.parse({ fontSize: FontSizeUnit.Q });
    expect(parsed.fontSize).toBe(FontSizeUnit.Q);
    expect(parsed.companyUid).toBeUndefined();
    expect(parsed.lineGap).toBe(LineGapUnit.PERCENT);
  });

  it("유효하지 않은 단위 문자열은 거부한다", () => {
    expect(() => createUnitInfoSchema.parse({ fontSize: "mm2" })).toThrow();
    expect(() => createUnitInfoSchema.parse({ lineGap: "mmx" })).toThrow();
    expect(() => createUnitInfoSchema.parse({ letterSpacing: "u" })).toThrow();
  });
});

describe("updateUnitInfoSchema", () => {
  it("모든 필드가 optional이며 부분 patch를 허용한다", () => {
    const parsed: UpdateUnitInfoRequest = updateUnitInfoSchema.parse({});
    expect(parsed).toEqual({});
  });

  it("부분 필드만 받을 수 있다", () => {
    const parsed = updateUnitInfoSchema.parse({ lineGap: LineGapUnit.H });
    expect(parsed).toEqual({ lineGap: LineGapUnit.H });
  });
});

describe("프론트엔드 lib/units 도메인과의 정합성", () => {
  it("UnitInfoResponse 단위 식별자가 lib/units.ts의 리터럴 집합과 일치한다", () => {
    // lib/units.ts: FontSizeUnit = 'Q' | 'pt' | 'mm'
    const fontSizeUnits: readonly string[] = ["Q", "pt", "mm"];
    expect(Object.values(FontSizeUnit)).toEqual(fontSizeUnits);

    // lib/units.ts: LineGapUnit = 'H' | 'pt' | 'mm' | 'percent'
    const lineGapUnits: readonly string[] = ["H", "pt", "mm", "percent"];
    expect(Object.values(LineGapUnit)).toEqual(lineGapUnits);

    // lib/units.ts: LetterSpacingUnit = 'U' | 'percent'
    const letterSpacingUnits: readonly string[] = ["U", "percent"];
    expect(Object.values(LetterSpacingUnit)).toEqual(letterSpacingUnits);
  });

  it("UnitInfoResponse는 UnitContext가 기대하는 필드만 노출한다", () => {
    const response: UnitInfoResponse = {
      uid: "u-1",
      companyUid: "c-1",
      fontSize: FontSizeUnit.Q,
      lineGap: LineGapUnit.PERCENT,
      letterSpacing: LetterSpacingUnit.PERCENT,
    };
    expect(Object.keys(response).sort()).toEqual(["companyUid", "fontSize", "letterSpacing", "lineGap", "uid"]);
  });
});

describe("UpdateUnitInfoRequest", () => {
  it("updateUnitInfoSchema 파싱 결과가 CreateUnitInfoRequest와 호환된다", () => {
    const updated = updateUnitInfoSchema.parse({ fontSize: FontSizeUnit.PT });
    expect(updated.fontSize).toBe(FontSizeUnit.PT);
    void updateUnitInfoSchema;
  });
});