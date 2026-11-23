import {
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_WIDTH_RATIO,
  DEFAULT_LETTER_SPACING,
  DEFAULT_SPACE_RATIO,
  DEFAULT_INDENT,
  DEFAULT_LINE_GAP,
  DEFAULT_LINE_GAP_MODE,
  DEFAULT_TEXT_ALIGN,
  DEFAULT_VERTICAL_ALIGN,
  DEFAULT_HANGING_PUNCTUATION,
  type TextStyle,
  type ParagraphStyle,
  type LineGapMode,
} from 'layout-element/react';
import { useUnits } from '@publix/layout-editor';
import { FONT_WEIGHT_OPTIONS, clampFontWeight, type FontOption, type ColorOption } from '@publix/layout-editor';

/**
 * 스타일 프리셋 "항목" 도메인.
 *
 * 프리셋의 스타일 데이터는 구분(텍스트/문단)별 개별 항목의 추가 형태로 관리한다.
 * 각 항목은 다이얼로그에서 `구분 → 항목 → 값` 순으로 선택되며, 저장 시
 * {@link assembleStyleFromEntries}로 `Partial<TextStyle>`/`Partial<ParagraphStyle>`
 * 로 조립되고, 표시 시 {@link disassembleStyleToEntries}로 분해된다.
 *
 * 행간은 `lineGap`과 `lineGapMode`가 한 세트이므로 단일 항목으로 관리하며,
 * 항목 값은 {@link LineGapEntryValue} 쌍이다. 업체 단위 설정(`useUnits`)에 따라
 * 표시/입력 단위가 결정되고, 고정 계열 단위(H·pt·mm) 입력 시 모드가 `'fixed'`로
 * 전환되는 규칙은 TextStylePanel과 동일하다.
 */

export type StyleEntryGroup = 'text' | 'text-frame';

/** 행간 항목의 저장값 — `lineGap`과 `lineGapMode`는 항상 한 세트로 다룬다. */
export type LineGapEntryValue = {
  lineGap: number;
  lineGapMode: LineGapMode;
};

/** 저장된 단일 스타일 항목 — 구분 + 항목 키 + 값 */
export type StyleEntry = {
  group: StyleEntryGroup;
  key: string;
  /**
   * 엔진 저장값 스케일의 값.
   * `lineGap` 항목은 {@link LineGapEntryValue} 쌍,
   * `hangingPunctuation` 항목은 4상태 키(`off`/`standard`/`force`/`standard-start`)를 담는다.
   */
  value: unknown;
};

/** 스타일 항목 정의 — 다이얼로그 입력 컨트롤과 표시 포맷을 결정한다. */
export type StyleEntryDefinition = {
  group: StyleEntryGroup;
  key: string;
  label: string;
  /** 값 컨트롤 종류 */
  control: 'select' | 'number';
  /** select일 때 옵션 소스 */
  options?:
    | { kind: 'font' }
    | { kind: 'color' }
    | { kind: 'static'; items: { value: string; label: string }[] };
  /** number일 때 UnitInput 제약 */
  numberInput?: {
    /** UI 단위 라벨. 지정하지 않으면 % (비율 계열) 또는 mm */
    unitKind?: 'fontSize' | 'lineGap' | 'letterSpacing' | 'mm';
    min?: number;
    max?: number;
    step?: number;
  };
  /**
   * 다이얼로그에서 항목을 처음 선택했을 때 미리 채워질 기본값 (엔진 저장값 스케일).
   * 폰트/색상처럼 옵션 목록이 런타임에 결정되는 항목은 생략한다.
   */
  defaultValue?: unknown;
};

/**
 * 걸침표 엔진 저장값(`boolean | HangingPunctuationConfig`)을 프리셋 표시용 4상태 키로 환산한다.
 * `true`(행말+행두 모두 ON)는 `standard-start`에 대응한다.
 *
 * @param value - 엔진 저장값
 * @returns 표시용 키 (`off` | `standard` | `force` | `standard-start`)
 */
export const hangingKeyOf = (value: boolean | { lineEnd?: boolean | 'always'; lineStart?: boolean } | undefined): string => {
  if (value === true) return 'standard-start';
  if (typeof value === 'object' && value !== null) {
    if (value.lineEnd === 'always') return 'force';
    if (value.lineEnd === true) return value.lineStart === true ? 'standard-start' : 'standard';
  }
  return 'off';
};

/**
 * 프리셋 표시용 4상태 키를 걸침표 엔진 저장값으로 환산한다.
 * {@link hangingKeyOf}의 역변환이다.
 *
 * @param key - 표시용 키
 * @returns 엔진 저장값
 */
export const hangingValueOf = (key: string): boolean | { lineEnd?: boolean | 'always'; lineStart?: boolean } => {
  switch (key) {
    case 'standard':
      return { lineEnd: true, lineStart: false };
    case 'force':
      return { lineEnd: 'always', lineStart: false };
    case 'standard-start':
      return true;
    default:
      return false;
  }
};

/**
 * 워드랩 엔진 저장값(`boolean | undefined`)을 프리셋 표시용 2상태 키로 환산한다.
 *
 * @param value - 엔진 저장값 (`true` | `false` | `undefined`)
 * @returns 표시용 키 (`off` | `on`)
 */
export const wordWrapKeyOf = (value: boolean | undefined): string =>
  value === true ? 'on' : 'off';

/**
 * 프리셋 표시용 2상태 키를 워드랩 엔진 저장값으로 환산한다.
 * {@link wordWrapKeyOf}의 역변환이다. `off`는 엔진 기본값(false)과 동일하므로
 * `false`로 저장한다.
 *
 * @param key - 표시용 키 (`off` | `on`)
 * @returns 엔진 저장값 (`true` | `false`)
 */
export const wordWrapValueOf = (key: string): boolean => key === 'on';

/** 항목 정의 테이블 — 추가 가능한 모든 스타일 항목. `defaultValue`는 레이아웃 엔진 기본값과 일치한다. */
export const STYLE_ENTRY_DEFINITIONS: readonly StyleEntryDefinition[] = [
  // ── 텍스트 스타일 ──────────────────────────────────────────────
  { group: 'text', key: 'fontFamily', label: '글꼴', control: 'select', options: { kind: 'font' } },
  { group: 'text', key: 'fontWeight', label: '굵기', control: 'select', options: { kind: 'static', items: [...FONT_WEIGHT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))] }, defaultValue: String(DEFAULT_FONT_WEIGHT) },
  { group: 'text', key: 'fontStyle', label: '글자체', control: 'select', options: { kind: 'static', items: [{ value: 'normal', label: '보통' }, { value: 'italic', label: '이탤릭' }] }, defaultValue: DEFAULT_FONT_STYLE },
  { group: 'text', key: 'fontSize', label: '글자크기', control: 'number', numberInput: { unitKind: 'fontSize', min: 1, max: 72, step: 1 }, defaultValue: DEFAULT_FONT_SIZE },
  { group: 'text', key: 'letterSpacing', label: '자간', control: 'number', numberInput: { unitKind: 'letterSpacing', step: 1 }, defaultValue: DEFAULT_LETTER_SPACING },
  { group: 'text', key: 'widthRatio', label: '장평', control: 'number', numberInput: { min: 10, max: 200, step: 1 }, defaultValue: DEFAULT_WIDTH_RATIO },
  { group: 'text', key: 'spaceRatio', label: '공백비율', control: 'number', numberInput: { min: 5, max: 100, step: 1 }, defaultValue: DEFAULT_SPACE_RATIO },
  { group: 'text', key: 'color', label: '색상', control: 'select', options: { kind: 'color' } },
  // ── 문단 스타일 ────────────────────────────────────────────────
  { group: 'text-frame', key: 'lineGap', label: '행간', control: 'number', numberInput: { unitKind: 'lineGap', step: 1 }, defaultValue: { lineGap: DEFAULT_LINE_GAP, lineGapMode: DEFAULT_LINE_GAP_MODE } },
  { group: 'text-frame', key: 'indent', label: '들여쓰기', control: 'number', numberInput: { min: 0, max: 100, step: 1 }, defaultValue: DEFAULT_INDENT },
  { group: 'text-frame', key: 'textAlign', label: '수평정렬', control: 'select', options: { kind: 'static', items: [{ value: 'left', label: '왼쪽' }, { value: 'right', label: '오른쪽' }, { value: 'center', label: '가운데' }, { value: 'justify', label: '양쪽' }] }, defaultValue: DEFAULT_TEXT_ALIGN },
  { group: 'text-frame', key: 'verticalAlign', label: '수직정렬', control: 'select', options: { kind: 'static', items: [{ value: 'top', label: '위' }, { value: 'center', label: '가운데' }, { value: 'bottom', label: '아래' }] }, defaultValue: DEFAULT_VERTICAL_ALIGN },
  { group: 'text-frame', key: 'hangingPunctuation', label: '걸침표', control: 'select', options: { kind: 'static', items: [{ value: 'off', label: '끔' }, { value: 'standard', label: '표준 걸침' }, { value: 'force', label: '강제 걸침' }, { value: 'standard-start', label: '표준(행두)' }] }, defaultValue: hangingKeyOf(DEFAULT_HANGING_PUNCTUATION) },
  { group: 'text-frame', key: 'wordWrap', label: '워드랩', control: 'select', options: { kind: 'static', items: [{ value: 'off', label: '끔' }, { value: 'on', label: '켬' }] }, defaultValue: 'off' },
  { group: 'text-frame', key: 'spaceBefore', label: '문단 앞 간격', control: 'number', numberInput: { unitKind: 'mm', min: 0, step: 0.5 }, defaultValue: 0 },
  { group: 'text-frame', key: 'spaceAfter', label: '문단 뒤 간격', control: 'number', numberInput: { unitKind: 'mm', min: 0, step: 0.5 }, defaultValue: 0 },
  { group: 'text-frame', key: 'leftIndent', label: '좌측 들여쓰기', control: 'number', numberInput: { unitKind: 'mm', min: 0, step: 0.5 }, defaultValue: 0 },
  { group: 'text-frame', key: 'rightIndent', label: '우측 들여쓰기', control: 'number', numberInput: { unitKind: 'mm', min: 0, step: 0.5 }, defaultValue: 0 },
  { group: 'text-frame', key: 'firstLineIndent', label: '첫 줄 들여쓰기/내어쓰기', control: 'number', numberInput: { unitKind: 'mm', min: -100, step: 0.5 }, defaultValue: 0 },
] as const;

/**
 * 스타일 항목 표시용 라벨/단위 컨텍스트.
 * 단위 변환은 업체 설정(`useUnits`)에 의존하므로 훅 형태로 제공한다.
 */
export type UseStyleEntryOptions = {
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
};

/**
 * 항목 select 옵션 목록을 계산한다.
 *
 * @param def - 항목 정의
 * @param options - 폰트/색상 옵션 소스
 * @returns select 옵션 목록. select 항목이 아니면 빈 배열
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
export const getEntrySelectOptions = (def: StyleEntryDefinition, options: UseStyleEntryOptions): { value: string; label: string }[] => {
  if (def.control !== 'select' || def.options === undefined) return [];
  if (def.options.kind === 'font') return options.fontOptions.map((f) => ({ value: f.name, label: f.name }));
  if (def.options.kind === 'color') return options.colorOptions.map((c) => ({ value: c.name, label: c.name }));
  return def.options.items;
};

/**
 * 항목 정의 테이블에서 구분별 항목을 필터링한다.
 *
 * @param group - 구분
 * @returns 해당 구분의 항목 정의 목록
 */
export const getDefinitionsByGroup = (group: StyleEntryGroup): readonly StyleEntryDefinition[] =>
  STYLE_ENTRY_DEFINITIONS.filter((d) => d.group === group);

/**
 * 저장된 스타일 데이터를 항목 리스트로 분해한다.
 * 값이 존재하는 필드만 항목으로 변환하며, 행간은 `lineGap`/`lineGapMode`를
 * 하나의 {@link LineGapEntryValue} 항목으로, 걸침표는 4상태 키로 변환한다.
 *
 * @param textStyle - 엔진 저장 텍스트 스타일 (Partial)
 * @param paragraphStyle - 엔진 저장 문단 스타일 (Partial)
 * @returns 항목 리스트
 *
 * @example
 * disassembleStyleToEntries({ fontFamily: '명조', fontSize: 4 }, { lineGap: 1.5, lineGapMode: 'fixed' })
 * // => [
 * //   { group: 'text', key: 'fontFamily', value: '명조' },
 * //   { group: 'text', key: 'fontSize', value: 4 },
 * //   { group: 'text-frame', key: 'lineGap', value: { lineGap: 1.5, lineGapMode: 'fixed' } },
 * // ]
 */
export const disassembleStyleToEntries = (
  textStyle: Partial<TextStyle>,
  paragraphStyle: Partial<ParagraphStyle>,
): StyleEntry[] => {
  const entries: StyleEntry[] = [];
  for (const def of STYLE_ENTRY_DEFINITIONS) {
    if (def.key === 'lineGap') {
      const { lineGap, lineGapMode } = paragraphStyle;
      if (lineGap !== undefined || lineGapMode !== undefined) {
        entries.push({
          group: 'text-frame',
          key: 'lineGap',
          value: { lineGap: lineGap ?? DEFAULT_LINE_GAP, lineGapMode: lineGapMode ?? DEFAULT_LINE_GAP_MODE },
        });
      }
      continue;
    }
    const source = def.group === 'text' ? textStyle : paragraphStyle;
    const value = (source as Record<string, unknown>)[def.key];
    if (value === undefined) continue;
    if (def.key === 'hangingPunctuation') {
      entries.push({ group: def.group, key: def.key, value: hangingKeyOf(value as never) });
      continue;
    }
    if (def.key === 'wordWrap') {
      entries.push({ group: def.group, key: def.key, value: wordWrapKeyOf(value as boolean | undefined) });
      continue;
    }
    entries.push({ group: def.group, key: def.key, value });
  }
  return entries;
};

/**
 * 항목 리스트를 저장용 스타일 데이터로 조립한다.
 * 행간 항목은 `lineGap`/`lineGapMode`로 확장되고, 걸침표 4상태 키는
 * `ParagraphStyle.hangingPunctuation` 엔진 저장값으로 환산되며,
 * 굵기는 수치로 정규화된다.
 *
 * @param entries - 항목 리스트
 * @returns 텍스트/문단 스타일 객체
 *
 * @example
 * assembleStyleFromEntries([
 *   { group: 'text', key: 'fontFamily', value: '명조' },
 *   { group: 'text-frame', key: 'lineGap', value: { lineGap: 1.5, lineGapMode: 'ratio' } },
 *   { group: 'text-frame', key: 'hangingPunctuation', value: 'standard' },
 * ])
 * // => {
 * //   textStyle: { fontFamily: '명조' },
 * //   paragraphStyle: { lineGap: 1.5, lineGapMode: 'ratio', hangingPunctuation: { lineEnd: true, lineStart: false } },
 * // }
 */
export const assembleStyleFromEntries = (entries: StyleEntry[]): {
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
} => {
  const textStyle: Record<string, unknown> = {};
  const paragraphStyle: Record<string, unknown> = {};
  for (const entry of entries) {
    const def = STYLE_ENTRY_DEFINITIONS.find((d) => d.group === entry.group && d.key === entry.key);
    if (def === undefined) continue;
    const target = def.group === 'text' ? textStyle : paragraphStyle;
    if (def.key === 'lineGap') {
      const pair = entry.value as LineGapEntryValue | number | undefined;
      if (typeof pair === 'number') {
        paragraphStyle.lineGap = pair;
      } else if (typeof pair === 'object' && pair !== null) {
        if (typeof pair.lineGap === 'number') paragraphStyle.lineGap = pair.lineGap;
        if (pair.lineGapMode !== undefined) paragraphStyle.lineGapMode = pair.lineGapMode;
      }
      continue;
    }
    if (def.key === 'hangingPunctuation') {
      paragraphStyle.hangingPunctuation = hangingValueOf(String(entry.value));
      continue;
    }
    if (def.key === 'wordWrap') {
      paragraphStyle.wordWrap = wordWrapValueOf(String(entry.value));
      continue;
    }
    if (def.key === 'fontWeight') {
      const n = Number(entry.value);
      target[def.key] = Number.isNaN(n) ? entry.value : (clampFontWeight(n) ?? n);
      continue;
    }
    target[def.key] = entry.value;
  }
  return { textStyle: textStyle as Partial<TextStyle>, paragraphStyle: paragraphStyle as Partial<ParagraphStyle> };
};

/**
 * 항목의 UI 표시값을 계산하는 포매터를 반환한다.
 * 단위 변환 계열(글자크기/행간/자간)은 업체 단위 설정(`useUnits`)을 적용하고,
 * 비율 계열(장평/공백비율/들여쓰기)은 % 스케일로 변환한다.
 * 행간 표시의 기준 글자크기는 `entries`의 글자크기 항목(없으면 엔진 기본값)이다.
 *
 * @param entries - 현재 편집 중인 항목 리스트 (행간 기준 글자크기 산출용)
 * @returns 포매터 — (항목 정의, 엔진 저장값) → 표시 문자열
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
export const useEntryDisplayValue = (
  entries: StyleEntry[],
): ((def: StyleEntryDefinition, value: unknown) => string) => {
  const { fontSizeToUi, lineGapToUi, letterSpacingToUi, labels } = useUnits();

  const fontSizeEntry = entries.find((e) => e.key === 'fontSize');
  const fontSizeValue = fontSizeEntry?.value;
  const baseFontSizeMm = typeof fontSizeValue === 'number' && fontSizeValue > 0 ? fontSizeValue : DEFAULT_FONT_SIZE;

  return (def, value) => {
    if (value === undefined) return '-';
    if (def.control === 'select') {
      const opt = def.options?.kind === 'static' ? def.options.items.find((o) => o.value === value) : undefined;
      if (opt !== undefined) return opt.label;
      return String(value);
    }
    if (def.key === 'lineGap') {
      const pair = typeof value === 'object' && value !== null
        ? (value as LineGapEntryValue)
        : { lineGap: Number(value), lineGapMode: 'ratio' as LineGapMode };
      if (typeof pair.lineGap !== 'number' || Number.isNaN(pair.lineGap)) return String(value);
      return `${lineGapToUi(pair.lineGap, pair.lineGapMode, baseFontSizeMm)}${labels.lineGap}`;
    }
    const num = Number(value);
    if (Number.isNaN(num)) return String(value);
    if (def.key === 'fontSize') return `${fontSizeToUi(num)}${labels.fontSize}`;
    if (def.key === 'letterSpacing') return `${letterSpacingToUi(num)}${labels.letterSpacing}`;
    if (def.numberInput?.unitKind === 'mm') return `${num}mm`;
    if (def.numberInput?.unitKind === undefined) return `${num}%`;
    return String(num);
  };
};