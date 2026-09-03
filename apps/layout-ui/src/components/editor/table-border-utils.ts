import type { LayoutTableElement } from 'layout-element';
import type { BoxBorderStyle } from 'layout-element/react';
import type { TableCellSelection } from 'layout-element/react';
import type { LayoutTableCellElement } from 'layout-element';

/**
 * 표 테두리 주입 방향.
 *
 * - `'all'` — 전체: 선택 영역의 모든 면 (외곽 + 내부)
 * - `'inner'` — 안쪽: 선택 영역 내부 분할선만 (외곽 제외)
 * - `'horizontal'` — 가로: 선택 영역 내부 수평선만
 * - `'vertical'` — 세로: 선택 영역 내부 수직선만
 * - `'outer'` — 바깥쪽: 선택 영역 외곽 테두리만
 * - `'left'` / `'top'` / `'right'` / `'bottom'` — 해당 방향 외곽면만
 * - `'none'` — 없음: 선택 영역의 모든 면 제거
 * @readonly
 */
export type TableBorderSide =
  | 'all'
  | 'inner'
  | 'horizontal'
  | 'vertical'
  | 'outer'
  | 'left'
  | 'top'
  | 'right'
  | 'bottom'
  | 'none';

/**
 * 테두리 주입에 사용하는 면(face) 값.
 * `color`가 `undefined`면 색상 없음(테두리를 그리지 않음)을 의미한다.
 */
export type TableBorderFaceValue = {
  width: number;
  /** 색상 이름. `undefined`면 혼합 상태(기존 색상 유지). */
  color: string | undefined;
  style: BoxBorderStyle;
};

/**
 * 셀 선택(논리 그리드 좌표)에서 직사각형 영역 경계를 계산한다.
 *
 * `anchor`/`focus`는 대각 방향일 수 있으므로 min/max로 정규화한다.
 * 병합 셀의 span은 선택 좌표가 이미 논리 그리드를 기준하므로 별도 확장이 필요 없다.
 *
 * @param selection - 셀 블록 선택 상태
 * @returns 정규화된 영역 경계. selection이 null이면 null.
 *
 * @example
 * resolveSelectionBounds({ mode: 'range', anchor: { row: 2, col: 3 }, focus: { row: 0, col: 1 } })
 * // → { minRow: 0, maxRow: 2, minCol: 1, maxCol: 3 }
 */
export function resolveSelectionBounds(
  selection: TableCellSelection,
): { minRow: number; maxRow: number; minCol: number; maxCol: number } {
  return {
    minRow: Math.min(selection.anchor.row, selection.focus.row),
    maxRow: Math.max(selection.anchor.row, selection.focus.row),
    minCol: Math.min(selection.anchor.col, selection.focus.col),
    maxCol: Math.max(selection.anchor.col, selection.focus.col),
  };
}

/**
 * 방향별 적용 대상 면 목록을 계산한다. (면 좌표 기반 — 참조용 문서)
 *
 * 면 좌표계 (TableBorderStore):
 * - 수평면 `hFaces[line][col]`: line 0~rowCount. line === minRow → 영역 위쪽,
 *   line === maxRow+1 → 영역 아래쪽, minRow < line <= maxRow → 내부 수평선.
 * - 수직면 `vFaces[row][line]`: line 0~colCount. line === minCol → 영역 왼쪽,
 *   line === maxCol+1 → 영역 오른쪽, minCol < line <= maxCol → 내부 수직선.
 *
 * 실제 적용은 collectCellSides가 셀 단위로 변환해 setCellBorder를 사용한다.
 *
 * @param side - 테두리 주입 방향
 * @param bounds - 정규화된 선택 영역
 * @returns 수평/수직 면 좌표 목록
 *
 * @example
 * collectFaces('inner', { minRow: 0, maxRow: 2, minCol: 0, maxCol: 2 })
 * // → 내부 수평선 line 1,2 / 내부 수직선 line 1,2
 */
export function collectFaces(
  side: TableBorderSide,
  bounds: { minRow: number; maxRow: number; minCol: number; maxCol: number },
): { h: Array<{ line: number; fromCol: number; toCol: number }>; v: Array<{ line: number; fromRow: number; toRow: number }> } {
  const { minRow, maxRow, minCol, maxCol } = bounds;
  const h: Array<{ line: number; fromCol: number; toCol: number }> = [];
  const v: Array<{ line: number; fromRow: number; toRow: number }> = [];

  const isAll = side === 'all';
  const isNone = side === 'none';

  // ── 수평선 (hFaces[line][minCol..maxCol]) ──
  for (let line = minRow; line <= maxRow + 1; line++) {
    const isOuter = line === minRow || line === maxRow + 1;
    const isInner = !isOuter;
    let apply = false;
    if (isAll || isNone) apply = true;
    else if (side === 'inner' || side === 'horizontal') apply = isInner;
    else if (side === 'outer') apply = isOuter;
    else if (side === 'top') apply = line === minRow;
    else if (side === 'bottom') apply = line === maxRow + 1;
    if (apply) h.push({ line, fromCol: minCol, toCol: maxCol });
  }

  // ── 수직선 (vFaces[minRow..maxRow][line]) ──
  for (let line = minCol; line <= maxCol + 1; line++) {
    const isOuter = line === minCol || line === maxCol + 1;
    const isInner = !isOuter;
    let apply = false;
    if (isAll || isNone) apply = true;
    else if (side === 'inner' || side === 'vertical') apply = isInner;
    else if (side === 'outer') apply = isOuter;
    else if (side === 'left') apply = line === minCol;
    else if (side === 'right') apply = line === maxCol + 1;
    if (apply) v.push({ line, fromRow: minRow, toRow: maxRow });
  }

  return { h, v };
}

/**
 * 선택 영역에 테두리 면 값을 일괄 적용한다.
 *
 * `applyTableBorder`의 핵심. `tableEl.setCellBorder`는 셀 단위로 store에 기록한 뒤
 * DOM `_borders` write-back과 `_renderBorder()`를 수행하는 검증된 경로다.
 * 면 좌표를 셀 좌표로 변환해 영역의 모든 셀에 방향별로 적용한다.
 * 병합 셀의 span 처리는 setCellBorder가 담당한다.
 *
 * ⚠️ `refreshBorder()`나 `borders` setter를 사용하면 안 된다. 둘 다
 * `engine.layout()`을 재호출해 `_data.borders`(아직 갱신 전)에서 store를
 * 새로 구축하므로 방금 기록한 변경사항이 소실된다.
 *
 * @param tableEl - 대상 테이블 요소
 * @param side - 테두리 주입 방향
 * @param bounds - 정규화된 선택 영역
 * @param face - 적용할 면 값. width 0이면 제거
 * @returns 면 적용이 하나라도 수행되었으면 true
 *
 * @example
 * applyFaces(tableEl, 'outer', bounds, { width: 0.3, color: 'black', style: 'solid' });
 */
export function applyFaces(
  tableEl: LayoutTableElement,
  side: TableBorderSide,
  bounds: { minRow: number; maxRow: number; minCol: number; maxCol: number },
  face: TableBorderFaceValue,
): boolean {
  const cells = collectCellSides(side, bounds, tableEl);
  if (cells.length === 0) return false;
  for (const { td, sides } of cells) {
    const engine = (td as unknown as { _cellEngine?: { cellData?: unknown } })._cellEngine;
    if (!engine) continue;
    for (const s of sides) {
      if (face.color === undefined) {
        const existing = tableEl.getCellBorder(
          engine as Parameters<LayoutTableElement['setCellBorder']>[0],
          s,
        );
        const color = existing?.color ?? 'black';
        tableEl.setCellBorder(
          engine as Parameters<LayoutTableElement['setCellBorder']>[0],
          s,
          { width: face.width, color, style: face.style },
        );
      } else {
        tableEl.setCellBorder(
          engine as Parameters<LayoutTableElement['setCellBorder']>[0],
          s,
          { width: face.width, color: face.color, style: face.style },
        );
      }
    }
  }
  return cells.length > 0;
}

/**
 * 방향별로 영역의 각 셀이 담당해야 하는 border 방향을 계산한다.
 *
 * 구글시트 방식 "눈에 보이는 테두리" 기준:
 * - outer: 영역 가장자리에 있는 셀만 해당 방향 면 적용
 * - inner/horizontal/vertical: 영역 내부 경계에 인접한 셀의 면 적용
 * - all: 셀 4면 전부
 *
 * 면 중복 기록은 last-write-wins라 동일 값이라 문제없다.
 *
 * @param side - 테두리 주입 방향
 * @param bounds - 정규화된 선택 영역
 * @param tableEl - 테이블 요소 (셀 라벨 조회용)
 * @returns 셀 요소 + 적용할 방향 목록
 */
function collectCellSides(
  side: TableBorderSide,
  bounds: { minRow: number; maxRow: number; minCol: number; maxCol: number },
  tableEl: LayoutTableElement,
): Array<{ td: LayoutTableCellElement; sides: Array<'top' | 'right' | 'bottom' | 'left'> }> {
  const { minRow, maxRow, minCol, maxCol } = bounds;
  const rows = Array.from(tableEl.querySelectorAll<HTMLElement>('x-layout-tr'));
  const result: Array<{ td: LayoutTableCellElement; sides: Array<'top' | 'right' | 'bottom' | 'left'> }> = [];

  const isAll = side === 'all' || side === 'none';

  for (let r = minRow; r <= maxRow; r++) {
    const tr = rows[r];
    if (!tr) continue;
    const tds = Array.from(tr.querySelectorAll<LayoutTableCellElement>('x-layout-td'));
    for (const td of tds) {
      // 셀의 논리 좌표 — cellLabels[0]에서 파싱 (라벨 형식: A1 → row 0, col 0)
      const labels = td.cellLabels;
      if (!labels || labels.length === 0) continue;
      const first = parseCellLabel(labels[0]!);
      if (!first) continue;
      const c = first.col;
      const cs = td.colspan;
      const rs = td.rowspan;
      if (c < minCol || c + cs - 1 > maxCol) continue;
      if (r < minRow || r + rs - 1 > maxRow) continue;

      const atTop = first.row === minRow;
      const atBottom = first.row + rs - 1 === maxRow;
      const atLeft = c === minCol;
      const atRight = c + cs - 1 === maxCol;

      const sides: Array<'top' | 'right' | 'bottom' | 'left'> = [];
      if (isAll) {
        sides.push('top', 'right', 'bottom', 'left');
      } else if (side === 'outer' || side === 'top') {
        if (atTop && (side === 'top' || side === 'outer')) sides.push('top');
        if (side === 'outer') {
          if (atBottom) sides.push('bottom');
          if (atLeft) sides.push('left');
          if (atRight) sides.push('right');
        }
      } else if (side === 'bottom') {
        if (atBottom) sides.push('bottom');
      } else if (side === 'left') {
        if (atLeft) sides.push('left');
      } else if (side === 'right') {
        if (atRight) sides.push('right');
      } else if (side === 'inner' || side === 'horizontal' || side === 'vertical') {
        // 내부선: 셀의 면이 영역 외곽이 아니어야 한다.
        const topInner = !atTop;
        const bottomInner = !atBottom;
        const leftInner = !atLeft;
        const rightInner = !atRight;
        if (side === 'inner' || side === 'horizontal') {
          if (topInner) sides.push('top');
          if (bottomInner) sides.push('bottom');
        }
        if (side === 'inner' || side === 'vertical') {
          if (leftInner) sides.push('left');
          if (rightInner) sides.push('right');
        }
      }
      if (sides.length > 0) result.push({ td, sides });
    }
  }
  return result;
}

/**
 * 셀 라벨(예: "A1")을 논리 그리드 좌표로 파싱한다.
 *
 * @param label - 셀 라벨 문자열
 * @returns { row, col } 또는 파싱 실패 시 null
 *
 * @example
 * parseCellLabel('B3') // → { row: 2, col: 1 }
 */
function parseCellLabel(label: string): { row: number; col: number } | null {
  const match = label.match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const colStr = match[1]!;
  const col = parseInt(match[2]!, 10) - 1;
  let row = 0;
  for (let i = 0; i < colStr.length; i++) {
    row = row * 26 + (colStr.charCodeAt(i) - 64);
  }
  row -= 1;
  return { row, col };
}

/**
 * 포커스 셀(단일 셀)에 4면 테두리를 적용한다.
 *
 * 단일 셀 선택/포커스 시 inner/horizontal/vertical은 의미가 없으므로
 * all/outer/방향별/none만 단일 셀 4면으로 매핑된다.
 *
 * @param td - 포커스 셀 요소
 * @param side - 테두리 주입 방향
 * @param face - 적용할 면 값
 * @returns void
 *
 * @example
 * applySingleCellBorder(td, 'all', { width: 0.3, color: 'black', style: 'solid' });
 */
export function applySingleCellBorder(
  td: LayoutTableCellElement,
  side: TableBorderSide,
  face: TableBorderFaceValue,
): void {
  const apply = (on: boolean): void => {
    if (!on) return;
    const w = face.width;
    const c = face.color;
    td.borderTopWidth = w;
    td.borderTopStyle = face.style;
    if (c !== undefined) td.borderTopColor = c;
    td.borderRightWidth = w;
    td.borderRightStyle = face.style;
    if (c !== undefined) td.borderRightColor = c;
    td.borderBottomWidth = w;
    td.borderBottomStyle = face.style;
    if (c !== undefined) td.borderBottomColor = c;
    td.borderLeftWidth = w;
    td.borderLeftStyle = face.style;
    if (c !== undefined) td.borderLeftColor = c;
  };
  switch (side) {
    case 'all':
    case 'outer':
      apply(true);
      return;
    case 'none':
      td.borderTopWidth = 0;
      td.borderRightWidth = 0;
      td.borderBottomWidth = 0;
      td.borderLeftWidth = 0;
      return;
    case 'top':
      td.borderTopWidth = face.width;
      td.borderTopStyle = face.style;
      if (face.color !== undefined) td.borderTopColor = face.color;
      return;
    case 'right':
      td.borderRightWidth = face.width;
      td.borderRightStyle = face.style;
      if (face.color !== undefined) td.borderRightColor = face.color;
      return;
    case 'bottom':
      td.borderBottomWidth = face.width;
      td.borderBottomStyle = face.style;
      if (face.color !== undefined) td.borderBottomColor = face.color;
      return;
    case 'left':
      td.borderLeftWidth = face.width;
      td.borderLeftStyle = face.style;
      if (face.color !== undefined) td.borderLeftColor = face.color;
      return;
    default:
      return;
  }
}

/**
 * 방향별 적용 가능 여부를 판단한다.
 *
 * 단일 셀(선택 1개 또는 포커스만 있는 경우)은 inner/horizontal/vertical을
 * 적용할 내부선이 없으므로 비활성화해야 한다. 그 외 방향은 단일 셀도 적용 가능.
 *
 * @param side - 테두리 주입 방향
 * @param cellCount - 현재 선택된 셀 수 (포커스만 있으면 1)
 * @returns 활성화 여부
 *
 * @example
 * isBorderSideEnabled('inner', 1) // → false (단일 셀에는 내부선 없음)
 * isBorderSideEnabled('inner', 4) // → true
 * isBorderSideEnabled('outer', 1) // → true
 */
export function isBorderSideEnabled(side: TableBorderSide, cellCount: number): boolean {
  if (side !== 'inner' && side !== 'horizontal' && side !== 'vertical') return true;
  return cellCount > 1;
}

/**
 * 대각선 방향.
 * - `'tl-br'` — 좌상 → 우하
 * - `'tr-bl'` — 우상 → 좌하
 * @readonly
 */
export type TableDiagonalSide = 'tl-br' | 'tr-bl';

/**
 * 선택 영역의 모든 셀에 대각선을 설정/해제한다.
 *
 * 테두리 브러시와 동일 방식: 버튼 클릭 시에만 적용. 각 셀의 기존 `diagonals`
 * 배열에서 해당 방향을 토글하고, width/color를 브러시 값으로 설정한다.
 * 다른 방향 대각선은 유지된다.
 *
 * @param tableEl - 대상 테이블 요소
 * @param bounds - 정규화된 선택 영역
 * @param side - 대각선 방향
 * @param width - 대각선 굵기 (mm)
 * @param color - 대각선 색상 이름
 * @returns 하나라도 적용되었으면 true
 *
 * @example
 * applyTableDiagonal(tableEl, bounds, 'tl-br', 0.2, 'K100');
 */
export function applyTableDiagonal(
  tableEl: LayoutTableElement,
  bounds: { minRow: number; maxRow: number; minCol: number; maxCol: number },
  side: TableDiagonalSide,
  width: number,
  color: string | undefined,
): boolean {
  const cells = collectCellSides('all', bounds, tableEl);
  let applied = false;
  for (const { td } of cells) {
    const current = new Set<'tl-br' | 'tr-bl'>(td.diagonals ?? []);
    if (current.has(side)) {
      current.delete(side);
    } else {
      current.add(side);
    }
    td.diagonals = current.size > 0 ? Array.from(current) : undefined;
    td.diagonalWidth = width;
    td.diagonalColor = color;
    applied = true;
  }
  return applied;
}

/**
 * 단일 셀에 대각선을 설정/해제한다.
 *
 * @param td - 대상 셀 요소
 * @param side - 대각선 방향
 * @param width - 대각선 굵기 (mm)
 * @param color - 대각선 색상 이름. `undefined`면 색상 없음
 * @returns void
 */
export function applySingleCellDiagonal(
  td: LayoutTableCellElement,
  side: TableDiagonalSide,
  width: number,
  color: string | undefined,
): void {
  const current = new Set<'tl-br' | 'tr-bl'>(td.diagonals ?? []);
  if (current.has(side)) {
    current.delete(side);
  } else {
    current.add(side);
  }
  td.diagonals = current.size > 0 ? Array.from(current) : undefined;
  td.diagonalWidth = width;
  td.diagonalColor = color;
}