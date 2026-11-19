/**
 * 조판 단위 변환 — 순수 함수 모듈.
 *
 * 엔진(`layout-element`)은 내부 단위로만 값을 저장한다:
 * - 글자크기 `TextStyle.fontSize` — mm
 * - 행간 `ParagraphStyle.lineGap` + `lineGapMode` — mode에 따라 배율(ratio) 또는 mm(fixed 계열)
 * - 자간 `TextStyle.letterSpacing` — em
 *
 * 이 모듈은 엔진 저장값 ↔ 업체별 UI 표시 단위(Q·pt·mm·H·%)의 변환 수학만 제공한다.
 * React 의존 없이 순수 함수로만 구성되며, 컨텍스트 바인딩은
 * `src/contexts/unit-context.tsx`가 담당한다.
 *
 * 변환 공식은 `RULES.md#units`(조판 엔진 단위 체계)를 따른다:
 * - 1 Q = 0.25 mm, 1 H = 0.25 mm, 1 pt ≈ 0.35278 mm (1 pt ≈ 1.411 Q와 정합)
 * - 1 Em = fontSize(mm), 1 U = 1/32 Em
 *
 * 모든 변환은 반올림하지 않는다. 화면 표시 자릿수는 소비 측
 * (`UnitInput`의 `maxDecimalDigits`)의 책임이다.
 */
import {
  DEFAULT_SHORTCUT_METRIC_STEPS,
  type LineGapMode,
  type ShortcutMetricSteps,
} from 'layout-element/react';

/** 글자크기 UI 표시 단위. 엔진 저장값은 mm. */
export type FontSizeUnit = 'Q' | 'pt' | 'mm';

/** 행간 UI 표시 단위. 엔진 저장값은 lineGap + lineGapMode. */
export type LineGapUnit = 'H' | 'pt' | 'mm' | 'percent';

/** 자간 UI 표시 단위. 엔진 저장값은 em. */
export type LetterSpacingUnit = 'U' | 'percent';

/** 업체별 단위 설정 — 어떤 종류를 어떤 단위로 표시할지 정의. */
export type CompanyUnitConfig = {
  fontSize: FontSizeUnit;
  lineGap: LineGapUnit;
  letterSpacing: LetterSpacingUnit;
};

/** 글자크기 단위 기본값 — `UnitInfo.fontSize` DB 컬럼 default(mm)와 동일. */
export const DEFAULT_FONT_SIZE_UNIT: FontSizeUnit = 'mm';

/** 행간 단위 기본값 — `UnitInfo.lineGap` DB 컬럼 default(percent)와 동일. */
export const DEFAULT_LINE_GAP_UNIT: LineGapUnit = 'percent';

/** 자간 단위 기본값 — `UnitInfo.letterSpacing` DB 컬럼 default(percent)와 동일. */
export const DEFAULT_LETTER_SPACING_UNIT: LetterSpacingUnit = 'percent';

/** UI→Style 변환 결과 행간 값. `'fixed-min'`은 생성하지 않는다 (정의만 존재, 미사용). */
export type LineGapStyleValue = {
  lineGap: number;
  lineGapMode: Exclude<LineGapMode, 'fixed-min'>;
};

/** 1 Q = 0.25 mm — 급 단위 정의값 (RULES.md#units) */
export const MM_PER_Q = 0.25;

/** 1 H = 0.25 mm — 배 단위 정의값 (RULES.md#units) */
export const MM_PER_H = 0.25;

/** 1 pt = 25.4/72 mm ≈ 0.35278 mm — 포인트 단위 정의값 (1 pt ≈ 1.411 Q와 정합) */
export const MM_PER_PT = 25.4 / 72;

/** 1 Em = 32 U — U 단위 정의값 (RULES.md#units) */
export const U_PER_EM = 32;

/**
 * 단위의 UI 표시 레이블을 반환한다.
 *
 * @param unit - 글자크기·행간·자간 표시 단위
 * @returns 표시 레이블 문자열
 *
 * @example
 * getUnitLabel('Q');          // 'Q'
 * getUnitLabel('percent');    // '%'
 * getUnitLabel('U');          // 'U'
 */
export const getUnitLabel = (unit: FontSizeUnit | LineGapUnit | LetterSpacingUnit): string => {
  switch (unit) {
    case 'Q':
      return 'Q';
    case 'pt':
      return 'pt';
    case 'mm':
      return 'mm';
    case 'H':
      return 'H';
    case 'percent':
      return '%';
    case 'U':
      return 'U';
  }
};

/**
 * 글자크기 엔진값(mm)을 UI 표시 단위 값으로 변환한다.
 *
 * @param styleValueMm - 엔진 저장 글자크기 (mm)
 * @param unit - UI 표시 단위
 * @returns UI 표시 값
 *
 * @example
 * convertFontSizeToUi(4, 'Q');   // 16
 * convertFontSizeToUi(4, 'pt');  // 11.33858...
 * convertFontSizeToUi(4, 'mm');  // 4
 */
export const convertFontSizeToUi = (styleValueMm: number, unit: FontSizeUnit): number => {
  switch (unit) {
    case 'Q':
      return styleValueMm / MM_PER_Q;
    case 'pt':
      return styleValueMm / MM_PER_PT;
    case 'mm':
      return styleValueMm;
  }
};

/**
 * UI 입력 글자크기 값을 엔진값(mm)으로 변환한다.
 *
 * @param uiValue - UI 입력 값
 * @param unit - UI 표시 단위
 * @returns 엔진 저장 글자크기 (mm)
 *
 * @example
 * convertFontSizeToStyle(16, 'Q');  // 4
 */
export const convertFontSizeToStyle = (uiValue: number, unit: FontSizeUnit): number => {
  switch (unit) {
    case 'Q':
      return uiValue * MM_PER_Q;
    case 'pt':
      return uiValue * MM_PER_PT;
    case 'mm':
      return uiValue;
  }
};

/**
 * 행간 스타일에서 절대 행높이(mm)를 계산한다.
 *
 * - `'ratio'` — `lineGap × fontSizeMm` (배율)
 * - `'fixed'`/`'fixed-min'` — `lineGap` 자체가 mm이므로 그대로 반환
 *
 * @param lineGap - 행간 값
 * @param lineGapMode - 행간 계산 모드
 * @param fontSizeMm - 기준 글자크기 (mm) — ratio 모드에서만 사용
 * @returns 절대 행높이 (mm)
 *
 * @example
 * lineHeightMm(1.5, 'ratio', 4);  // 6
 * lineHeightMm(6, 'fixed', 4);    // 6
 */
const lineHeightMm = (lineGap: number, lineGapMode: LineGapMode, fontSizeMm: number): number => {
  if (lineGapMode === 'ratio') return lineGap * fontSizeMm;
  return lineGap;
};

/**
 * 행간 엔진값(lineGap + lineGapMode)을 UI 표시 단위 값으로 변환한다.
 *
 * 크로스 도메인 변환: 스타일 모드와 업체 단위의 도메인이 달라도
 * 절대 행높이 mm를 경유해 환산한다. 예: 스타일 `{1.5, ratio}` +
 * fontSize 4mm + 업체 H → 24 H 표시.
 *
 * @param lineGap - 엔진 저장 행간 값
 * @param lineGapMode - 엔진 저장 행간 계산 모드
 * @param fontSizeMm - 기준 글자크기 (mm) — ratio 관련 변환에 사용
 * @param unit - UI 표시 단위
 * @returns UI 표시 값
 *
 * @example
 * convertLineGapToUi(1.25, 'ratio', 4, 'percent'); // 125
 * convertLineGapToUi(6, 'fixed', 4, 'H');         // 24
 * convertLineGapToUi(1.5, 'ratio', 4, 'H');       // 24 (크로스 도메인)
 * convertLineGapToUi(6, 'fixed-min', 4, 'mm');     // 6 (fixed-min은 mm 취급)
 */
export const convertLineGapToUi = (
  lineGap: number,
  lineGapMode: LineGapMode,
  fontSizeMm: number,
  unit: LineGapUnit,
): number => {
  if (unit === 'percent') {
    if (lineGapMode === 'ratio') return lineGap * 100;
    return (lineHeightMm(lineGap, lineGapMode, fontSizeMm) / fontSizeMm) * 100;
  }
  const heightMm = lineHeightMm(lineGap, lineGapMode, fontSizeMm);
  switch (unit) {
    case 'H':
      return heightMm / MM_PER_H;
    case 'pt':
      return heightMm / MM_PER_PT;
    case 'mm':
      return heightMm;
  }
};

/**
 * UI 입력 행간 값을 엔진값(lineGap + lineGapMode)으로 변환한다.
 *
 * 모드는 단위가 유일하게 결정한다 — H·pt·mm → `'fixed'`, % → `'ratio'`.
 * 따라서 mode를 파라미터로 받지 않는다 (단위-모드 불일치 버그 원천 차단).
 * `'fixed-min'`은 생성하지 않는다.
 *
 * 크로스 도메인: 스타일이 ratio였어도 업체가 fixed 계열 단위면
 * 설정 시 `'fixed'`로 전환된다. 역산도 대칭 — % 입력은 ratio로 복귀.
 *
 * @param uiValue - UI 입력 값
 * @param unit - UI 표시 단위
 * @returns 엔진 저장 행간 값 + 모드
 *
 * @example
 * convertLineGapToStyle(24, 'H');        // { lineGap: 6, lineGapMode: 'fixed' }
 * convertLineGapToStyle(150, 'percent'); // { lineGap: 1.5, lineGapMode: 'ratio' }
 */
export const convertLineGapToStyle = (uiValue: number, unit: LineGapUnit): LineGapStyleValue => {
  switch (unit) {
    case 'H':
      return { lineGap: uiValue * MM_PER_H, lineGapMode: 'fixed' };
    case 'pt':
      return { lineGap: uiValue * MM_PER_PT, lineGapMode: 'fixed' };
    case 'mm':
      return { lineGap: uiValue, lineGapMode: 'fixed' };
    case 'percent':
      return { lineGap: uiValue / 100, lineGapMode: 'ratio' };
  }
};

/**
 * 자간 엔진값(em)을 UI 표시 단위 값으로 변환한다.
 *
 * @param styleValueEm - 엔진 저장 자간
 * @param unit - UI 표시 단위
 * @returns UI 표시 값
 *
 * @example
 * convertLetterSpacingToUi(1, 'U');        // 32
 * convertLetterSpacingToUi(-0.1, 'percent'); // -10
 */
export const convertLetterSpacingToUi = (styleValueEm: number, unit: LetterSpacingUnit): number => {
  switch (unit) {
    case 'U':
      return styleValueEm * U_PER_EM;
    case 'percent':
      return styleValueEm * 100;
  }
};

/**
 * UI 입력 자간 값을 엔진값(em)으로 변환한다.
 *
 * @param uiValue - UI 입력 값
 * @param unit - UI 표시 단위
 * @returns 엔진 저장 자간
 *
 * @example
 * convertLetterSpacingToStyle(32, 'U');   // 1
 * convertLetterSpacingToStyle(-10, 'percent'); // -0.1
 */
export const convertLetterSpacingToStyle = (uiValue: number, unit: LetterSpacingUnit): number => {
  switch (unit) {
    case 'U':
      return uiValue / U_PER_EM;
    case 'percent':
      return uiValue / 100;
  }
};

/**
 * 업체 표시 단위에 맞는 단축키/±버튼 증감량(엔진 저장 단위)을 반환한다.
 *
 * - Q·U 등 비기본 단위: 단축키 1회가 **표시값 1만큼** 움직이도록 환산한다.
 * - mm·percent(기본 단위, 설정 없는 업체의 폴백): 엔진 기본 상수
 *   `DEFAULT_SHORTCUT_METRIC_STEPS`와 정확히 동일한 값을 반환한다 —
 *   최초 미설정 상태에서의 증감량은 기존 엔진 기본 동작과 같다.
 * - 장평(widthRatio)·공백비율(spaceRatio)은 항상 % 표시이므로 단위 무관 기본값 고정.
 *
 * `EditManager.shortcutSteps`에 주입하면 엔진 단축키가 이 값을 사용한다.
 *
 * @param units - 업체별 단위 설정
 * @returns 필드별 증감량 (엔진 저장 단위: fontSize=mm, letterSpacing=em)
 *
 * @example
 * getShortcutMetricSteps({ fontSize: 'Q', ... });   // fontSize: 0.25 (1Q)
 * getShortcutMetricSteps({ fontSize: 'mm', ... });  // fontSize: 0.1 (엔진 기본값 그대로)
 */
export const getShortcutMetricSteps = (units: CompanyUnitConfig): ShortcutMetricSteps => ({
  fontSize: units.fontSize === 'Q'
    ? MM_PER_Q
    : units.fontSize === 'pt'
      ? MM_PER_PT / 2
      : DEFAULT_SHORTCUT_METRIC_STEPS.fontSize,
  letterSpacing: units.letterSpacing === 'U'
    ? 1 / U_PER_EM
    : DEFAULT_SHORTCUT_METRIC_STEPS.letterSpacing,
  widthRatio: DEFAULT_SHORTCUT_METRIC_STEPS.widthRatio,
  spaceRatio: DEFAULT_SHORTCUT_METRIC_STEPS.spaceRatio,
});