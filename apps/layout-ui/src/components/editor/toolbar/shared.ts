import { cmykToHex } from '@publix/ui';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';

/**
 * 툴바 공유 색상 옵션 (code/color-info).
 * frame/table/text 그룹이 공유하며 상위(EditorRibbon)에서 1회만 fetch한다.
 * 조건부 그룹의 언마운트와 무관하게 유지되어야 하므로 상위가 소유한다.
 */
export type ToolbarColorOption = {
  name: string;
  cyan: number;
  magenta: number;
  yellow: number;
  black: number;
};

/** 툴바 공유 글꼴 옵션 (code/font-info). text 그룹이 사용하며 상위가 소유한다. */
export type ToolbarFontOption = { name: string };

/** 툴바 스타일 프리셋 옵션 — code/text-style-preset에서 로드. 선택 시 text/paragraph 스타일 일괄 적용. */
export type ToolbarStylePresetOption = {
  uid: string;
  name: string;
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
};

/**
 * z-index 순서 변경 방향.
 * - `'bring-to-front'`: 맨 앞으로 (최대 z-index + 1)
 * - `'bring-forward'`: 앞으로 (바로 앞 형제 z-index + 1)
 * - `'send-backward'`: 뒤로 (바로 뒤 형제 z-index - 1)
 * - `'send-to-back'`: 맨 뒤로 (최소 z-index - 1)
 * @readonly
 */
export type ZIndexOrder = 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back';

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
export function getColorHex(options: ToolbarColorOption[], name: string | null): string {
  if (!name) return 'transparent';
  const found = options.find((o) => o.name === name);
  if (!found) return name;
  return cmykToHex(found.cyan, found.magenta, found.yellow, found.black);
}