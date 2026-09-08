import { z } from "zod";
import { FontSizeUnit, LineGapUnit, LetterSpacingUnit } from "./unit-info.enum.js";

/**
 * 업체별 조판 단위 설정 필드 묶음.
 * 3종 단위(글자크기/행간/자간)의 표시 단위를 한 줄에 정의한다.
 * 각 값은 `unit-info.enum.ts`의 단위 식별자로 좁혀진다 — 자유 문자열은 계약 위반이다.
 */
export const unitSettingSchema = z.object({
  fontSize: z.enum([FontSizeUnit.Q, FontSizeUnit.PT, FontSizeUnit.MM]).default(FontSizeUnit.MM),
  lineGap: z.enum([LineGapUnit.H, LineGapUnit.PT, LineGapUnit.MM, LineGapUnit.PERCENT]).default(LineGapUnit.PERCENT),
  letterSpacing: z.enum([LetterSpacingUnit.U, LetterSpacingUnit.PERCENT]).default(LetterSpacingUnit.PERCENT),
});

// ── Create ────────────────────────────────────────────────────────────

/**
 * Schema for creating a company's unit setting.
 * 한 업체에 설정은 1행이므로 `companyUid`로 식별되며, 재요청 시 upsert 계약을 따른다.
 * `companyUid`가 없으면 인증 컨텍스트의 회사로 스코프된다.
 */
export const createUnitInfoSchema = unitSettingSchema.extend({
  companyUid: z.string().uuid().optional(),
});

// ── Update ────────────────────────────────────────────────────────────

/**
 * Schema for updating a company's unit setting.
 * All fields are optional — only provided fields are patched.
 * `unitSettingSchema.partial()`을 쓰지 않는 이유: base 필드의 `.default()`가
 * Zod 파싱에서 유지되어 누락 필드가 기본값으로 채워지는 부작용이 있다.
 * 부분 patch 계약은 누락 필드를 "수정 없음"으로 해석해야 하므로
 * 기본값 없는 독립 enum으로 선언한다.
 */
export const updateUnitInfoSchema = z.object({
  fontSize: z.enum([FontSizeUnit.Q, FontSizeUnit.PT, FontSizeUnit.MM]).optional(),
  lineGap: z.enum([LineGapUnit.H, LineGapUnit.PT, LineGapUnit.MM, LineGapUnit.PERCENT]).optional(),
  letterSpacing: z.enum([LetterSpacingUnit.U, LetterSpacingUnit.PERCENT]).optional(),
});

// ── Params ────────────────────────────────────────────────────────────

/**
 * Schema for route params containing a company UID
 * (e.g. `GET /unit-info/:companyUid`).
 */
export const unitInfoCompanyUidParamSchema = z.object({
  companyUid: z.string().uuid(),
});

/**
 * Schema for queries scoped by `companyUid`
 * (e.g. `GET /unit-info?companyUid=`).
 */
export const unitInfoListQuerySchema = z.object({
  companyUid: z.string().uuid(),
});

// ── Inferred types ────────────────────────────────────────────────────

export type UnitSetting = z.infer<typeof unitSettingSchema>;
export type CreateUnitInfoRequest = z.infer<typeof createUnitInfoSchema>;
export type UpdateUnitInfoRequest = z.infer<typeof updateUnitInfoSchema>;
export type UnitInfoCompanyUidParam = z.infer<typeof unitInfoCompanyUidParamSchema>;
export type UnitInfoListQuery = z.infer<typeof unitInfoListQuerySchema>;