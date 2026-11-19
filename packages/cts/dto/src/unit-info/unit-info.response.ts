/**
 * Response types for the unit-info domain.
 * These are pure output shapes — no Zod schema needed (server-side only).
 * @module unit-info/unit-info.response
 */
import type { FontSizeUnit, LineGapUnit, LetterSpacingUnit } from "./unit-info.enum.js";

/**
 * 업체별 조판 단위 설정 응답.
 * `UnitContext`(`apps/cts/layout/src/contexts/unit-context.tsx`)가 이 응답을 로딩해
 * 하드코딩 스텁(`getCompanyUnitConfig`)을 교체한다.
 */
export type UnitInfoResponse = {
  uid: string;
  companyUid: string;
  /** 글자크기 표시 단위 (엔진 저장 단위: mm) */
  fontSize: FontSizeUnit;
  /** 행간 표시 단위 (H·pt·mm → fixed 계열, percent → ratio 계열) */
  lineGap: LineGapUnit;
  /** 자간 표시 단위 (엔진 저장 단위: em) */
  letterSpacing: LetterSpacingUnit;
};