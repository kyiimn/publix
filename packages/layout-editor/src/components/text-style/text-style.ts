/**
 * 글자/문단 스타일 관련 타입과 기본값.
 * TextStyleDialog 컴포넌트와 LayoutEditor 모두 사용하는 공유 타입/상수를 제공한다.
 */
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_SPACE_RATIO,
  DEFAULT_LETTER_SPACING,
  DEFAULT_WIDTH_RATIO,
  DEFAULT_INDENT,
  DEFAULT_LINE_GAP,
  DEFAULT_LINE_GAP_MODE,
  DEFAULT_TEXT_ALIGN,
  DEFAULT_VERTICAL_ALIGN,
  DEFAULT_HANGING_PUNCTUATION,
  DEFAULT_WORD_WRAP,
  type TextStyle,
  type ParagraphStyle,
  type HangingPunctuationConfig,
} from 'layout-element/react';

/**
 * 밑줄/취소선/외곽선 엔진 기본값.
 * layout-element `TextStyle`의 기본값(false/false/0, 색상 '' = 글자색 따름)과 일치한다.
 * 엔진 `constants/defaults.ts`가 단일 소스이며, dist(`layout-element/react`)로
 * export되어 있다 — 아래 상수는 엔진 기본값과 동기화를 유지한다.
 */
const DEFAULT_UNDERLINE = false;
const DEFAULT_BREAKLINE = false;
const DEFAULT_OUTLINE = 0;
const DEFAULT_UNDERLINE_COLOR = '';
const DEFAULT_BREAKLINE_COLOR = '';
const DEFAULT_OUTLINE_COLOR = '';

/**
 * 문단 스타일 설정 (기본값 포함 완전체).
 *
 * `underlineColor` 등 색상 필드는 `string | null`이므로 Required로도
 * `undefined`가 배제된다. `underline`/`breakline`/`outline`은
 * Required로도 `undefined`가 배제되지만, 믹스(다중 선택) 상황에서는
 * `Partial<TextStyle>`에서 undefined가 전달될 수 있다 — 그 경우
 * `TextStyleSetting`이 아니라 Partial 경로로 다뤄야 한다.
 */
export type TextStyleSetting = {
  [K in keyof TextStyle]-?: NonNullable<TextStyle[K]>;
};
export type ParagraphStyleSetting =
  Required<Omit<ParagraphStyle, 'spaceBefore' | 'spaceAfter' | 'leftIndent' | 'rightIndent' | 'firstLineIndent'>> &
  Pick<ParagraphStyle, 'spaceBefore' | 'spaceAfter' | 'leftIndent' | 'rightIndent' | 'firstLineIndent'>;

/**
 * 편집기에서 선택 가능한 최소 폰트 굵기.
 * 단일 폰트 파일(Regular)만 사용하므로 400 미만은 합성으로도 표현할 수 없다.
 */
export const MIN_FONT_WEIGHT = 400;

/**
 * 폰트 굵기 선택 옵션 (400~900).
 * 모든 텍스트 스타일 Select(text-style-popover, page-setting-dialog,
 * page-struct-dialog)가 이 옵션 배열을 공유한다.
 */
export const FONT_WEIGHT_OPTIONS = [
  { value: '400', label: '400 (Regular)' },
  { value: '500', label: '500 (Medium)' },
  { value: '600', label: '600 (SemiBold)' },
  { value: '700', label: '700 (Bold)' },
  { value: '800', label: '800 (ExtraBold)' },
  { value: '900', label: '900 (Black)' },
] as const;

/**
 * 폰트 굵기를 편집기 선택 범위(MIN_FONT_WEIGHT 이상)로 클램프한다.
 * 400 미만이 저장된 기존 레이아웃 데이터를 다이얼로그에서 열 때 사용한다.
 *
 * @param weight - 클램프 대상 굵기 (undefined 허용)
 * @returns `MIN_FONT_WEIGHT` 이상의 굵기. 입력이 undefined이면 무시되고 undefined 반환
 */
export const clampFontWeight = (weight: number | undefined): number | undefined => {
  if (weight === undefined) return undefined;
  return Math.max(MIN_FONT_WEIGHT, weight);
};

export const DEFAULT_TEXT_STYLE_SETTING: TextStyleSetting = {
  fontFamily: '',
  color: '',
  fontSize: DEFAULT_FONT_SIZE,
  fontWeight: DEFAULT_FONT_WEIGHT,
  fontStyle: DEFAULT_FONT_STYLE,
  letterSpacing: DEFAULT_LETTER_SPACING,
  widthRatio: DEFAULT_WIDTH_RATIO,
  spaceRatio: DEFAULT_SPACE_RATIO,
  underline: DEFAULT_UNDERLINE,
  breakline: DEFAULT_BREAKLINE,
  outline: DEFAULT_OUTLINE,
  underlineColor: DEFAULT_UNDERLINE_COLOR,
  breaklineColor: DEFAULT_BREAKLINE_COLOR,
  outlineColor: DEFAULT_OUTLINE_COLOR,
};

export const DEFAULT_PARAGRAPH_STYLE_SETTING: ParagraphStyleSetting = {
  lineGap: DEFAULT_LINE_GAP,
  indent: DEFAULT_INDENT,
  lineGapMode: DEFAULT_LINE_GAP_MODE,
  textAlign: DEFAULT_TEXT_ALIGN,
  verticalAlign: DEFAULT_VERTICAL_ALIGN,
  hangingPunctuation: DEFAULT_HANGING_PUNCTUATION,
  wordWrap: DEFAULT_WORD_WRAP,
};

/**
 * `hangingPunctuation` 값을 행말/행두 개별 토글 상태로 분해한다.
 * `undefined`는 다중 선택 시 값이 혼합된 상태를 나타낸다.
 * 행말(lineEnd)은 3상태다: `false`(끔) / `true`(표준 걸침) / `'always'`(강제 걸침).
 */
export const extractHangingState = (
  hp: boolean | HangingPunctuationConfig | undefined,
): { lineEnd: boolean | 'always' | undefined; lineStart: boolean | undefined } => {
  if (hp === undefined) return { lineEnd: undefined, lineStart: undefined };
  if (hp === true) return { lineEnd: true, lineStart: true };
  if (hp === false) return { lineEnd: false, lineStart: false };
  return { lineEnd: hp.lineEnd ?? false, lineStart: hp.lineStart ?? false };
};

/**
 * 행말/행두 토글 상태를 `hangingPunctuation` 값으로 병합한다.
 * 둘 다 같은 값이면 `boolean`, 다르면 `HangingPunctuationConfig`를 반환한다.
 * 행말(lineEnd)의 3상태(`false`/`true`/`'always'`)를 보존한다.
 */
export const mergeHangingState = (
  lineEnd: boolean | 'always' | undefined,
  lineStart: boolean | undefined,
): boolean | HangingPunctuationConfig | undefined => {
  if (lineEnd === undefined && lineStart === undefined) return undefined;
  if (lineEnd === true && lineStart === true) return true;
  if (lineEnd === false && lineStart === false) return false;
  return { ...(lineEnd !== undefined && { lineEnd }), ...(lineStart !== undefined && { lineStart }) };
};