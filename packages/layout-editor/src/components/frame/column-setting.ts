/**
 * 단 설정 관련 타입, 상수, 유틸리티.
 * ColumnSettingDialog 컴포넌트와 LayoutEditor 모두 사용하는 공유 타입/상수를 제공한다.
 */

import type { LayoutElement, TextFrameColumnRule } from 'layout-element/react';
import { LayoutTextFrameElement, LayoutFrameElement } from 'layout-element';

/** 단 설정 상태 (부모 폼에서 관리) */
export type ColumnSetting = {
  /** 단 수 (1–10) */
  columnCount: number;
  /** 각 단의 너비(mm). 길이 = columnCount */
  columnWidths: number[];
  /** 단 사이 간격(mm). 모든 간격에 동일하게 적용 */
  gap: number;
  /** 단 사이 세로 구분선(Column Rule) 설정 */
  columnRule?: TextFrameColumnRule;
};

/** 기본 단 설정: 1단, 간격 5mm */
export const DEFAULT_COLUMN_SETTING: ColumnSetting = {
  columnCount: 1,
  columnWidths: [],
  gap: 5,
};

/**
 * 편집 영역을 정확히 채우는 동일 너비 단 배열을 계산한다.
 * @param editableWidth - 패딩을 제외한 사용 가능 너비(mm)
 * @param columnCount - 단 수
 * @param gap - 단 사이 간격(mm)
 * @returns 동일 너비 단 배열(mm)
 * @example
 * computeEqualColumnWidths(300, 3, 5) // [96.667, 96.667, 96.667]
 */
export function computeEqualColumnWidths(
  editableWidth: number,
  columnCount: number,
  gap: number,
): number[] {
  const totalGapWidth = columnCount > 1 ? gap * (columnCount - 1) : 0;
  const remaining = Math.max(0, editableWidth - totalGapWidth);
  const width = remaining / columnCount;
  return Array.from({ length: columnCount }, () => width);
}

/**
 * 지면구조 치수와 패딩으로부터 편집 가능 너비를 계산한다.
 * @param pageWidth - 전체 지면 너비(mm)
 * @param paddingLeft - 좌측 패딩(mm)
 * @param paddingRight - 우측 패딩(mm)
 * @returns 단과 간격에 사용 가능한 너비(mm)
 * @example
 * computeEditableWidth(391, 10, 10) // 371
 */
export function computeEditableWidth(
  pageWidth: number,
  paddingLeft: number,
  paddingRight: number,
): number {
  return pageWidth - paddingLeft - paddingRight;
}

/**
 * 단 설정 패널/다이얼로그가 렌더링하는 최대 단 행 수.
 * 단별 너비 입력 목록은 이 길이만큼 고정 렌더링되고, 비활성 단은 비활성화된다.
 */
export const MAX_COLUMNS = 10;
/** 단 수 최소값. */
export const MIN_COLUMNS = 1;

/**
 * 단별 너비 배열을 MAX_COLUMNS 길이로 채운다.
 * columnCount 이하 인덱스는 실제 너비를 유지하고, 비어 있으면 균등 폭 기본값으로 채운다.
 * columnCount 초과 인덱스는 0으로 채워 비활성 상태를 나타낸다.
 *
 * @param widths - 실제 단별 너비 배열 (길이 무관)
 * @param columnCount - 활성 단 수
 * @param editableWidth - 사용 가능 너비(mm)
 * @param gap - 단 간격(mm)
 * @returns 길이 MAX_COLUMNS인 너비 배열
 * @example
 * padColumnWidths([100], 1, 371, 0) // [100, 0, 0, ..., 0] (길이 10)
 */
export function padColumnWidths(
  widths: number[],
  columnCount: number,
  editableWidth: number,
  gap: number,
): number[] {
  const defaults = computeEqualColumnWidths(editableWidth, columnCount, gap);
  const result: number[] = [];
  for (let i = 0; i < MAX_COLUMNS; i++) {
    if (i < columnCount) {
      result.push(i < widths.length && widths[i] !== undefined ? widths[i]! : (defaults[i] ?? defaults[0]!));
    } else {
      result.push(0);
    }
  }
  return result;
}

/**
 * 레이아웃 프레임의 직접 자식이 단락인 경우에만 단락 요소를 반환한다.
 *
 * `LayoutFrameElement.contentType`은 재귀적 판별을 수행하므로
 * 중첩 프레임(예: `group-article` 프레임 안의 `body` 프레임 안의 textFrame)를
 * 선택해도 `'text-frame'`를 반환한다. 하지만 기사 그룹 프레임는 제목, 부제,
 * 본문 등 여러 단락을 포함할 수 있어, 외부 프레임 선택 시 어느 단락에
 * 단 설정을 적용할지 모호하다.
 *
 * 따라서 프레임의 직접 자식이 정확히 하나이고 그 자식이 `LayoutTextFrameElement`인
 * 경우(즉, 단락 전용 프레임)에만 단락을 반환한다. 중첩 프레임의 외부 프레임를
 * 선택한 경우에는 `null`을 반환하여 단 설정/스타일 팝오버가 열리지 않게 한다.
 *
 * 이 함수는 기존 `frame.items[0] as LayoutTextFrameElement` 캐스트를
 * `instanceof` 검증으로 대체하여, 중첩 프레임에서 `items[0]`이
 * `LayoutFrameElement`(`GridCalculator` 모델)임에도 단락으로 간주되어
 * `model.columnWidths` 접근 시 "columnWidths is not iterable" 에러가
 * 발생하던 문제를 해결한다.
 *
 * @param frame - 단락을 포함할 수 있는 레이아웃 프레임
 * @returns 직접 자식 단락 요소. 자식이 1개가 아니거나 단락이 아닌 경우 `null`
 * @example
 * // 단락 전용 프레임 → 단락 반환
 * resolveTextFrameFromLayout(bodyFrame) // LayoutTextFrameElement | null
 * // 기사 그룹 프레임(자식 여러 개) → null
 * resolveTextFrameFromLayout(groupArticleFrame) // null
 * @throws 절대 throw하지 않는다. 모든 경로에서 `null` 또는 `LayoutTextFrameElement`를 반환한다.
 */
export const resolveTextFrameFromLayout = (frame: LayoutFrameElement): LayoutTextFrameElement | null => {
  const items = frame.items;
  if (items.length !== 1) return null;
  const first = items[0];
  return first instanceof LayoutTextFrameElement ? first : null;
};

/**
 * 선택된 레이아웃 프레임 배열에서 단락 전용 프레임의 단락 요소만 추출한다.
 *
 * `LayoutFrameElement.contentType === 'text-frame'` 필터와
 * `as LayoutTextFrameElement[]` 캐스트 조합을 안전하게 대체한다.
 * `resolveTextFrameFromLayout`으로 실제 타입을 검증하므로 중첩 프레임에서
 * `GridCalculator`가 단락으로 잘못 캐스팅되는 일이 없다.
 *
 * @param layouts - 선택된 레이아웃 프레임 배열
 * @returns 단락 요소만 추출된 배열. 단락 전용 프레임가 아닌 경우 건너뛴다
 * @example
 * const textFrames = resolveTextFramesFromLayouts(selectedLayouts);
 * if (textFrames.length < 1) return;
 * for (const p of textFrames) { p.textStyle = ... }
 */
export const resolveTextFramesFromLayouts = (
  layouts: readonly LayoutElement[],
): LayoutTextFrameElement[] => {
  const result: LayoutTextFrameElement[] = [];
  for (const layout of layouts) {
    if (!(layout instanceof LayoutFrameElement)) continue;
    if (layout.contentType !== 'text-frame') continue;
    const textFrame = resolveTextFrameFromLayout(layout);
    if (textFrame !== null) result.push(textFrame);
  }
  return result;
};