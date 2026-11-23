import { cmykToHex } from '@publix/ui';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';

/**
 * 리본 공유 색상 옵션 (code/color-info).
 * frame/table/text 그룹이 공유하며 상위(EditorRibbon)에서 1회만 fetch한다.
 * 조건부 그룹의 언마운트와 무관하게 유지되어야 하므로 상위가 소유한다.
 */
export type RibbonColorOption = {
  name: string;
  cyan: number;
  magenta: number;
  yellow: number;
  black: number;
};

/** 리본 공유 글꼴 옵션 (code/font-info). text 그룹이 사용하며 상위가 소유한다. */
export type RibbonFontOption = { name: string };

/** 리본 스타일 프리셋 옵션 — code/text-style-preset에서 로드. 선택 시 text/paragraph 스타일 일괄 적용. */
export type RibbonStylePresetOption = {
  uid: string;
  name: string;
  /** 스타일 종류 (`undefined` === `'paragraph'`). */
  styleType?: 'paragraph' | 'character';
  /** 표시 순서. 문서 주입 시 `NamedStyleDefinition.sort`로 복사된다 (해석 무관). */
  sort?: number;
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
};

/**
 * 색상 옵션 목록에서 이름에 해당하는 hex 색상을 조회한다.
 *
 * @param options - 색상 옵션 배열
 * @param name - 색상 이름. 없으면 transparent
 * @returns hex 색상 문자열
 *
 * @example
 * getColorHex(options, 'K100') // '#000000'
 * getColorHex(options, null)   // 'transparent'
 */
export function getColorHex(options: RibbonColorOption[], name: string | null): string {
  if (!name) return 'transparent';
  const found = options.find((o) => o.name === name);
  if (!found) return name;
  return cmykToHex(found.cyan, found.magenta, found.yellow, found.black);
}