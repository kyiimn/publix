import {
  genUUID,
  normalizeDocumentData,
  type DocumentData,
  type LayoutDocumentElement,
  type FrameData,
  type FrameRole,
  type FrameBorderStyle,
  type FramePosition,
  type TextFrameData,
  type TextData,
  type ImageData,
  type InsertMode,
  type EditModeState,
  type LayoutEditModeInput,
  type TableData,
  type TextStyle,
  type ParagraphStyle,
  type ImageObjectFit,
  type TextWrapMode,
  type LayoutElement,
} from 'layout-element/react';
import {
  LayoutTextFrameElement,
  LayoutFrameElement,
  LayoutPageElement,
  LayoutImageElement,
  LayoutTableCellElement,
  Z_INDEX_MAX_LAYOUT,
} from 'layout-element';
import {
  DEFAULT_COLUMN_SETTING,
  type ColumnSetting,
} from '@/components/editor/column-setting';
import { DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING, type TextStyleSetting, type ParagraphStyleSetting } from '@/components/editor/text-style';
import type { ToolbarMode } from '@/components/editor/editor-mode-toolbar';
import { normalizeTextWrapOffset, type PartialFrameStyle, type PartialImageStyle, type TextWrapOffset, type PartialTdStyle } from '@/components/editor/popover';
import { type LayoutEditorRole, PROTECTED_ROLES } from '@/components/editor/frame-role';

/**
 * 걸침 descriptor — layout-element dist 재빌드 전까지 앱 측에서 쓰는 로컬 뷰.
 * 엔진(`encodeSpanFromProperty`)과 동일 규칙: 0이면 소거, z>=1, static 풀폭 정규화.
 */
type CrossPageLike = {
  direction: 'next';
  destCount: number;
  destWidth?: number;
  destWidthMm?: number;
};
type FrameDataWithSpan = FrameData & { crossPage?: CrossPageLike };

/** 프로그레시브 표시 패스 활성 문서 크기(페이지 수) — 미만은 동기 경로(byte-identical). */
export const PROGRESSIVE_PAGE_THRESHOLD = 8;

/**
 * 문서 페이지 수에 따라 시분할 프로그레시브 표시 패스를 토글한다.
 *
 * 대형 문서의 초기 표시 패스를 페이지 청크로 나눠 메인 스레드 점유를 분산한다
 * (layout-element PERFORMANCE.md §11.4). 마운트 윈도우 밖 페이지는 펌프가
 * `isConnected`로 건너뛰므로 스프레드 가상화와 조합된다. `element.data` 전체
 * 재주입 직전에 호출해야 해당 주입의 표시 패스가 시분할된다.
 *
 * @param element - 문서 요소
 * @param data - 주입할 문서 데이터
 * @returns void
 * @throws 없음 — 세터는 자체 멱등 가드를 갖는다
 */
export const applyProgressiveRendering = (
  element: LayoutDocumentElement,
  data: DocumentData,
): void => {
  element.progressive = (data.pages?.length ?? 0) >= PROGRESSIVE_PAGE_THRESHOLD;
};

/**
 * ToolbarMode → EditManager 상태 매핑.
 * @param mode - 현재 툴바 모드
 * @param ctrlPressed - Ctrl 키 누름 여부
 *   - layout-edit 모드: reparent 모드 활성화
 *   - draw-* 모드: insert position (absolute vs static)
 * @returns EditManager에 적용할 insertMode, layoutEditMode, textEditMode, imageEditMode
 */
export const resolveEditState = (
  mode: ToolbarMode,  ctrlPressed: boolean,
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
    case 'draw-frame': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'frame', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-title': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-body': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text-frame', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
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
 * 2. `insertMode !== null` → `type`에 따라 `'draw-frame'`/`'draw-title'`/`'draw-body'`/`'draw-image'`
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
      case 'frame': return { mode: 'draw-frame', ctrlPressed };
      case 'text': return { mode: 'draw-title', ctrlPressed };
      case 'text-frame': return { mode: 'draw-body', ctrlPressed };
      case 'image': return { mode: 'draw-image', ctrlPressed };
      case 'table': return { mode: 'draw-table', ctrlPressed };
    }
  }
  if (state.layoutEditMode) {
    return { mode: 'layout-edit', ctrlPressed: state.layoutEditType === 'reparent' };
  }
  return { mode: 'select', ctrlPressed: undefined };
};

export const isFrameData = (child: FrameData[] | unknown): child is FrameData[] =>
  Array.isArray(child) && child.length > 0 && (child[0] as { type?: string }).type === 'frame';

export const isTableData = (child: unknown): child is TableData =>
  child != null && typeof child === 'object' && (child as { type?: string }).type === 'table';

export const setFrameLockDeep = (frame: FrameData, lock: boolean): FrameData => {
  const next: FrameData = { ...frame };
  if (lock) {
    next.lock = true;
  } else {
    delete next.lock;
  }
  if (isFrameData(next.children)) {
    next.children = next.children.map((child) => setFrameLockDeep(child, lock));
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
      children: cell.children.map((child) => setFrameLockDeep(child, lock)),
    })),
  })),
});

export const filterByRole = (children: FrameData[], role: FrameRole): FrameData[] =>
  children.filter((child) => child.role === role);

export const stripLocksDeep = (children: FrameData[]): FrameData[] =>
  children.map((child) => {
    const next: FrameData = { ...child };
    delete next.lock;
    if (isFrameData(next.children)) {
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

export const findFrameIdByRole = (children: FrameData[], role: FrameRole): string | null => {
  for (const child of children) {
    if (child.role === role && child.id) return child.id;
  }
  return null;
};

/**
 * 프레임 자식(단일 콘텐츠 노드)의 타입 좁히기.
 * `FrameData.children`은 `FrameData[]` (중첩 프레임) 또는 단일 콘텐츠
 * (`TextFrameData` | `TextData` | `ImageData`)이다.
 *
 * @param child - `FrameData.children` 필드 값
 * @returns 단일 콘텐츠 노드이면 true, 배열(중첩 프레임)이거나 없으면 false
 */
export const isSingleContent = (
  child: FrameData['children'],
): child is TextFrameData | TextData | ImageData =>
  child !== undefined && child !== null && !Array.isArray(child);

/**
 * PageData 트리 전체를 깊이 순회하며 `id`가 없는 모든 요소에
 * `genUUID()`로 자동 ID를 발번한다.
 *
 * 순회 대상:
 * - 루트 `PageData`
 * - 모든 `FrameData` (재귀적으로 `children: FrameData[]`를 따라 하향)
 * - 각 프레임의 단일 콘텐츠 자식(`TextFrameData` | `TextData` | `ImageData`)
 *
 * 이미 `id`가 있는 요소는 그대로 유지(멱등). 원본을 변경하지 않고
 * 얕은 복사를 반복해 새 트리를 반환한다.
 *
 * 레거시(단일 PageData — `children` 루트) 입력은 먼저 {@link normalizeDocumentData}로
 * 1원소 `pages` 배열로 래핑한다. 이 정규화를 하지 않으면 레거시 문서의 `children`
 * 이 `pages ?? []`에서 누락되어 프레임이 전부 사라진다(빈 지면). 편집기 진입점의
 * 단일 정규화 관문이다.
 *
 * @param data - ID가 누락될 수 있는 원본 문서 데이터 (레거시 또는 신형)
 * @returns 모든 요소에 `id`가 보장되고 `pages`가 정규화된 문서 데이터 (원본은 불변)
 *
 * @example
 * // API 응답처럼 일부 요소에만 id가 있는 경우
 * const raw: PageData = {
 *   width: 257, height: 370, columns: 6, gap: 3,
 *   paragraphStyle: {...}, textStyle: {...},
 *   children: [
 *     { type: 'frame', left: 0, top: 0, width: 6, height: 10,
 *       children: { type: 'text-frame', content: '...' } }, // frame/textFrame 둘 다 id 없음
 *   ],
 * };
 * const filled = ensureIdsDeep(raw);
 * // filled.id, filled.pages[0].children[0].id 모두 존재
 */
export const ensureIdsDeep = (data: DocumentData): DocumentData => {
  const normalized = normalizeDocumentData(data);
  const docId = normalized.id ?? genUUID();

  const ensureFrame = (frame: FrameData): FrameData => {
    const frameId = frame.id ?? genUUID();
    const children = frame.children;
    if (Array.isArray(children)) {
      return { ...frame, id: frameId, children: children.map(ensureFrame) };
    }
    if (isSingleContent(children)) {
      return { ...frame, id: frameId, children: ensureContent(children) };
    }
    return { ...frame, id: frameId };
  };

  const ensureContent = (node: TextFrameData | TextData | ImageData): typeof node => {
    const nodeId = node.id ?? genUUID();
    return { ...node, id: nodeId };
  };

  const pages = (normalized.pages ?? []).map((page) => {
    const pageId = page.id ?? genUUID();
    const children = Array.isArray(page.children) ? page.children.map(ensureFrame) : page.children;
    return { ...page, id: pageId, children };
  });
  return { ...normalized, id: docId, pages };
};

/**
 * 역할(role)에 따라 문서 데이터의 접근 권한을 설정한다.
 *
 * 다중 페이지 문서를 그대로 유지한다 — 각 페이지의 children에 role 정책을
 * 페이지 단위로 적용하고, `pages` 배열 길이와 순서는 원본 그대로 반환한다.
 * (DTP 확장 시 하나의 문서 파일이 여러 페이지를 담당하므로, 편집 모듈은
 * 페이지 수에 관계없이 동일하게 동작해야 한다.)
 *
 * - `'layout'` / `'template'`: 보호된 역할(ad, header)의 프레임만 잠금, 나머지는 잠금 해제
 * - `'header'`: 각 페이지에서 header 역할의 프레임만 표시하고 잠금 해제
 * - `'ad'`: 각 페이지에서 ad 역할의 프레임만 표시하고 잠금 해제
 * - `'viewer'`: 모든 프레임를 잠금 (읽기 전용)
 *
 * @param data - 원본 문서 데이터
 * @param role - 편집기 역할
 * @returns 역할이 적용된 문서 데이터 (페이지 수·순서 보존)
 *
 * @example
 * // 3페이지 문서를 지면편집(role='layout')으로 열면 페이지 3개 모두 유지된다
 * const applied = applyRoleToDocumentData(threePageDoc, 'layout');
 * // applied.pages.length === 3
 *
 * // header 모드: 각 페이지에서 header 프레임만 남는다
 * applyRoleToDocumentData(doc, 'header');
 */
export const applyRoleToDocumentData = (data: DocumentData, role: LayoutEditorRole): DocumentData => {
  const docId = data.id ?? genUUID();
  const applyToChildren = (children: FrameData[]): FrameData[] => {
    if (role === 'viewer') {
      return children.map((child) => setFrameLockDeep(child, true));
    }
    if (role === 'layout' || role === 'template') {
      return children.map((child) =>
        child.role && PROTECTED_ROLES.has(child.role)
          ? setFrameLockDeep(child, true)
          : setFrameLockDeep(child, false),
      );
    }
    if (role === 'header') {
      return filterByRole(children, 'header').map((child) => setFrameLockDeep(child, false));
    }
    return filterByRole(children, 'ad').map((child) => setFrameLockDeep(child, false));
  };
  const pages = (data.pages ?? []).map((page) => ({
    ...page,
    children: applyToChildren(Array.isArray(page.children) ? page.children : []),
  }));
  return {
    ...data,
    id: docId,
    pages,
  };
};

/**
 * role 기준 편집 루트로 삼을 요소 id를 문서에서 찾는다.
 *
 * `'header'`/`'ad'` role은 해당 role의 프레임을 편집 루트로 사용한다.
 * 다중 페이지 문서에서는 role 프레임이 어느 페이지에 있든 찾도록 전체
 * 페이지를 순서대로 탐색한다 (첫 매치 우선). 그 외 role은 문서 자체를
 * 편집 루트로 사용한다.
 *
 * @param data - 문서 데이터
 * @param role - 편집기 역할
 * @returns 편집 루트 요소 id. role 프레임이 없으면 문서 id (없으면 null)
 *
 * @example
 * // 2페이지 문서에서 header 프레임이 2페이지에 있어도 찾는다
 * resolveEditableRootId(twoPageDoc, 'header');
 * // → 'frame-header-1'
 *
 * // layout role은 문서 루트
 * resolveEditableRootId(doc, 'layout'); // → doc.id
 */
export const resolveEditableRootId = (data: DocumentData, role: LayoutEditorRole): string | null => {
  if (role === 'header' || role === 'ad') {
    const frameRole: FrameRole = role === 'header' ? 'header' : 'ad';
    for (const page of data.pages ?? []) {
      const children = Array.isArray(page.children) ? page.children : [];
      const found = findFrameIdByRole(children, frameRole);
      if (found) return found;
    }
    return data.id ?? null;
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
 * `inheritStyle + textFrame.textStyle`만 병합하면 인라인 오버라이드가 무시되어
 * TextStyleDialog/패널에 문단 기본값이 표시된다. 엔진의
 * `getCommonStyleInRange(0, totalChars)`는 문단 전체 범위의 런 단위 공통값
 * (인라인 오버라이드 반영, 상이 필드는 생략)을 반환하므로 이를 우선 사용한다.
 *
 * @param textFrame - 단락 요소. 엔진(model)이 없으면 기존 병합 경로로 폴백한다.
 * @returns 인라인 오버라이드가 반영된 유효 텍스트 스타일
 */
export const mergeTextStyle = (textFrame: LayoutTextFrameElement): TextStyle => {
  const model = textFrame.model;
  if (model) {
    return model.getCommonStyleInRange(0, model.plainText.length);
  }
  const sourceTextStyle = textFrame.textStyle ?? {};
  const filtered: TextStyle = Object.fromEntries(
    Object.entries(sourceTextStyle).filter(([, value]) => value !== undefined),
  );
  return Object.assign({ ...textFrame.inheritStyle ?? {} }, filtered);
};

export const mergeParagraphStyle = (textFrame: LayoutTextFrameElement): ParagraphStyle => {
  const sourceParagraphStyle = textFrame.paragraphStyle ?? {};
  const filtered: ParagraphStyle = Object.fromEntries(
    Object.entries(sourceParagraphStyle).filter(([, value]) => value !== undefined),
  );
  return Object.assign({ ...textFrame.inheritStyle ?? {} }, filtered);
};

/**
 * 여러 단락에서 공통으로 겹치는 텍스트 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 *
 * 비교 필드는 `TEXT_INLINE_STYLE_FIELDS`(엔진 인라인 14종)다 — indent는
 * ParagraphStyle 소속이므로 recomputeSelectionParagraphStyle이 감지한다.
 *
 * @param textFrames - 선택된 단락 요소 배열 (빈 배열이면 빈 TextStyle 반환)
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 TextStyle
 */
const SELECTION_TEXT_STYLE_FIELDS = [
  'color',
  'fontFamily',
  'fontWeight',
  'fontSize',
  'fontStyle',
  'underline',
  'underlineColor',
  'breakline',
  'breaklineColor',
  'outline',
  'outlineColor',
  'letterSpacing',
  'widthRatio',
  'spaceRatio',
] as const;

export const recomputeSelectionTextStyle = (textFrames: LayoutTextFrameElement[]): TextStyle => {
  if (textFrames.length === 0) return {};
  const selectionTextStyle = mergeTextStyle(textFrames[0]!);
  for (let i = 1; i < textFrames.length; i++) {
    const layoutTextStyle = mergeTextStyle(textFrames[i]!);
    for (const field of SELECTION_TEXT_STYLE_FIELDS) {
      if (selectionTextStyle[field] !== layoutTextStyle[field]) {
        delete selectionTextStyle[field];
      }
    }
  }
  return selectionTextStyle;
};

/**
 * 여러 단락에서 공통으로 겹치는 단락 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 * @param textFrames - 선택된 단락 요소 배열 (빈 배열이면 빈 ParagraphStyle 반환)
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 ParagraphStyle
 */
export const recomputeSelectionParagraphStyle = (textFrames: LayoutTextFrameElement[]): ParagraphStyle => {
  if (textFrames.length === 0) return {};
  const selectionParagraphStyle = mergeParagraphStyle(textFrames[0]!);
  for (let i = 1; i < textFrames.length; i++) {
    const layoutParagraphStyle = mergeParagraphStyle(textFrames[i]!);
    if (selectionParagraphStyle.lineGap !== layoutParagraphStyle.lineGap) delete selectionParagraphStyle.lineGap;
    if (selectionParagraphStyle.indent !== layoutParagraphStyle.indent) delete selectionParagraphStyle.indent;
    if (selectionParagraphStyle.textAlign !== layoutParagraphStyle.textAlign) delete selectionParagraphStyle.textAlign;
    if (selectionParagraphStyle.verticalAlign !== layoutParagraphStyle.verticalAlign) delete selectionParagraphStyle.verticalAlign;
  }
  return selectionParagraphStyle;
};

/**
 * 여러 단락에서 공통으로 겹치는 단 설정을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거/초기화하여 "혼합" 상태를 표현한다.
 * @param textFrames - 선택된 단락 요소 배열
 * @returns 단 설정과 편집 가능 너비
 */
export const recomputeSelectionColumnSetting = (
  textFrames: LayoutTextFrameElement[],
): { setting: ColumnSetting; editableWidth: number } => {
  const firstExtract = extractColumnSettingFromTextFrame(textFrames[0]!, 0);
  let setting = firstExtract.setting;
  let editableWidth = firstExtract.editableWidth;
  for (let i = 1; i < textFrames.length; i++) {
    const extract = extractColumnSettingFromTextFrame(textFrames[i]!, 0);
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
 * buildSelectionKey([frameA]) // 'id-a:5'
 * // 상단 툴바에서 z-index를 5 → 7로 변경
 * buildSelectionKey([frameA]) // 'id-a:7' (키가 변경되어 Popover 동기화 트리거)
 */
export const buildSelectionKey = (layouts: readonly LayoutElement[]): string => {
  if (layouts.length === 0) return '';
  return layouts.map((l) => {
    const z = l instanceof LayoutFrameElement ? l.zIndex : 0;
    return `${l.id}:${z}`;
  }).sort().join('|');
};

/**
 * Convert a textFrame's `column`/`gap` fields into a {@link ColumnSetting}.
 * `column: undefined` (inheriting parent grid) resolves to a single column
 * spanning the textFrame's full width.
 * @param textFrame - Selected textFrame element
 * @param fallbackWidth - Editable width (mm) used when column widths must be derived
 * @returns ColumnSetting and the editable width used to compute it
 */
export const extractColumnSettingFromTextFrame = (
  textFrame: LayoutTextFrameElement,
  fallbackWidth: number,
): { setting: ColumnSetting; editableWidth: number } => {
  const model = textFrame.model;
  const editableWidth = textFrame.absWidth > 0 ? textFrame.absWidth : fallbackWidth;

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
 * Compute selection-derived frame style for the selected frames.
 * `undefined` when no frame is selected (popover disabled).
 * When multiple frames with differing values are selected,
 * conflicting fields resolve to `undefined` (mixed display).
 *
 * @param layouts - Selected frame element array
 * @returns Partial frame style with conflicting fields removed
 */
export const computeSelectionFrameStyle = (layouts: readonly LayoutElement[]): PartialFrameStyle | undefined => {
  const frames = layouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
  if (frames.length < 1) return undefined;
  const first = frames[0]!;
  const next: PartialFrameStyle = {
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
    rotation: first.rotation ?? 0,
  };

  const firstSpan = (first.data as unknown as FrameDataWithSpan).crossPage;
  next.crossPageCount = firstSpan?.destCount ?? 0;
  next.crossPageDestWidth = firstSpan?.destWidth ?? 1;
  next.crossPageDestWidthMm = firstSpan?.destWidthMm ?? 1;

  for (let i = 1; i < frames.length; i++) {
    const b = frames[i]!;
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
    if (next.rotation !== (b.rotation ?? 0)) delete next.rotation;
    const bSpan = (b.data as unknown as FrameDataWithSpan).crossPage;
    if (next.crossPageCount !== (bSpan?.destCount ?? 0)) delete next.crossPageCount;
    if (next.crossPageDestWidth !== (bSpan?.destWidth ?? 1)) delete next.crossPageDestWidth;
    if (next.crossPageDestWidthMm !== (bSpan?.destWidthMm ?? 1)) delete next.crossPageDestWidthMm;
  }
  return next;
};

/**
 * Compute selection-derived image style for the selected image frames.
 * `undefined` when no image frame is selected (popover disabled).
 *
 * @param layouts - Selected frame element array
 * @returns Partial image style with conflicting fields removed
 */
export const computeSelectionImageStyle = (layouts: readonly LayoutElement[]): PartialImageStyle | undefined => {
  const imageFramees = layouts.filter(
    (l): l is LayoutFrameElement => l instanceof LayoutFrameElement && l.contentType === 'image',
  );
  if (imageFramees.length < 1) return undefined;
  const imageElements = imageFramees
    .map((b) => b.items[0])
    .filter((item): item is LayoutImageElement => item != null && item.type === 'image');
  if (imageElements.length < 1) return undefined;
  const first = imageElements[0]!;
  const firstFrame = imageFramees[0]!;
  const firstTextWrapOffset = first.textWrapOffset;
  const firstNormPadding = normalizeTextWrapOffset(firstTextWrapOffset);
  const isObjectFitNone = first.objectFit === 'none';
  const next: PartialImageStyle = {
    objectFit: first.objectFit,
    x: isObjectFitNone ? (first.x ?? 0) : first.x,
    y: isObjectFitNone ? (first.y ?? 0) : first.y,
    width: isObjectFitNone ? (first.width ?? firstFrame.absWidth) : first.width,
    height: isObjectFitNone ? (first.height ?? firstFrame.absHeight) : first.height,
    textWrapMode: first.textWrapMode,
    textWrapOffset: firstNormPadding,
  };

  for (let i = 1; i < imageElements.length; i++) {
    const el = imageElements[i]!;
    const frame = imageFramees[i]!;
    const elIsNone = el.objectFit === 'none';
    if (next.objectFit !== el.objectFit) delete next.objectFit;
    if (next.textWrapMode !== el.textWrapMode) delete next.textWrapMode;
    const elX = elIsNone ? (el.x ?? 0) : el.x;
    const elY = elIsNone ? (el.y ?? 0) : el.y;
    const elW = elIsNone ? (el.width ?? frame.absWidth) : el.width;
    const elH = elIsNone ? (el.height ?? frame.absHeight) : el.height;
    if (next.x !== elX) delete next.x;
    if (next.y !== elY) delete next.y;
    if (next.width !== elW) delete next.width;
    if (next.height !== elH) delete next.height;
    const elNormPadding = normalizeTextWrapOffset(el.textWrapOffset);
    if (next.textWrapOffset != null) {
      const cur = next.textWrapOffset;
      const allSidesMatch = cur.top === elNormPadding.top
        && cur.right === elNormPadding.right
        && cur.bottom === elNormPadding.bottom
        && cur.left === elNormPadding.left;
      if (!allSidesMatch) {
        delete next.textWrapOffset;
      }
    }
  }
  return next;
};

/**
 * lockup 선택을 하나의 z 유닛으로 재정렬한다.
 *
 * 멤버 전원에 동일한 새 z를 부여하고, bring-forward/send-backward에서는 인접
 * 유닛의 모든 멤버 z를 현재 z로 스왑한다. lock/예약 z 유닛은 비교에서 제외한다.
 *
 * @param frames - lockup 멤버 프레임 (전원 선택)
 * @param order - z-index 변경 방향
 * @returns void
 * @throws 없음
 */
const applyLockupZIndexOrderChange = (
  frames: readonly LayoutFrameElement[],
  order: 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back',
): void => {
  const parent = frames[0]?.parentElement;
  if (!parent) return;

  const currentZ = frames[0]!.zIndex;
  const unitIds = new Set(frames.map(frame => frame.id));
  const siblings = (parent instanceof LayoutPageElement
    ? parent.items
    : parent.items.filter((c): c is LayoutFrameElement => c instanceof LayoutFrameElement)
  ).filter(c => !unitIds.has(c.id) && !c.lock && (c.zIndex ?? 0) < Z_INDEX_MAX_LAYOUT);

  const higher = siblings
    .map(s => s.zIndex)
    .filter(z => z > currentZ)
    .sort((a, b) => a - b);
  const lower = siblings
    .map(s => s.zIndex)
    .filter(z => z < currentZ)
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
        for (const sibling of siblings) {
          if (sibling.zIndex === targetZ) sibling.zIndex = currentZ;
        }
        newZ = targetZ;
      }
      break;
    }
    case 'send-backward': {
      if (lower.length > 0) {
        const targetZ = lower[0]!;
        for (const sibling of siblings) {
          if (sibling.zIndex === targetZ) sibling.zIndex = currentZ;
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

  const clamped = Math.max(0, Math.min(newZ, Z_INDEX_MAX_LAYOUT));
  for (const frame of frames) frame.zIndex = clamped;
};

/**
 * 선택된 프레임의 z-index를 형제 프레임들의 z-index 분포를 기준으로 변경한다.
 * 단순 ±1이 아니라 실제 형제 프레임의 z-index 값을 기준으로 순서를 결정한다.
 * 레이아웃 z-index는 0 ~ Z_INDEX_MAX_LAYOUT(90000) 범위로 클램핑한다.
 *
 * ⚠️ 비교 대상 제외 규칙 (RULES.md#z-index 참조) — 이 필터를 제거하지 마세요:
 * - `lock === true`인 요소 제외 — 잠긴 프레임는 순서 계산에 참여하지 않는다.
 * - `zIndex >= Z_INDEX_MAX_LAYOUT`(90000)인 요소 제외 — 예약 영역(role 고정 z-index 91000/91001, UI 핸들 등)이다.
 * 제거하면 잠긴 요소의 순서가 바뀌거나 z-index가 90000을 초과하는 버그가 발생한다.
 *
 * @param selectedLayouts - 선택된 프레임 배열
 * @param order - z-index 변경 방향
 * @returns void
 * @example
 * // lock된 프레임(z=5)와 예약 z-index 프레임(z=91000)가 있고, 선택 프레임 z=3일 때
 * applyZIndexOrderChange(selectedLayouts, 'bring-to-front'); // 비교 대상에서 lock/예약 제외 → 선택 프레임만 남아 z 유지
 */
export const applyZIndexOrderChange = (
  selectedLayouts: readonly LayoutElement[],
  order: 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back',
): void => {
  const frames = selectedLayouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
  if (frames.length < 1) return;

  const lockupIdOf = (frame: LayoutFrameElement): string | undefined =>
    (frame as LayoutFrameElement & { lockupId?: string }).lockupId;
  // 선택 집합에 lockup 멤버가 하나라도 있으면 lockup 유닛 규칙만 허용한다.
  // 첫 프레임이 일반 프레임인 혼합 선택이나 여러 lockup 선택도 개별 z 변경으로
  // 불변식을 깨므로 전부 무연산 처리한다.
  const selectedLockupIds = new Set<string>();
  for (const frame of frames) {
    const id = lockupIdOf(frame);
    if (id) selectedLockupIds.add(id);
  }
  if (selectedLockupIds.size > 0) {
    if (selectedLockupIds.size !== 1) return;
    const lockupId = [...selectedLockupIds][0]!;
    if (!frames.every(frame => lockupIdOf(frame) === lockupId)) return;
    const parent = frames[0]!.parentElement;
    const siblingMembers = parent
      ? Array.from(parent.children).filter(
        (child): child is LayoutFrameElement =>
          child instanceof LayoutFrameElement && lockupIdOf(child) === lockupId,
      )
      : [];
    if (siblingMembers.length !== frames.length || frames.length < 2) return;
    applyLockupZIndexOrderChange(frames, order);
    return;
  }

  for (const frame of frames) {
    const parent = frame.parentElement;
    if (!parent) continue;

    const siblings = (parent instanceof LayoutPageElement
      ? parent.items
      : parent.items.filter((c): c is LayoutFrameElement => c instanceof LayoutFrameElement)
    ).filter((c) => c !== frame && !c.lock && (c.zIndex ?? 0) < Z_INDEX_MAX_LAYOUT);
    const currentZ = frame.zIndex;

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
          for (const targetFrame of siblings.filter((s) => s.zIndex === targetZ)) {
            targetFrame.zIndex = currentZ;
          }
          newZ = targetZ;
        }
        break;
      }
      case 'send-backward': {
        if (lower.length > 0) {
          const targetZ = lower[0]!;
          for (const targetFrame of siblings.filter((s) => s.zIndex === targetZ)) {
            targetFrame.zIndex = currentZ;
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

    frame.zIndex = Math.max(0, Math.min(newZ, Z_INDEX_MAX_LAYOUT));
  }
};

/**
 * Apply a column setting to the selected textFrame layouts.
 *
 * @param textFrameLayouts - Target textFrame elements
 * @param setting - Column setting to apply
 */
export const applyPopoverColumnSetting = (
  textFrameLayouts: readonly LayoutTextFrameElement[],
  setting: ColumnSetting,
): void => {
  const columnValue: number[] = setting.columnWidths;
  const gapValue: number | number[] = setting.gap;
  for (let i = 0; i < textFrameLayouts.length; i++) {
    textFrameLayouts[i]!.column = columnValue;
    textFrameLayouts[i]!.gap = gapValue;
  }
};

/**
 * Apply a partial frame style to the selected frame elements.
 *
 * @param selectedLayouts - Target frame elements
 * @param partial - Partial frame style to apply
 */
const applyCrossPagePatch = (
  frames: readonly LayoutFrameElement[],
  partial: PartialFrameStyle,
): boolean => {
  const wantsCount = partial.crossPageCount !== undefined;
  const wantsDestWidth = partial.crossPageDestWidth !== undefined;
  const wantsDestWidthMm = partial.crossPageDestWidthMm !== undefined;
  if (!wantsCount && !wantsDestWidth && !wantsDestWidthMm) return false;
  let applied = false;
  let host: { layout?: () => void } | null = null;
  for (const frame of frames) {
    if (!(frame.parentElement instanceof LayoutPageElement)) continue;
    const doc = frame.closest('x-layout-document') as unknown as
      { crossPageSpan?: boolean; layout?: () => void } | null;
    if (doc?.crossPageSpan !== true) continue;
    host = doc;
    const data = frame.data as unknown as FrameDataWithSpan;
    // position 전환 시 convertPosition이 descriptor의 폭 필드(destWidth ↔ destWidthMm)를
    // 이미 환산했다. 이때 partial의 반대쪽 필드는 병합 스타일의 기본값(?? 1)이므로,
    // 이를 우선하면 환산 결과를 덮어쓴다. position 전환은 환산된 data.crossPage를 따른다.
    const positionChanged = partial.position !== undefined;
    // 건넌 단/폭만 변경할 때(crossPageCount undefined)는 기존 destCount를 유지한다.
    const currentCount = data.crossPage?.destCount ?? 0;
    const count = wantsCount
      ? (Number.isFinite(partial.crossPageCount) ? Math.max(0, Math.floor(partial.crossPageCount ?? 0)) : 0)
      : currentCount;
    let next: FrameDataWithSpan;
    if (count <= 0) {
      const { crossPage: _removed, ...rest } = data;
      next = rest;
    } else {
      const base: FrameDataWithSpan = { ...data, zIndex: Math.max(1, frame.zIndex) };
      if ((partial.position ?? data.position ?? 'static') === 'absolute') {
        const destWidthMm = Math.max(1, positionChanged
          ? (data.crossPage?.destWidthMm ?? 1)
          : (partial.crossPageDestWidthMm ?? data.crossPage?.destWidthMm ?? 1));
        next = { ...base, crossPage: { direction: 'next', destCount: count, destWidthMm } };
      } else {
        const grid = frame.parentModel;
        if (grid) base.width = Math.max(1, grid.columnCount - base.left);
        const destWidth = Math.max(1, Math.floor(positionChanged
          ? (data.crossPage?.destWidth ?? 1)
          : (partial.crossPageDestWidth ?? data.crossPage?.destWidth ?? 1)));
        next = { ...base, crossPage: { direction: 'next', destCount: count, destWidth } };
      }
    }
    frame.data = next as FrameData;
    applied = true;
  }
  if (applied && host) host.layout?.();
  return applied;
};

export const applyPopoverFrameStyle = (
  selectedLayouts: readonly LayoutElement[],
  partial: PartialFrameStyle,
): void => {
  const frames = selectedLayouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
  if (frames.length < 1) return;
  const pKey = Object.keys(partial) as (keyof PartialFrameStyle)[];
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    for (let j = 0; j < pKey.length; j++) {
      const key = pKey[j]!;
      const value = partial[key];
      switch (key) {
        case 'paddingTop': if (value !== undefined) frame.paddingTop = value as number; break;
        case 'paddingRight': if (value !== undefined) frame.paddingRight = value as number; break;
        case 'paddingBottom': if (value !== undefined) frame.paddingBottom = value as number; break;
        case 'paddingLeft': if (value !== undefined) frame.paddingLeft = value as number; break;
        case 'borderTopWidth': if (value !== undefined) frame.borderTopWidth = value as number; break;
        case 'borderRightWidth': if (value !== undefined) frame.borderRightWidth = value as number; break;
        case 'borderBottomWidth': if (value !== undefined) frame.borderBottomWidth = value as number; break;
        case 'borderLeftWidth': if (value !== undefined) frame.borderLeftWidth = value as number; break;
        case 'borderStyle': if (value !== undefined) frame.borderStyle = value as FrameBorderStyle; break;
        case 'borderColor': frame.borderColor = value as string | undefined; break;
        case 'backgroundColor': frame.backgroundColor = value as string | undefined; break;
        case 'backgroundOpacity': frame.backgroundOpacity = value as number | undefined; break;
        case 'position': {
          if (value === undefined) break;
          const targetPosition = value as FramePosition;
          if (frame.position !== targetPosition) {
            frame.convertPosition(targetPosition);
          }
          break;
        }
        case 'zIndex': frame.zIndex = value === undefined ? 0 : Math.max(0, Math.min(value as number, Z_INDEX_MAX_LAYOUT)); break;
        case 'role': if (value !== undefined) frame.role = value as FrameRole; break;
        case 'priority': if (value !== undefined) frame.priority = value as number; break;
        case 'rotation': if (value !== undefined) frame.rotation = value as number; break;
        default: break;
      }
    }
  }
  applyCrossPagePatch(frames, partial);
};

/**
 * Apply a partial image style to the selected image frames.
 *
 * @param selectedLayouts - Target frame elements
 * @param partial - Partial image style to apply
 */
export const applyPopoverImageStyle = (
  selectedLayouts: readonly LayoutElement[],
  partial: PartialImageStyle,
): void => {
  const imageFramees = selectedLayouts.filter(
    (l): l is LayoutFrameElement => l instanceof LayoutFrameElement && l.contentType === 'image',
  );
  if (imageFramees.length < 1) return;
  const imageElements = imageFramees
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
        case 'textWrapMode': el.textWrapMode = value as TextWrapMode; break;
        case 'x': el.x = value as number; break;
        case 'y': el.y = value as number; break;
        case 'width': el.width = value as number; break;
        case 'height': el.height = value as number; break;
        case 'textWrapOffset': el.textWrapOffset = value as TextWrapOffset; break;
        default: break;
      }
    }
  }
};

// re-export for convenience
/**
 * 하단 툴바에 표시할 프레임 위치/크기 정보.
 * - 단일 또는 다중 선택에서 값이 동일: 값 표시
 * - 다중 선택에서 값이 다름: undefined (비어 있음)
 * - mixedPosition: position이 섞인 경우 → 모든 필드 disabled
 */
export type FrameDimensions = {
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

/**
 * 선택된 프레임 배열에서 각 프레임의 parentElement 체인을 따라 가장 가까운
 * `LayoutTableCellElement`를 찾아 반환한다. 중첩 테이블을 고려하여 각 프레임마다
 * 독립적으로 탐색한다.
 *
 * @param layouts - 선택된 프레임 요소 배열
 * @returns 중복 제거된 TD 요소 배열. 어떤 프레임도 TD 내부에 없으면 빈 배열.
 */
export const resolveTdsFromLayouts = (
  layouts: readonly LayoutElement[],
): LayoutTableCellElement[] => {
  const tds: LayoutTableCellElement[] = [];
  const seen = new Set<LayoutTableCellElement>();
  for (const frame of layouts) {
    let el: Element | null = frame;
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
        case 'borderTopStyle': td.borderTopStyle = value as FrameBorderStyle; break;
        case 'borderRightWidth': td.borderRightWidth = value as number; break;
        case 'borderRightColor': td.borderRightColor = (value as string) || undefined; break;
        case 'borderRightStyle': td.borderRightStyle = value as FrameBorderStyle; break;
        case 'borderBottomWidth': td.borderBottomWidth = value as number; break;
        case 'borderBottomColor': td.borderBottomColor = (value as string) || undefined; break;
        case 'borderBottomStyle': td.borderBottomStyle = value as FrameBorderStyle; break;
        case 'borderLeftWidth': td.borderLeftWidth = value as number; break;
        case 'borderLeftColor': td.borderLeftColor = (value as string) || undefined; break;
        case 'borderLeftStyle': td.borderLeftStyle = value as FrameBorderStyle; break;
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
 * 속성 패널의 단 수 — 걸침 정적 프레임은 총단수(소유 잔여 + 체인 면 단수,
 * 해석기 파생 필드)다. 소유 면 쪽 `width`만 표시하면 프레임이 두 면에 걸쳤을
 * 때 원래 단수에서 건넌 단 수만큼 모자라 보인다(B-26). 비걸침 정적은
 * `width` 그 자체, 절대(mm)는 선언 `width` 폴백.
 */
const spanDisplayColumns = (frame: LayoutFrameElement): number =>
  frame.engine?.crossPageSpan?.totalColumns ?? frame.width;

/**
 * 선택된 레이아웃에서 프레임 위치/크기 정보를 계산한다.
 *
 * - static: x/w = 단, y/h = 라인 — 걸침 프레임의 w는 총단수
 * - absolute: x/y/w/h = mm
 * - 다중 선택에서 position이 섞이면 mixedPosition = true
 * - 다중 선택에서 값이 다르면 해당 필드 = undefined
 *
 * @param layouts - 선택된 레이아웃 요소 배열
 * @returns 프레임 위치/크기 정보. 프레임가 없으면 undefined.
 */
export const computeFrameDimensions = (
  layouts: readonly LayoutElement[],
): FrameDimensions => {
  const frames = layouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
  if (frames.length < 1) return undefined;
  const first = frames[0]!;
  const firstPos = first.position ?? 'static';

  const allSamePosition = frames.every((b) => (b.position ?? 'static') === firstPos);
  if (!allSamePosition) {
    return { position: firstPos, x: undefined, y: undefined, w: undefined, h: undefined, pt: undefined, pr: undefined, pb: undefined, pl: undefined, mixedPosition: true };
  }

  if (frames.length === 1) {
    return {
      position: firstPos,
      x: first.left,
      y: first.top,
      w: spanDisplayColumns(first),
      h: first.height,
      pt: first.paddingTop ?? 0,
      pr: first.paddingRight ?? 0,
      pb: first.paddingBottom ?? 0,
      pl: first.paddingLeft ?? 0,
      mixedPosition: false,
    };
  }

  const xSet = new Set(frames.map((b) => b.left));
  const ySet = new Set(frames.map((b) => b.top));
  const wSet = new Set(frames.map((b) => spanDisplayColumns(b)));
  const hSet = new Set(frames.map((b) => b.height));
  const ptSet = new Set(frames.map((b) => b.paddingTop ?? 0));
  const prSet = new Set(frames.map((b) => b.paddingRight ?? 0));
  const pbSet = new Set(frames.map((b) => b.paddingBottom ?? 0));
  const plSet = new Set(frames.map((b) => b.paddingLeft ?? 0));

  return {
    position: firstPos,
    x: xSet.size === 1 ? first.left : undefined,
    y: ySet.size === 1 ? first.top : undefined,
    w: wSet.size === 1 ? spanDisplayColumns(first) : undefined,
    h: hSet.size === 1 ? first.height : undefined,
    pt: ptSet.size === 1 ? (first.paddingTop ?? 0) : undefined,
    pr: prSet.size === 1 ? (first.paddingRight ?? 0) : undefined,
    pb: pbSet.size === 1 ? (first.paddingBottom ?? 0) : undefined,
    pl: plSet.size === 1 ? (first.paddingLeft ?? 0) : undefined,
    mixedPosition: false,
  };
};
