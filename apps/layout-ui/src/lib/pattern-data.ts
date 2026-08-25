/**
 * 요소 패턴 저장 시 BoxData(및 하위 요소)의 직렬화 데이터를 정제하는 유틸리티.
 *
 * 패턴 저장 시:
 * 1. 최상위 박스의 `left`/`top`을 0으로 정규화한다 (패턴 삽입 위치에서 재배치 가능).
 * 2. 박스 트리 전체에서 `id` 필드를 재귀적으로 제거한다 (패턴 사용 시 새 id 부여).
 *
 * @module pattern-data
 */

import type { BoxData, ParagraphData, TextData, ImageData, TableData, TableRowData, TableCellData } from 'layout-element/react';

/** `id`를 가질 수 있는 레이아웃 자식 데이터의 유니언 타입. */
type LayoutChildData = BoxData | ParagraphData | TextData | ImageData | TableData;

/**
 * `BoxData.children`이 배열이면 각 요소에 대해 재귀 호출을 수행하고,
 * 단일 객체(ParagraphData/TextData/ImageData)이면 그 객체의 `id`만 제거한다.
 *
 * @param children - BoxData.children 원본 (배열 또는 단일 자식 데이터)
 * @returns `id`가 재귀적으로 제거된 새 children (원본은 변경하지 않음)
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const stripIdsInChildren = (
  children: BoxData['children'],
): BoxData['children'] => {
  if (children === undefined) return undefined;
  if (Array.isArray(children)) {
    return children.map((c) => stripChildIdsDeep(c)) as BoxData[];
  }
  return stripChildIdsDeep(children) as ParagraphData | TextData | ImageData | TableData;
};

/**
 * 레이아웃 자식 데이터에서 `id` 필드를 재귀적으로 제거한 새 객체를 반환한다.
 *
 * `BoxData`는 `children`에 대해 재귀 호출을 수행하고,
 * `ParagraphData`/`TextData`/`ImageData`는 `id`만 제거한다.
 * `ParagraphData.content` 내부의 `TextBlockData`는 `id`를 가지지 않으므로 그대로 둔다.
 *
 * @param child - 정제할 자식 데이터 (BoxData | ParagraphData | TextData | ImageData)
 * @returns `id`가 제거된 새 객체 (원본은 변경하지 않음)
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const stripChildIdsDeep = (child: LayoutChildData): LayoutChildData => {
  const { id: _id, ...rest } = child;
  void _id;
  if (rest.type === 'box') {
    return { ...rest, children: stripIdsInChildren(rest.children) };
  }
  if (rest.type === 'table') {
    return { ...rest, children: stripIdsInTableRows(rest.children) };
  }
  return rest;
};

/**
 * `TableRowData[]`에서 `id`를 재귀적으로 제거한다.
 *
 * 각 행의 `id`를 제거하고, 행의 셀(`TableCellData`)의 `id`도 제거하며,
 * 셀 내부 `BoxData[]`에 대해서도 `stripIdsInChildren`을 재귀 호출한다.
 *
 * @param rows - 원본 행 배열
 * @returns `id`가 재귀적으로 제거된 새 행 배열 (원본은 변경하지 않음)
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
const stripIdsInTableRows = (rows: TableRowData[] | undefined): TableRowData[] | undefined => {
  if (rows === undefined) return undefined;
  return rows.map((row): TableRowData => {
    const { id: _rowId, ...rowRest } = row;
    void _rowId;
    return {
      ...rowRest,
      children: rowRest.children.map((cell): TableCellData => {
        const { id: _cellId, ...cellRest } = cell;
        void _cellId;
        return { ...cellRest, children: cellRest.children.map((box) => stripIdsDeep(box)) };
      }),
    };
  });
};

/**
 * BoxData에서 `id` 필드를 재귀적으로 제거한 새 객체를 반환한다.
 *
 * `BoxData`의 `children`(배열 또는 단일 ParagraphData/TextData/ImageData)에
 * 대해서도 재귀적으로 `id`를 제거한다. `ParagraphData.content` 내부의
 * `TextBlockData`는 `id`를 가지지 않으므로 그대로 둔다.
 *
 * @param boxData - 정제할 최상위 BoxData
 * @returns `id`가 제거된 새 BoxData (원본은 변경하지 않음)
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 *
 * @example
 * ```ts
 * const box: BoxData = {
 *   type: 'box',
 *   id: 'root-1',
 *   left: 0, top: 0, width: 100, height: 50,
 *   children: [
 *     { type: 'paragraph', id: 'p-1', content: 'hello' }
 *   ],
 * };
 * const stripped = stripIdsDeep(box);
 * // → { type: 'box', left: 0, top: 0, ..., children: [{ type: 'paragraph', content: 'hello' }] }
 * ```
 */
export const stripIdsDeep = (boxData: BoxData): BoxData => {
  const { id: _id, ...rest } = boxData;
  void _id;
  return { ...rest, children: stripIdsInChildren(rest.children) };
};

/**
 * 패턴 저장용 BoxData를 정규화한다.
 *
 * 1. 최상위 박스의 `left`/`top`을 0으로 설정한다.
 * 2. 트리 전체의 `id` 필드를 재귀적으로 제거한다.
 *
 * @param boxData - 정규화할 최상위 BoxData
 * @returns 정규화된 새 BoxData (원본은 변경하지 않음)
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 *
 * @example
 * ```ts
 * const pattern = normalizePatternBoxData({
 *   type: 'box', id: 'a1', left: 120, top: 80, width: 50, height: 30,
 *   children: [{ type: 'paragraph', id: 'p1', content: 'text' }]
 * });
 * // → { type: 'box', left: 0, top: 0, width: 50, height: 30, children: [{ type: 'paragraph', content: 'text' }] }
 * ```
 */
export const normalizePatternBoxData = (boxData: BoxData): BoxData => {
  const stripped = stripIdsDeep(boxData);
  return { ...stripped, left: 0, top: 0 };
};