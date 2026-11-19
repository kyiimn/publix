/**
 * Shared enums for the unit-info domain.
 * @module unit-info/unit-info.enum
 */

/**
 * 글자크기 표시 단위.
 * `packages/cts/db/prisma/schema.prisma`의 `UnitInfo.fontSize`(VarChar 10)에 저장되는 값과
 * 동기화되어야 한다. `@publix` 조판 엔진 저장 단위는 mm이며, 이 값은 UI 표시 단위다
 * (변환 공식: `RULES.md#units`).
 *
 * @example
 * // 글자크기 단위를 급(Q)으로 표시하는 업체의 UnitInfo 생성 요청
 * { companyUid: "c-1", fontSize: FontSizeUnit.Q, lineGap: LineGapUnit.PERCENT, letterSpacing: LetterSpacingUnit.PERCENT }
 */
export const FontSizeUnit = {
  Q: "Q",
  PT: "pt",
  MM: "mm",
} as const;

export type FontSizeUnit = (typeof FontSizeUnit)[keyof typeof FontSizeUnit];

/**
 * 행간 표시 단위.
 * H·pt·mm은 엔진 `lineGapMode: 'fixed'` 계열, percent는 `'ratio'` 계열에 대응한다.
 * `UnitInfo.lineGap`(VarChar 10)에 저장되는 값과 동기화되어야 한다.
 */
export const LineGapUnit = {
  H: "H",
  PT: "pt",
  MM: "mm",
  PERCENT: "percent",
} as const;

export type LineGapUnit = (typeof LineGapUnit)[keyof typeof LineGapUnit];

/**
 * 자간 표시 단위.
 * U는 1/32 Em, percent는 em의 백분율이다.
 * `UnitInfo.letterSpacing`(VarChar 10)에 저장되는 값과 동기화되어야 한다.
 */
export const LetterSpacingUnit = {
  U: "U",
  PERCENT: "percent",
} as const;

export type LetterSpacingUnit = (typeof LetterSpacingUnit)[keyof typeof LetterSpacingUnit];

/** 글자크기 단위 기본값 — `UnitInfo.fontSize` DB 컬럼 default와 동일 */
export const DEFAULT_FONT_SIZE_UNIT = FontSizeUnit.MM;

/** 행간 단위 기본값 — `UnitInfo.lineGap` DB 컬럼 default와 동일 */
export const DEFAULT_LINE_GAP_UNIT = LineGapUnit.PERCENT;

/** 자간 단위 기본값 — `UnitInfo.letterSpacing` DB 컬럼 default와 동일 */
export const DEFAULT_LETTER_SPACING_UNIT = LetterSpacingUnit.PERCENT;