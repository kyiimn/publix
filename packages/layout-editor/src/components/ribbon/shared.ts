import { cmykToHex } from '@publix/ui';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { AlignReference, AlignCapability } from 'layout-element';

/**
 * 정렬·분배 기준 옵션 라벨 (리본 콤보·컨텍스트 메뉴 라디오 공유 단일 소스).
 */
export const ALIGN_REFERENCE_OPTIONS: ReadonlyArray<{ value: AlignReference; label: string }> = [
  { value: 'auto', label: '자동 (선택/여백)' },
  { value: 'selection', label: '선택 영역' },
  { value: 'key-object', label: '주요 오브젝트' },
  { value: 'margin', label: '여백 기준' },
  { value: 'page', label: '페이지 기준' },
  { value: 'spread', label: '스프레드 기준' },
];

/**
 * 기준 옵션의 비활성 여부를 판정한다 (리본 콤보·컨텍스트 메뉴 라디오 공유 단일 소스).
 *
 * @param value - 기준 값
 * @param capability - 정렬 가능 상태
 * @returns 비활성 여부
 * @throws 없음
 */
export const isAlignReferenceDisabled = (value: AlignReference, capability: AlignCapability): boolean =>
  value === 'selection' ? !capability.canAlignToSelection
    : value === 'key-object' ? !capability.canUseKeyObject
      : value === 'spread' ? !capability.canAlignToSpread
        : false;

/**
 * 분배 버튼/메뉴 항목의 비활성 여부를 판정한다 (리본·컨텍스트 메뉴 공유 단일 소스).
 *
 * `margin`/`page` 기준은 서로 다른 페이지 간 분배를 지원하지 않으므로 `isMultiPage`일 때
 * 비활성화한다.
 *
 * @param isSpace - 간격 분배(`space-x`/`space-y`) 여부
 * @param reference - 현재 기준
 * @param spacingEnabled - 고정 간격 사용 여부
 * @param capability - 정렬 가능 상태
 * @returns 비활성 여부
 * @throws 없음
 */
export const isDistributeActionDisabled = (
  isSpace: boolean,
  reference: AlignReference,
  spacingEnabled: boolean,
  capability: AlignCapability,
): boolean => {
  if ((reference === 'margin' || reference === 'page') && capability.isMultiPage === true) {
    return true;
  }
  if (isSpace && spacingEnabled) return !capability.canDistributeSpacing;
  return !capability.canDistribute;
};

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
  basedOn?: string;
  nextStyle?: string;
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