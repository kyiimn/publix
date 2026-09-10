import { genUUID } from 'layout-element/react';
import { LayoutParagraphElement } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import type {
  BoxData,
  BoxRole,
  BoxBorderStyle,
  BoxPosition,
  ParagraphData,
  TextData,
  ImageData,
  InsertMode,
  EditModeState,
  LayoutEditModeInput,
  TableData,
} from 'layout-element/react';
import type { TextStyle, ParagraphStyle, ImageObjectFit, OverlapMode, LayoutElement } from 'layout-element/react';
import { LayoutBoxElement, LayoutDocumentElement, LayoutImageElement, LayoutTableCellElement, Z_INDEX_MAX_LAYOUT } from 'layout-element';
import {
  DEFAULT_COLUMN_SETTING,
  type ColumnSetting,
  resolveParagraphsFromLayouts,
} from '@/components/editor/column-setting';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style';
import {
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
} from '@/components/editor/text-style';
import type { ToolbarMode } from '@/components/editor/editor-mode-toolbar';
import type { PartialBoxStyle } from '@/components/editor/popover/box-style-dialog';
import {
  type PartialImageStyle,
  type OverlapPadding,
  normalizeOverlapPadding,
} from '@/components/editor/popover/image-style-dialog';
import type { PartialTdStyle } from '@/components/editor/popover/td-style-dialog';
import { type LayoutEditorRole, PROTECTED_ROLES } from '@/components/editor/box-role';

/**
 * ToolbarMode → EditManager 상태 매핑.
 * @param mode - 현재 툴바 모드
 * @param ctrlPressed - Ctrl 키 누름 여부
 *   - layout-edit 모드: reparent 모드 활성화
 *   - draw-* 모드: insert position (absolute vs static)
 * @returns EditManager에 적용할 insertMode, layoutEditMode, textEditMode, imageEditMode
 */
export const resolveEditState = (
  mode: ToolbarMode,
  ctrlPressed: boolean,
  tableRows?: number,
  tableCols?: number,
  tableFillCells?: boolean,
): {
  insertMode: InsertMode | null;
  layoutEditMode: LayoutEditModeInput;
  textEditMode: boolean;
  imageEditMode: boolean;
} => {
  switch (mode) {
    case 'select':
      return { insertMode: null, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    case 'layout-edit':
      return {
        insertMode: null,
        layoutEditMode: ctrlPressed ? { type: 'reparent' } : { type: 'move' },
        textEditMode: false,
        imageEditMode: false,
      };
    case 'text-edit':
      return { insertMode: null, layoutEditMode: false, textEditMode: true, imageEditMode: false };
    case 'image-edit':
      return { insertMode: null, layoutEditMode: false, textEditMode: false, imageEditMode: true };
    case 'draw-box': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'box', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-title': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-body': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'paragraph', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-image': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'image', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-table': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return {
        insertMode: { type: 'table', position, tableRows, tableCols, tableFillCells },
        layoutEditMode: false,
        textEditMode: false,
        imageEditMode: false,
      };
    }
  }
};

/**
 * `EditModeState`를 `ToolbarMode`로 역매핑한다.
 *
 * 툴바 외부의 조작(단락 더블클릭으로 인한 텍스트 편집 모드 진입, ESC로 인한
 * 삽입 취소, `EditManager.deactivateAll()` 등)으로 모드가 전환되었을 때,
 * `modeChange` 이벤트 payload로 전달된 `EditModeState`를 읽어 툴바 UI를
 * 동기화하기 위해 사용한다.
 *
 * 매핑 규칙:
 * 1. `textEditMode === true` → `'text-edit'` (textEditMode가 우선)
 * 2. `insertMode !== null` → `type`에 따라 `'draw-box'`/`'draw-title'`/`'draw-body'`/`'draw-image'`
 *    - `position === 'absolute'` → `ctrlPressed = true` (Ctrl 키 토글 상태로 반영)
 * 3. `layoutEditMode === true` → `'layout-edit'`
 *    - `layoutEditType === 'reparent'` → `ctrlPressed = true`
 * 4. 위 조건에 모두 해당하지 않으면 `'select'`
 *
 * @param state - `modeChange` 이벤트의 `mode` 필드
 * @returns `ToolbarMode`와 그 모드를 활성화했을 때의 `ctrlPressed` 여부.
 *          `ctrlPressed`는 `undefined`일 수 있으며, 이 경우 기존 `ctrlPressed` state를 유지한다.
 *
 * @example
 * ```ts
 * // 단락 더블클릭 → textEditMode=true
 * resolveToolbarModeFromModeState({ textEditMode: true, layoutEditMode: false, layoutEditType: 'move', insertMode: null })
 * // → { mode: 'text-edit', ctrlPressed: undefined }
 *
 * // ESC로 삽입 취소 → 모든 모드 off
 * resolveToolbarModeFromModeState({ textEditMode: false, layoutEditMode: false, layoutEditType: 'move', insertMode: null })
 * // → { mode: 'select', ctrlPressed: undefined }
 *
 * // reparent 모드 (Ctrl + 레이아웃 편집)
 * resolveToolbarModeFromModeState({ textEditMode: false, layoutEditMode: true, layoutEditType: 'reparent', insertMode: null })
 * // → { mode: 'layout-edit', ctrlPressed: true }
 * ```
 */
export const resolveToolbarModeFromModeState = (
  state: EditModeState,
): { mode: ToolbarMode; ctrlPressed: boolean | undefined } => {
  if (state.imageEditMode) {
    return { mode: 'image-edit', ctrlPressed: undefined };
  }
  if (state.textEditMode) {
    return { mode: 'text-edit', ctrlPressed: undefined };
  }
  if (state.insertMode) {
    const ctrlPressed = state.insertMode.position === 'absolute';
    switch (state.insertMode.type) {
      case 'box': return { mode: 'draw-box', ctrlPressed };
      case 'text': return { mode: 'draw-title', ctrlPressed };
      case 'paragraph': return { mode: 'draw-body', ctrlPressed };
      case 'image': return { mode: 'draw-image', ctrlPressed };
      case 'table': return { mode: 'draw-table', ctrlPressed };
    }
  }
  if (state.layoutEditMode) {
    return { mode: 'layout-edit', ctrlPressed: state.layoutEditType === 'reparent' };
  }
  return { mode: 'select', ctrlPressed: undefined };
};

export const isBoxData = (child: BoxData[] | unknown): child is BoxData[] =>
  Array.isArray(child) && child.length > 0 && (child[0] as { type?: string }).type === 'box';

export const isTableData = (child: unknown): child is TableData =>
  child != null && typeof child === 'object' && (child as { type?: string }).type === 'table';

export const setBoxLockDeep = (box: BoxData, lock: boolean): BoxData => {
  const next: BoxData = { ...box };
  if (lock) {
    next.lock = true;
  } else {
    delete next.lock;
  }
  if (isBoxData(next.children)) {
    next.children = next.children.map((child) => setBoxLockDeep(child, lock));
  } else if (isTableData(next.children)) {
    next.children = setTableLockDeep(next.children, lock);
  }
  return next;
};

export const setTableLockDeep = (table: TableData, lock: boolean): TableData => ({
  ...table,
  children: (table.children ?? []).map((row) => ({
    ...row,
    children: row.children.map((cell) => ({
      ...cell,
      children: cell.children.map((child) => setBoxLockDeep(child, lock)),
    })),
  })),
});

export const filterByRole = (children: BoxData[], role: BoxRole): BoxData[] =>
  children.filter((child) => child.role === role);

export const stripLocksDeep = (children: BoxData[]): BoxData[] =>
  children.map((child) => {
    const next: BoxData = { ...child };
    delete next.lock;
    if (isBoxData(next.children)) {
      next.children = stripLocksDeep(next.children);
    } else if (isTableData(next.children)) {
      next.children = {
        ...next.children,
        children: (next.children.children ?? []).map((row) => ({
          ...row,
          children: row.children.map((cell) => ({
            ...cell,
            children: stripLocksDeep(cell.children),
          })),
        })),
      };
    }
    return next;
  });

export const findBoxIdByRole = (children: BoxData[], role: BoxRole): string | null => {
  for (const child of children) {
    if (child.role === role && child.id) return child.id;
  }
  return null;
};

/**
 * 박스 자식(단일 콘텐츠 노드)의 타입 좁히기.
 * `BoxData.children`은 `BoxData[]` (중첩 박스) 또는 단일 콘텐츠
 * (`ParagraphData` | `TextData` | `ImageData`)이다.
 *
 * @param child - `BoxData.children` 필드 값
 * @returns 단일 콘텐츠 노드이면 true, 배열(중첩 박스)이거나 없으면 false
 */
export const isSingleContent = (
  child: BoxData['children'],
): child is ParagraphData | TextData | ImageData =>
  child !== undefined && child !== null && !Array.isArray(child);

/**
 * DocumentData 트리 전체를 깊이 순회하며 `id`가 없는 모든 요소에
 * `genUUID()`로 자동 ID를 발번한다.
 *
 * 순회 대상:
 * - 루트 `DocumentData`
 * - 모든 `BoxData` (재귀적으로 `children: BoxData[]`를 따라 하향)
 * - 각 박스의 단일 콘텐츠 자식(`ParagraphData` | `TextData` | `ImageData`)
 *
 * 이미 `id`가 있는 요소는 그대로 유지(멱등). 원본을 변경하지 않고
 * 얕은 복사를 반복해 새 트리를 반환한다.
 *
 * @param data - ID가 누락될 수 있는 원본 문서 데이터
 * @returns 모든 요소에 `id`가 보장된 문서 데이터 (원본은 불변)
 *
 * @example
 * // API 응답처럼 일부 요소에만 id가 있는 경우
 * const raw: DocumentData = {
 *   width: 257, height: 370, columns: 6, gap: 3,
 *   paragraphStyle: {...}, textStyle: {...},
 *   children: [
 *     { type: 'box', left: 0, top: 0, width: 6, height: 10,
 *       children: { type: 'paragraph', content: '...' } }, // box/paragraph 둘 다 id 없음
 *   ],
 * };
 * const filled = ensureIdsDeep(raw);
 * // filled.id, filled.children[0].id, filled.children[0].children.id 모두 존재
 */
export const ensureIdsDeep = (data: DocumentData): DocumentData => {
  const docId = data.id ?? genUUID();

  const ensureBox = (box: BoxData): BoxData => {
    const boxId = box.id ?? genUUID();
    const children = box.children;
    if (Array.isArray(children)) {
      return { ...box, id: boxId, children: children.map(ensureBox) };
    }
    if (isSingleContent(children)) {
      return { ...box, id: boxId, children: ensureContent(children) };
    }
    return { ...box, id: boxId };
  };

  const ensureContent = (node: ParagraphData | TextData | ImageData): typeof node => {
    const nodeId = node.id ?? genUUID();
    return { ...node, id: nodeId };
  };

  const children = Array.isArray(data.children) ? data.children.map(ensureBox) : data.children;
  return { ...data, id: docId, children };
};

/**
 * 역할(role)에 따라 문서 데이터의 접근 권한을 설정한다.
 *
 * - `'layout'` / `'template'`: 보호된 역할(ad, header)의 박스만 잠금, 나머지는 잠금 해제
 * - `'header'`: header 역할의 박스만 표시하고 잠금 해제
 * - `'ad'`: ad 역할의 박스만 표시하고 잠금 해제
 * - `'viewer'`: 모든 박스를 잠금 (읽기 전용)
 *
 * @param data - 원본 문서 데이터
 * @param role - 편집기 역할
 * @returns 역할이 적용된 문서 데이터
 *
 * @example
 * // header 모드: header 박스만 편집 가능
 * applyRoleToDocumentData(doc, 'header');
 * // ad 모드: ad 박스만 편집 가능
 * applyRoleToDocumentData(doc, 'ad');
 */
export const applyRoleToDocumentData = (data: DocumentData, role: LayoutEditorRole): DocumentData => {
  const children = Array.isArray(data.children) ? data.children : [];
  const docId = data.id ?? genUUID();
  if (role === 'viewer') {
    return {
      ...data,
      id: docId,
      children: children.map((child) => setBoxLockDeep(child, true)),
    };
  }
  if (role === 'layout' || role === 'template') {
    return {
      ...data,
      id: docId,
      children: children.map((child) =>
        child.role && PROTECTED_ROLES.has(child.role)
          ? setBoxLockDeep(child, true)
          : setBoxLockDeep(child, false),
      ),
    };
  }
  if (role === 'header') {
    return {
      ...data,
      id: docId,
      children: filterByRole(children, 'header').map((child) => setBoxLockDeep(child, false)),
    };
  }
  return {
    ...data,
    id: docId,
    children: filterByRole(children, 'ad').map((child) => setBoxLockDeep(child, false)),
  };
};

export const resolveEditableRootId = (data: DocumentData, role: LayoutEditorRole): string | null => {
  if (role === 'header' || role === 'ad') {
    const children = Array.isArray(data.children) ? data.children : [];
    const boxRole: BoxRole = role === 'header' ? 'header' : 'ad';
    return findBoxIdByRole(children, boxRole) ?? data.id ?? null;
  }
  return data.id ?? null;
};

export const extractColumnSetting = (data: DocumentData | null): ColumnSetting => {
  if (!data) return { columnCount: 1, columnWidths: [], gap: DEFAULT_COLUMN_SETTING.gap };
  const { columns, gap } = data;
  const columnCount = Array.isArray(columns) ? columns.length : columns;
  const columnWidths = Array.isArray(columns) ? columns : [];
  const gapValue = Array.isArray(gap) ? (gap[0] ?? 0) : gap;
  return { columnCount, columnWidths, gap: gapValue };
};

export const extractTextStyleSetting = (data: DocumentData | null): TextStyleSetting => ({
  ...DEFAULT_TEXT_STYLE_SETTING,
  ...(data?.textStyle ?? {}),
});

export const extractParagraphStyleSetting = (data: DocumentData | null): ParagraphStyleSetting => ({
  ...DEFAULT_PARAGRAPH_STYLE_SETTING,
  ...(data?.paragraphStyle ?? {}),
});

/**
 * 단락의 유효 텍스트 스타일을 계산한다 — 인라인 런 스타일 포함.
 *
 * `inheritStyle + paragraph.textStyle`만 병합하면 인라인 오버라이드가 무시되어
 * TextStyleDialog/패널에 문단 기본값이 표시된다. 엔진의
 * `getCommonStyleInRange(0, totalChars)`는 문단 전체 범위의 런 단위 공통값
 * (인라인 오버라이드 반영, 상이 필드는 생략)을 반환하므로 이를 우선 사용한다.
 *
 * @param paragraph - 단락 요소. 엔진(model)이 없으면 기존 병합 경로로 폴백한다.
 * @returns 인라인 오버라이드가 반영된 유효 텍스트 스타일
 */
export const mergeTextStyle = (paragraph: LayoutParagraphElement): TextStyle => {
  const model = paragraph.model;
  if (model) {
    return model.getCommonStyleInRange(0, model.plainText.length);
  }
  const sourceTextStyle = paragraph.textStyle ?? {};
  const filtered: TextStyle = Object.fromEntries(
    Object.entries(sourceTextStyle).filter(([, value]) => value !== undefined),
  );
  return Object.assign({ ...paragraph.inheritStyle ?? {} }, filtered);
};

export const mergeParagraphStyle = (paragraph: LayoutParagraphElement): ParagraphStyle => {
  const sourceParagraphStyle = paragraph.paragraphStyle ?? {};
  const filtered: ParagraphStyle = Object.fromEntries(
    Object.entries(sourceParagraphStyle).filter(([, value]) => value !== undefined),
  );
  return Object.assign({ ...paragraph.inheritStyle ?? {} }, filtered);
};

/**
 * 여러 단락에서 공통으로 겹치는 텍스트 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 * @param paragraphs - 선택된 단락 요소 배열 (빈 배열이면 빈 TextStyle 반환)
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 TextStyle
 */
export const recomputeSelectionTextStyle = (paragraphs: LayoutParagraphElement[]): TextStyle => {
  if (paragraphs.length === 0) return {};
  const selectionTextStyle = mergeTextStyle(paragraphs[0]!);
  for (let i = 1; i < paragraphs.length; i++) {
    const layoutTextStyle = mergeTextStyle(paragraphs[i]!);
    if (selectionTextStyle.color !== layoutTextStyle.color) delete selectionTextStyle.color;
    if (selectionTextStyle.fontFamily !== layoutTextStyle.fontFamily) delete selectionTextStyle.fontFamily;
    if (selectionTextStyle.fontWeight !== layoutTextStyle.fontWeight) delete selectionTextStyle.fontWeight;
    if (selectionTextStyle.fontSize !== layoutTextStyle.fontSize) delete selectionTextStyle.fontSize;
    if (selectionTextStyle.fontStyle !== layoutTextStyle.fontStyle) delete selectionTextStyle.fontStyle;
    if (selectionTextStyle.underline !== layoutTextStyle.underline) delete selectionTextStyle.underline;
    if (selectionTextStyle.underlineColor !== layoutTextStyle.underlineColor) delete selectionTextStyle.underlineColor;
    if (selectionTextStyle.breakline !== layoutTextStyle.breakline) delete selectionTextStyle.breakline;
    if (selectionTextStyle.breaklineColor !== layoutTextStyle.breaklineColor) delete selectionTextStyle.breaklineColor;
    if (selectionTextStyle.outline !== layoutTextStyle.outline) delete selectionTextStyle.outline;
    if (selectionTextStyle.outlineColor !== layoutTextStyle.outlineColor) delete selectionTextStyle.outlineColor;
    if (selectionTextStyle.letterSpacing !== layoutTextStyle.letterSpacing) delete selectionTextStyle.letterSpacing;
    if (selectionTextStyle.widthRatio !== layoutTextStyle.widthRatio) delete selectionTextStyle.widthRatio;
    if (selectionTextStyle.spaceRatio !== layoutTextStyle.spaceRatio) delete selectionTextStyle.spaceRatio;
    if (selectionTextStyle.indent !== layoutTextStyle.indent) delete selectionTextStyle.indent;
  }
  return selectionTextStyle;
};

/**
 * 여러 단락에서 공통으로 겹치는 단락 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 * @param paragraphs - 선택된 단락 요소 배열 (빈 배열이면 빈 ParagraphStyle 반환)
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 ParagraphStyle
 */
export const recomputeSelectionParagraphStyle = (paragraphs: LayoutParagraphElement[]): ParagraphStyle => {
  if (paragraphs.length === 0) return {};
  const selectionParagraphStyle = mergeParagraphStyle(paragraphs[0]!);
  for (let i = 1; i < paragraphs.length; i++) {
    const layoutParagraphStyle = mergeParagraphStyle(paragraphs[i]!);
    if (selectionParagraphStyle.lineGap !== layoutParagraphStyle.lineGap) delete selectionParagraphStyle.lineGap;
    if (selectionParagraphStyle.textAlign !== layoutParagraphStyle.textAlign) delete selectionParagraphStyle.textAlign;
    if (selectionParagraphStyle.verticalAlign !== layoutParagraphStyle.verticalAlign) delete selectionParagraphStyle.verticalAlign;
  }
  return selectionParagraphStyle;
};

/**
 * 여러 단락에서 공통으로 겹치는 단 설정을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거/초기화하여 "혼합" 상태를 표현한다.
 * @param paragraphs - 선택된 단락 요소 배열
 * @returns 단 설정과 편집 가능 너비
 */
export const recomputeSelectionColumnSetting = (
  paragraphs: LayoutParagraphElement[],
): { setting: ColumnSetting; editableWidth: number } => {
  const firstExtract = extractColumnSettingFromParagraph(paragraphs[0]!, 0);
  let setting = firstExtract.setting;
  let editableWidth = firstExtract.editableWidth;
  for (let i = 1; i < paragraphs.length; i++) {
    const extract = extractColumnSettingFromParagraph(paragraphs[i]!, 0);
    if (setting.columnCount !== extract.setting.columnCount) {
      setting = { ...setting, columnCount: extract.setting.columnCount, columnWidths: [] };
    }
    if (setting.gap !== extract.setting.gap) {
      setting = { ...setting, gap: DEFAULT_COLUMN_SETTING.gap };
    }
    editableWidth = Math.max(editableWidth, extract.editableWidth);
  }
  return { setting, editableWidth };
};

/**
 * 선택된 레이아웃 요소들의 고유 식별자와 z-index를 기반으로 selectionKey를 생성한다.
 * 선택 대상이 바뀌지 않으면 동일한 문자열을 유지하여, Popover의 로컬 상태가
 * 부모의 재렌더링으로 인해 덮어써지지 않도록 한다.
 * z-index를 포함시켜, 상단 툴바에서 겹침순서를 조정한 경우에도 Popover의
 * 로컬 typingState(겹침순서 필드)가 동기화되도록 한다.
 * @param layouts - 선택된 레이아웃 요소 배열
 * @returns 선택 대상을 나타내는 안정적 키
 * @example
 * buildSelectionKey([boxA]) // 'id-a:5'
 * // 상단 툴바에서 z-index를 5 → 7로 변경
 * buildSelectionKey([boxA]) // 'id-a:7' (키가 변경되어 Popover 동기화 트리거)
 */
export const buildSelectionKey = (layouts: readonly LayoutElement[]): string => {
  if (layouts.length === 0) return '';
  return layouts.map((l) => {
    const z = l instanceof LayoutBoxElement ? l.zIndex : 0;
    return `${l.id}:${z}`;
  }).sort().join('|');
};

/**
 * Convert a paragraph's `column`/`gap` fields into a {@link ColumnSetting}.
 * `column: undefined` (inheriting parent grid) resolves to a single column
 * spanning the paragraph's full width.
 * @param paragraph - Selected paragraph element
 * @param fallbackWidth - Editable width (mm) used when column widths must be derived
 * @returns ColumnSetting and the editable width used to compute it
 */
export const extractColumnSettingFromParagraph = (
  paragraph: LayoutParagraphElement,
  fallbackWidth: number,
): { setting: ColumnSetting; editableWidth: number } => {
  const model = paragraph.model;
  const editableWidth = paragraph.absWidth > 0 ? paragraph.absWidth : fallbackWidth;

  if (!model) {
    return {
      setting: { columnCount: 1, columnWidths: [editableWidth], gap: DEFAULT_COLUMN_SETTING.gap },
      editableWidth,
    };
  }

  const columnWidths = model.columnWidths;
  const gaps = model.gaps;
  const gap = gaps[0] ?? 0;

  return {
    setting: {
      columnCount: model.columnCount,
      columnWidths: [...columnWidths],
      gap,
    },
    editableWidth,
  };
};

/**
 * Compute selection-derived box style for the selected boxes.
 * `undefined` when no box is selected (popover disabled).
 * When multiple boxes with differing values are selected,
 * conflicting fields resolve to `undefined` (mixed display).
 *
 * @param layouts - Selected box element array
 * @returns Partial box style with conflicting fields removed
 */
export const computeSelectionBoxStyle = (layouts: readonly LayoutElement[]): PartialBoxStyle | undefined => {
  const boxes = layouts.filter((l): l is LayoutBoxElement => l instanceof LayoutBoxElement);
  if (boxes.length < 1) return undefined;
  const first = boxes[0]!;
  const next: PartialBoxStyle = {
    paddingTop: first.paddingTop,
    paddingRight: first.paddingRight,
    paddingBottom: first.paddingBottom,
    paddingLeft: first.paddingLeft,
    borderTopWidth: first.borderTopWidth,
    borderRightWidth: first.borderRightWidth,
    borderBottomWidth: first.borderBottomWidth,
    borderLeftWidth: first.borderLeftWidth,
    borderStyle: first.borderStyle,
    borderColor: first.borderColor,
    backgroundColor: first.backgroundColor,
    backgroundOpacity: first.backgroundOpacity,
    position: first.position,
    zIndex: first.zIndex,
    role: first.role,
    priority: first.priority,
  };

  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (next.paddingTop !== b.paddingTop) delete next.paddingTop;
    if (next.paddingRight !== b.paddingRight) delete next.paddingRight;
    if (next.paddingBottom !== b.paddingBottom) delete next.paddingBottom;
    if (next.paddingLeft !== b.paddingLeft) delete next.paddingLeft;
    if (next.borderTopWidth !== b.borderTopWidth) delete next.borderTopWidth;
    if (next.borderRightWidth !== b.borderRightWidth) delete next.borderRightWidth;
    if (next.borderBottomWidth !== b.borderBottomWidth) delete next.borderBottomWidth;
    if (next.borderLeftWidth !== b.borderLeftWidth) delete next.borderLeftWidth;
    if (next.borderStyle !== b.borderStyle) delete next.borderStyle;
    if (next.borderColor !== b.borderColor) delete next.borderColor;
    if (next.backgroundColor !== b.backgroundColor) delete next.backgroundColor;
    if (next.backgroundOpacity !== b.backgroundOpacity) delete next.backgroundOpacity;
    if (next.position !== b.position) delete next.position;
    if (next.zIndex !== b.zIndex) delete next.zIndex;
    if (next.role !== b.role) delete next.role;
    if (next.priority !== b.priority) delete next.priority;
  }
  return next;
};

/**
 * Compute selection-derived image style for the selected image boxes.
 * `undefined` when no image box is selected (popover disabled).
 *
 * @param layouts - Selected box element array
 * @returns Partial image style with conflicting fields removed
 */
export const computeSelectionImageStyle = (layouts: readonly LayoutElement[]): PartialImageStyle | undefined => {
  const imageBoxes = layouts.filter(
    (l): l is LayoutBoxElement => l instanceof LayoutBoxElement && l.contentType === 'image',
  );
  if (imageBoxes.length < 1) return undefined;
  const imageElements = imageBoxes
    .map((b) => b.items[0])
    .filter((item): item is LayoutImageElement => item != null && item.type === 'image');
  if (imageElements.length < 1) return undefined;
  const first = imageElements[0]!;
  const firstBox = imageBoxes[0]!;
  const firstOverlapPadding = first.overlapPadding;
  const firstNormPadding = normalizeOverlapPadding(firstOverlapPadding);
  const isObjectFitNone = first.objectFit === 'none';
  const next: PartialImageStyle = {
    objectFit: first.objectFit,
    x: isObjectFitNone ? (first.x ?? 0) : first.x,
    y: isObjectFitNone ? (first.y ?? 0) : first.y,
    width: isObjectFitNone ? (first.width ?? firstBox.absWidth) : first.width,
    height: isObjectFitNone ? (first.height ?? firstBox.absHeight) : first.height,
    overlapMode: first.overlapMode,
    overlapPadding: firstNormPadding,
  };

  for (let i = 1; i < imageElements.length; i++) {
    const el = imageElements[i]!;
    const box = imageBoxes[i]!;
    const elIsNone = el.objectFit === 'none';
    if (next.objectFit !== el.objectFit) delete next.objectFit;
    if (next.overlapMode !== el.overlapMode) delete next.overlapMode;
    const elX = elIsNone ? (el.x ?? 0) : el.x;
    const elY = elIsNone ? (el.y ?? 0) : el.y;
    const elW = elIsNone ? (el.width ?? box.absWidth) : el.width;
    const elH = elIsNone ? (el.height ?? box.absHeight) : el.height;
    if (next.x !== elX) delete next.x;
    if (next.y !== elY) delete next.y;
    if (next.width !== elW) delete next.width;
    if (next.height !== elH) delete next.height;
    const elNormPadding = normalizeOverlapPadding(el.overlapPadding);
    if (next.overlapPadding != null) {
      const cur = next.overlapPadding;
      const allSidesMatch = cur.top === elNormPadding.top
        && cur.right === elNormPadding.right
        && cur.bottom === elNormPadding.bottom
        && cur.left === elNormPadding.left;
      if (!allSidesMatch) {
        delete next.overlapPadding;
      }
    }
  }
  return next;
};

/**
 * 선택된 박스의 z-index를 형제 박스들의 z-index 분포를 기준으로 변경한다.
 * 단순 ±1이 아니라 실제 형제 박스의 z-index 값을 기준으로 순서를 결정한다.
 * 레이아웃 z-index는 0 ~ Z_INDEX_MAX_LAYOUT(90000) 범위로 클램핑한다.
 *
 * ⚠️ 비교 대상 제외 규칙 (RULES.md#z-index 참조) — 이 필터를 제거하지 마세요:
 * - `lock === true`인 요소 제외 — 잠긴 박스는 순서 계산에 참여하지 않는다.
 * - `zIndex >= Z_INDEX_MAX_LAYOUT`(90000)인 요소 제외 — 예약 영역(role 고정 z-index 91000/91001, UI 핸들 등)이다.
 * 제거하면 잠긴 요소의 순서가 바뀌거나 z-index가 90000을 초과하는 버그가 발생한다.
 *
 * @param selectedLayouts - 선택된 박스 배열
 * @param order - z-index 변경 방향
 * @returns void
 * @example
 * // lock된 박스(z=5)와 예약 z-index 박스(z=91000)가 있고, 선택 박스 z=3일 때
 * applyZIndexOrderChange(selectedLayouts, 'bring-to-front'); // 비교 대상에서 lock/예약 제외 → 선택 박스만 남아 z 유지
 */
export const applyZIndexOrderChange = (
  selectedLayouts: readonly LayoutElement[],
  order: 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back',
): void => {
  const boxes = selectedLayouts.filter((l): l is LayoutBoxElement => l instanceof LayoutBoxElement);
  if (boxes.length < 1) return;

  for (const box of boxes) {
    const parent = box.parentElement;
    if (!parent) continue;

    const siblings = (parent instanceof LayoutDocumentElement
      ? parent.items
      : parent.items.filter((c): c is LayoutBoxElement => c instanceof LayoutBoxElement)
    ).filter((c) => c !== box && !c.lock && (c.zIndex ?? 0) < Z_INDEX_MAX_LAYOUT);
    const currentZ = box.zIndex;

    const higher = siblings
      .map((s) => s.zIndex)
      .filter((z) => z > currentZ)
      .sort((a, b) => a - b);
    const lower = siblings
      .map((s) => s.zIndex)
      .filter((z) => z < currentZ)
      .sort((a, b) => b - a);

    let newZ = currentZ;

    switch (order) {
      case 'bring-to-front': {
        const maxZ = higher.length > 0 ? higher[higher.length - 1]! : currentZ;
        newZ = currentZ >= maxZ ? currentZ : maxZ + 1;
        break;
      }
      case 'bring-forward': {
        if (higher.length > 0) {
          const targetZ = higher[0]!;
          const targetBox = siblings.find((s) => s.zIndex === targetZ);
          if (targetBox) {
            targetBox.zIndex = currentZ;
          }
          newZ = targetZ;
        }
        break;
      }
      case 'send-backward': {
        if (lower.length > 0) {
          const targetZ = lower[0]!;
          const targetBox = siblings.find((s) => s.zIndex === targetZ);
          if (targetBox) {
            targetBox.zIndex = currentZ;
          }
          newZ = targetZ;
        }
        break;
      }
      case 'send-to-back': {
        const minZ = lower.length > 0 ? lower[lower.length - 1]! : currentZ;
        newZ = currentZ <= minZ ? currentZ : minZ - 1;
        break;
      }
    }

    box.zIndex = Math.max(0, Math.min(newZ, Z_INDEX_MAX_LAYOUT));
  }
};

/**
 * Partial 객체에서 `undefined` 값을 제거한 복사본을 반환한다.
 *
 * `EditManager.applyTextStyle`은 명시적으로 전달된 `undefined` 필드를
 * "오버라이드 제거(기본 회귀)"로 해석한다. Popover가 완성 객체에
 * undefined 잔여 필드를 담아 보내는 경우 이를 사전 정리하지 않으면
 * 원치 않는 오버라이드 제거가 발생하므로, 주입 전에 반드시 거친다.
 *
 * @param partial - 정리할 partial 스타일 객체
 * @returns `undefined` 값이 제거된 새 객체 (원본은 변경하지 않음)
 *
 * @example
 * pickDefined({ fontSize: 4, color: undefined }) // → { fontSize: 4 }
 * pickDefined({}) // → {}
 */
export const pickDefined = <T extends object>(partial: T): Partial<T> => {
  const result: Partial<T> = {};
  for (const key of Object.keys(partial) as (keyof T)[]) {
    if (partial[key] !== undefined) {
      result[key] = partial[key];
    }
  }
  return result;
};

/**
 * Apply a column setting to the selected paragraph layouts.
 *
 * @param paragraphLayouts - Target paragraph elements
 * @param setting - Column setting to apply
 */
export const applyPopoverColumnSetting = (
  paragraphLayouts: readonly LayoutParagraphElement[],
  setting: ColumnSetting,
): void => {
  const columnValue: number[] = setting.columnWidths;
  const gapValue: number | number[] = setting.gap;
  for (let i = 0; i < paragraphLayouts.length; i++) {
    paragraphLayouts[i]!.column = columnValue;
    paragraphLayouts[i]!.gap = gapValue;
  }
};

/**
 * Apply a partial box style to the selected box elements.
 *
 * @param selectedLayouts - Target box elements
 * @param partial - Partial box style to apply
 */
export const applyPopoverBoxStyle = (
  selectedLayouts: readonly LayoutElement[],
  partial: PartialBoxStyle,
): void => {
  const boxes = selectedLayouts.filter((l): l is LayoutBoxElement => l instanceof LayoutBoxElement);
  if (boxes.length < 1) return;
  const pKey = Object.keys(partial) as (keyof PartialBoxStyle)[];
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i]!;
    for (let j = 0; j < pKey.length; j++) {
      const key = pKey[j]!;
      const value = partial[key];
      switch (key) {
        case 'paddingTop': if (value !== undefined) box.paddingTop = value as number; break;
        case 'paddingRight': if (value !== undefined) box.paddingRight = value as number; break;
        case 'paddingBottom': if (value !== undefined) box.paddingBottom = value as number; break;
        case 'paddingLeft': if (value !== undefined) box.paddingLeft = value as number; break;
        case 'borderTopWidth': if (value !== undefined) box.borderTopWidth = value as number; break;
        case 'borderRightWidth': if (value !== undefined) box.borderRightWidth = value as number; break;
        case 'borderBottomWidth': if (value !== undefined) box.borderBottomWidth = value as number; break;
        case 'borderLeftWidth': if (value !== undefined) box.borderLeftWidth = value as number; break;
        case 'borderStyle': if (value !== undefined) box.borderStyle = value as BoxBorderStyle; break;
        case 'borderColor': box.borderColor = value as string | undefined; break;
        case 'backgroundColor': box.backgroundColor = value as string | undefined; break;
        case 'backgroundOpacity': box.backgroundOpacity = value as number | undefined; break;
        case 'position': {
          if (value === undefined) break;
          const targetPosition = value as BoxPosition;
          if (box.position !== targetPosition) {
            box.convertPosition(targetPosition);
          }
          break;
        }
        case 'zIndex': box.zIndex = value === undefined ? 0 : Math.max(0, Math.min(value as number, Z_INDEX_MAX_LAYOUT)); break;
        case 'role': if (value !== undefined) box.role = value as BoxRole; break;
        case 'priority': if (value !== undefined) box.priority = value as number; break;
        default: break;
      }
    }
  }
};

/**
 * Apply a partial image style to the selected image boxes.
 *
 * @param selectedLayouts - Target box elements
 * @param partial - Partial image style to apply
 */
export const applyPopoverImageStyle = (
  selectedLayouts: readonly LayoutElement[],
  partial: PartialImageStyle,
): void => {
  const imageBoxes = selectedLayouts.filter(
    (l): l is LayoutBoxElement => l instanceof LayoutBoxElement && l.contentType === 'image',
  );
  if (imageBoxes.length < 1) return;
  const imageElements = imageBoxes
    .map((b) => b.items[0])
    .filter((item): item is LayoutImageElement => item != null && item.type === 'image');
  const pKeys = Object.keys(partial) as (keyof PartialImageStyle)[];
  for (let i = 0; i < imageElements.length; i++) {
    const el = imageElements[i]!;
    for (let j = 0; j < pKeys.length; j++) {
      const key = pKeys[j]!;
      const value = partial[key];
      if (value === undefined) continue;
      switch (key) {
        case 'objectFit': {
          el.objectFit = value as ImageObjectFit;
          break;
        }
        case 'overlapMode': el.overlapMode = value as OverlapMode; break;
        case 'x': el.x = value as number; break;
        case 'y': el.y = value as number; break;
        case 'width': el.width = value as number; break;
        case 'height': el.height = value as number; break;
        case 'overlapPadding': el.overlapPadding = value as OverlapPadding; break;
        default: break;
      }
    }
  }
};

// re-export for convenience
/**
 * 하단 툴바에 표시할 박스 위치/크기 정보.
 * - 단일 또는 다중 선택에서 값이 동일: 값 표시
 * - 다중 선택에서 값이 다름: undefined (비어 있음)
 * - mixedPosition: position이 섞인 경우 → 모든 필드 disabled
 */
export type BoxDimensions = {
  position: 'static' | 'absolute';
  x: number | undefined;
  y: number | undefined;
  w: number | undefined;
  h: number | undefined;
  pt: number | undefined;
  pr: number | undefined;
  pb: number | undefined;
  pl: number | undefined;
  mixedPosition: boolean;
} | undefined;

export { resolveParagraphsFromLayouts };

/**
 * 선택된 박스 배열에서 각 박스의 parentElement 체인을 따라 가장 가까운
 * `LayoutTableCellElement`를 찾아 반환한다. 중첩 테이블을 고려하여 각 박스마다
 * 독립적으로 탐색한다.
 *
 * @param layouts - 선택된 박스 요소 배열
 * @returns 중복 제거된 TD 요소 배열. 어떤 박스도 TD 내부에 없으면 빈 배열.
 */
export const resolveTdsFromLayouts = (
  layouts: readonly LayoutElement[],
): LayoutTableCellElement[] => {
  const tds: LayoutTableCellElement[] = [];
  const seen = new Set<LayoutTableCellElement>();
  for (const box of layouts) {
    let el: Element | null = box;
    while (el) {
      if (el instanceof LayoutTableCellElement) {
        if (!seen.has(el)) {
          seen.add(el);
          tds.push(el);
        }
        break;
      }
      el = el.parentElement;
    }
  }
  return tds;
};

/**
 * 선택된 TD 배열에서 공통으로 겹치는 셀 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태로 표시한다.
 *
 * @param tds - 선택된 TD 요소 배열
 * @returns 충돌 필드가 제거된 부분 TD 스타일. TD가 없으면 `undefined`.
 */
export const computeSelectionTdStyle = (
  tds: readonly LayoutTableCellElement[],
): PartialTdStyle | undefined => {
  if (tds.length < 1) return undefined;
  const first = tds[0]!;
  const diagonals = first.diagonals ?? [];
  const next: PartialTdStyle = {
    borderTopWidth: first.borderTopWidth ?? 0,
    borderTopColor: first.borderTopColor ?? undefined,
    borderTopStyle: first.borderTopStyle ?? 'solid',
    borderRightWidth: first.borderRightWidth ?? 0,
    borderRightColor: first.borderRightColor ?? undefined,
    borderRightStyle: first.borderRightStyle ?? 'solid',
    borderBottomWidth: first.borderBottomWidth ?? 0,
    borderBottomColor: first.borderBottomColor ?? undefined,
    borderBottomStyle: first.borderBottomStyle ?? 'solid',
    borderLeftWidth: first.borderLeftWidth ?? 0,
    borderLeftColor: first.borderLeftColor ?? undefined,
    borderLeftStyle: first.borderLeftStyle ?? 'solid',
    paddingTop: first.paddingTop,
    paddingRight: first.paddingRight,
    paddingBottom: first.paddingBottom,
    paddingLeft: first.paddingLeft,
    backgroundColor: first.backgroundColor ?? undefined,
    backgroundOpacity: first.backgroundOpacity ?? 1,
    diagonalWidth: first.diagonalWidth,
    diagonalColor: first.diagonalColor ?? undefined,
    diagonalTlBr: diagonals.includes('tl-br'),
    diagonalTrBl: diagonals.includes('tr-bl'),
  };

  for (let i = 1; i < tds.length; i++) {
    const td = tds[i]!;
    const tdDiagonals = td.diagonals ?? [];
    if (next.borderTopWidth !== (td.borderTopWidth ?? 0)) delete next.borderTopWidth;
    if (next.borderTopColor !== (td.borderTopColor ?? undefined)) delete next.borderTopColor;
    if (next.borderTopStyle !== (td.borderTopStyle ?? 'solid')) delete next.borderTopStyle;
    if (next.borderRightWidth !== (td.borderRightWidth ?? 0)) delete next.borderRightWidth;
    if (next.borderRightColor !== (td.borderRightColor ?? undefined)) delete next.borderRightColor;
    if (next.borderRightStyle !== (td.borderRightStyle ?? 'solid')) delete next.borderRightStyle;
    if (next.borderBottomWidth !== (td.borderBottomWidth ?? 0)) delete next.borderBottomWidth;
    if (next.borderBottomColor !== (td.borderBottomColor ?? undefined)) delete next.borderBottomColor;
    if (next.borderBottomStyle !== (td.borderBottomStyle ?? 'solid')) delete next.borderBottomStyle;
    if (next.borderLeftWidth !== (td.borderLeftWidth ?? 0)) delete next.borderLeftWidth;
    if (next.borderLeftColor !== (td.borderLeftColor ?? undefined)) delete next.borderLeftColor;
    if (next.borderLeftStyle !== (td.borderLeftStyle ?? 'solid')) delete next.borderLeftStyle;
    if (next.paddingTop !== td.paddingTop) delete next.paddingTop;
    if (next.paddingRight !== td.paddingRight) delete next.paddingRight;
    if (next.paddingBottom !== td.paddingBottom) delete next.paddingBottom;
    if (next.paddingLeft !== td.paddingLeft) delete next.paddingLeft;
    if (next.backgroundColor !== (td.backgroundColor ?? undefined)) delete next.backgroundColor;
    if (next.backgroundOpacity !== (td.backgroundOpacity ?? 1)) delete next.backgroundOpacity;
    if (next.diagonalTlBr !== tdDiagonals.includes('tl-br')) delete next.diagonalTlBr;
    if (next.diagonalTrBl !== tdDiagonals.includes('tr-bl')) delete next.diagonalTrBl;
    if (next.diagonalWidth !== td.diagonalWidth) delete next.diagonalWidth;
    if (next.diagonalColor !== (td.diagonalColor ?? undefined)) delete next.diagonalColor;
  }
  return next;
};

/**
 * 부분 TD 스타일을 선택된 TD 요소들에 적용한다.
 *
 * 사용자가 설정한 값을 TD 요소의 setter에 그대로 넘긴다. 드로잉 여부/시점은 TD 요소가
 * 스스로 결정한다(각 setter는 `isConnected`/`_refreshParentTableBorder`/`layout()`/
 * `_renderDiagonals()` 등을 내장). border 4면 color는 `borderColor` 하나로 통합 적용하고,
 * 대각선 토글(`diagonalTlBr`/`diagonalTrBl`)은 기존 `diagonals` 배열과 병합한다.
 *
 * @param tds - 적용 대상 TD 요소 배열
 * @param partial - 부분 TD 스타일
 * @returns 없음(void). setter 호출만 수행한다.
 * @throws TD setter가 예외를 던지면 전파한다.
 * @example
 * // 상단 border 너비 2px, 배경 빨강
 * applyPopoverTdStyle([td], { borderTopWidth: 2, backgroundColor: '#ff0000' });
 * // 각 면의 border 색을 개별 적용
 * applyPopoverTdStyle([td], { borderTopColor: '#000000' });
 * // tl-br 대각선 토글 on
 * applyPopoverTdStyle([td], { diagonalTlBr: true });
 */
export const applyPopoverTdStyle = (
  tds: readonly LayoutTableCellElement[],
  partial: PartialTdStyle,
): void => {
  if (tds.length < 1) return;

  for (const td of tds) {
    let pendingDiagonals: Set<'tl-br' | 'tr-bl'> | null = null;

    for (const key of Object.keys(partial) as (keyof PartialTdStyle)[]) {
      const value = partial[key];
      //if (value === undefined) continue;

      switch (key) {
        case 'borderTopWidth': td.borderTopWidth = value as number; break;
        case 'borderTopColor': td.borderTopColor = (value as string) || undefined; break;
        case 'borderTopStyle': td.borderTopStyle = value as BoxBorderStyle; break;
        case 'borderRightWidth': td.borderRightWidth = value as number; break;
        case 'borderRightColor': td.borderRightColor = (value as string) || undefined; break;
        case 'borderRightStyle': td.borderRightStyle = value as BoxBorderStyle; break;
        case 'borderBottomWidth': td.borderBottomWidth = value as number; break;
        case 'borderBottomColor': td.borderBottomColor = (value as string) || undefined; break;
        case 'borderBottomStyle': td.borderBottomStyle = value as BoxBorderStyle; break;
        case 'borderLeftWidth': td.borderLeftWidth = value as number; break;
        case 'borderLeftColor': td.borderLeftColor = (value as string) || undefined; break;
        case 'borderLeftStyle': td.borderLeftStyle = value as BoxBorderStyle; break;
        case 'paddingTop': td.paddingTop = value as number; break;
        case 'paddingRight': td.paddingRight = value as number; break;
        case 'paddingBottom': td.paddingBottom = value as number; break;
        case 'paddingLeft': td.paddingLeft = value as number; break;
        case 'backgroundColor': td.backgroundColor = (value as string) || undefined; break;
        case 'backgroundOpacity': td.backgroundOpacity = value as number; break;
        case 'diagonalWidth': td.diagonalWidth = value as number; break;
        case 'diagonalColor': {
          const diagColor = (value as string) || undefined;
          if (diagColor !== undefined) {
            td.diagonalColor = diagColor;
          }
          break;
        }
        case 'diagonalTlBr':
        case 'diagonalTrBl': {
          if (pendingDiagonals === null) {
            pendingDiagonals = new Set(td.diagonals ?? []);
          }
          if (key === 'diagonalTlBr') {
            if (value) pendingDiagonals.add('tl-br');
            else pendingDiagonals.delete('tl-br');
          } else {
            if (value) pendingDiagonals.add('tr-bl');
            else pendingDiagonals.delete('tr-bl');
          }
          break;
        }
        default: break;
      }
    }

    if (pendingDiagonals !== null) {
      td.diagonals = pendingDiagonals.size > 0
        ? Array.from(pendingDiagonals) as Array<'tl-br' | 'tr-bl'>
        : undefined;
    }
  }
};

/**
 * 선택된 레이아웃에서 박스 위치/크기 정보를 계산한다.
 *
 * - static: x/w = 단, y/h = 라인
 * - absolute: x/y/w/h = mm
 * - 다중 선택에서 position이 섞이면 mixedPosition = true
 * - 다중 선택에서 값이 다르면 해당 필드 = undefined
 *
 * @param layouts - 선택된 레이아웃 요소 배열
 * @returns 박스 위치/크기 정보. 박스가 없으면 undefined.
 */
export const computeBoxDimensions = (
  layouts: readonly LayoutElement[],
): BoxDimensions => {
  const boxes = layouts.filter((l): l is LayoutBoxElement => l instanceof LayoutBoxElement);
  if (boxes.length < 1) return undefined;
  const first = boxes[0]!;
  const firstPos = first.position ?? 'static';

  const allSamePosition = boxes.every((b) => (b.position ?? 'static') === firstPos);
  if (!allSamePosition) {
    return { position: firstPos, x: undefined, y: undefined, w: undefined, h: undefined, pt: undefined, pr: undefined, pb: undefined, pl: undefined, mixedPosition: true };
  }

  if (boxes.length === 1) {
    return {
      position: firstPos,
      x: first.left,
      y: first.top,
      w: first.width,
      h: first.height,
      pt: first.paddingTop ?? 0,
      pr: first.paddingRight ?? 0,
      pb: first.paddingBottom ?? 0,
      pl: first.paddingLeft ?? 0,
      mixedPosition: false,
    };
  }

  const xSet = new Set(boxes.map((b) => b.left));
  const ySet = new Set(boxes.map((b) => b.top));
  const wSet = new Set(boxes.map((b) => b.width));
  const hSet = new Set(boxes.map((b) => b.height));
  const ptSet = new Set(boxes.map((b) => b.paddingTop ?? 0));
  const prSet = new Set(boxes.map((b) => b.paddingRight ?? 0));
  const pbSet = new Set(boxes.map((b) => b.paddingBottom ?? 0));
  const plSet = new Set(boxes.map((b) => b.paddingLeft ?? 0));

  return {
    position: firstPos,
    x: xSet.size === 1 ? first.left : undefined,
    y: ySet.size === 1 ? first.top : undefined,
    w: wSet.size === 1 ? first.width : undefined,
    h: hSet.size === 1 ? first.height : undefined,
    pt: ptSet.size === 1 ? (first.paddingTop ?? 0) : undefined,
    pr: prSet.size === 1 ? (first.paddingRight ?? 0) : undefined,
    pb: pbSet.size === 1 ? (first.paddingBottom ?? 0) : undefined,
    pl: plSet.size === 1 ? (first.paddingLeft ?? 0) : undefined,
    mixedPosition: false,
  };
};
