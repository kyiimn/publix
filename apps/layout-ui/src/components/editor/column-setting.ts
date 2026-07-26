/**
 * 단 설정 관련 타입, 상수, 유틸리티.
 * ColumnSettingDialog 컴포넌트와 LayoutEditor 모두 사용하는 공유 타입/상수를 제공한다.
 */

/** 단 설정 상태 (부모 폼에서 관리) */
export type ColumnSetting = {
  /** 단 수 (1–10) */
  columnCount: number;
  /** 각 단의 너비(mm). 길이 = columnCount */
  columnWidths: number[];
  /** 단 사이 간격(mm). 모든 간격에 동일하게 적용 */
  gap: number;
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