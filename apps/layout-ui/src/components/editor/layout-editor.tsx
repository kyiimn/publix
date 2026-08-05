import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { LayoutDocument, LayoutProvider, genUUID, EditManager } from 'layout-element/react';
import { LayoutDocumentElement } from 'layout-element';
import { LayoutParagraphElement } from 'layout-element';
import { LayoutBoxElement } from 'layout-element';
import type { LayoutImageElement } from 'layout-element';
import type { DocumentData, InheritStyle } from 'layout-element/react';
import type { BoxData, BoxRole, BoxBorderStyle, BoxPosition, ParagraphData, TextData, ImageData } from 'layout-element/react';
import type { InsertMode, EditManagerEvent, LayoutEditModeInput, EditModeState } from 'layout-element/react';
import type { PlaceGunItem } from 'layout-element/react';
import type { TextStyle, ParagraphStyle, ImageObjectFit } from 'layout-element/react';
import { ColorRegistry, FontLoader, Z_INDEX_MAX_LAYOUT } from 'layout-element';
import { createLogger } from '@paper-gen/core';
import { DocumentSettingDialog } from '@/components/editor/document-setting-dialog';
import { DEFAULT_COLUMN_SETTING, type ColumnSetting, resolveParagraphFromLayout, resolveParagraphsFromLayouts } from '@/components/editor/column-setting';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style';
import {
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
} from '@/components/editor/text-style';
import { EditorSidebar } from '@/components/editor/editor-sidebar';
import { ZoomBar, type ZoomMode, ZOOM_SLIDER_MIN, ZOOM_SLIDER_MAX, ZOOM_WHEEL_STEP } from '@/components/editor/zoom-bar';
import { PlaceGunPanel } from '@/components/editor/place-gun-panel';
import { EditorToolbar, type ActivePopover } from '@/components/editor/editor-toolbar';
import { EditManagerProvider } from '@/contexts/edit-manager-context';
import { EditorModeToolbar, type ToolbarMode } from '@/components/editor/editor-mode-toolbar';
import { useEditorHistory } from '@/hooks/editor/use-editor-history';
import type { ZIndexOrder } from '@/components/editor/editor-toolbar';
import { type PartialBoxStyle } from '@/components/editor/box-style-popover';
import { type PartialImageStyle, type OverlapPadding, type ImageStyle } from '@/components/editor/image-style-popover';
import { normalizeOverlapPadding } from '@/components/editor/image-style-popover';
import { type LayoutEditorRole, PROTECTED_ROLES } from '@/components/editor/box-role';
import { EditorContextMenu } from '@/components/editor/editor-context-menu';
import { ElementPatternDialog } from '@/components/editor/element-pattern-dialog';
import { StylePatternDialog } from '@/components/editor/style-pattern-dialog';
import { Loader2 } from 'lucide-react';
import { getAiStatus } from '@/lib/editor-ai';
import { useAiFitLoop } from '@/hooks/editor/use-ai-fit-loop';
import { useBylinePosition } from '@/hooks/editor/use-byline-position';
import { useEditorContextMenu } from '@/hooks/editor/use-editor-context-menu';
import { useInsertContextMenu } from '@/hooks/editor/use-insert-context-menu';

const INITIAL_CONTAINER_SIZE = { width: 0, height: 0 };
const PADDING = 32;
const MM_TO_PX = 3.7795275591;
/** `previewScrollRef` 컨테이너의 Tailwind `p-4` 패딩(픽셀). 스크롤 보정 계산에 사용. */
const SCROLL_CONTAINER_PAD = 16;

const logger = createLogger('LayoutEditor');

/**
 * ToolbarMode → EditManager 상태 매핑.
 * @param mode - 현재 툴바 모드
 * @param ctrlPressed - Ctrl 키 누름 여부
 *   - layout-edit 모드: reparent 모드 활성화
 *   - draw-* 모드: insert position (absolute vs static)
 * @returns EditManager에 적용할 insertMode, layoutEditMode, textEditMode
 */
const resolveEditState = (
  mode: ToolbarMode,
  ctrlPressed: boolean,
): {
  insertMode: InsertMode | null;
  layoutEditMode: LayoutEditModeInput;
  textEditMode: boolean;
} => {
  switch (mode) {
    case 'select':
      return { insertMode: null, layoutEditMode: false, textEditMode: false };
    case 'layout-edit':
      return {
        insertMode: null,
        layoutEditMode: ctrlPressed ? { type: 'reparent' } : { type: 'move' },
        textEditMode: false,
      };
    case 'text-edit':
      return { insertMode: null, layoutEditMode: false, textEditMode: true };
    case 'draw-box': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'box', position }, layoutEditMode: false, textEditMode: false };
    }
    case 'draw-title': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text', position }, layoutEditMode: false, textEditMode: false };
    }
    case 'draw-body': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'paragraph', position }, layoutEditMode: false, textEditMode: false };
    }
    case 'draw-image': {
      const position = ctrlPressed ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'image', position }, layoutEditMode: false, textEditMode: false };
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
const resolveToolbarModeFromModeState = (
  state: EditModeState,
): { mode: ToolbarMode; ctrlPressed: boolean | undefined } => {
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
    }
  }
  if (state.layoutEditMode) {
    return { mode: 'layout-edit', ctrlPressed: state.layoutEditType === 'reparent' };
  }
  return { mode: 'select', ctrlPressed: undefined };
};

const isBoxData = (child: BoxData[] | unknown): child is BoxData[] =>
  Array.isArray(child);

const setBoxLockDeep = (box: BoxData, lock: boolean): BoxData => {
  const next: BoxData = { ...box };
  if (lock) {
    next.lock = true;
  } else {
    delete next.lock;
  }
  if (isBoxData(next.children)) {
    next.children = next.children.map((child) => setBoxLockDeep(child, lock));
  }
  return next;
};

const filterByRole = (children: BoxData[], role: BoxRole): BoxData[] =>
  children.filter((child) => child.role === role);

const stripLocksDeep = (children: BoxData[]): BoxData[] =>
  children.map((child) => {
    const next: BoxData = { ...child };
    delete next.lock;
    if (isBoxData(next.children)) {
      next.children = stripLocksDeep(next.children);
    }
    return next;
  });

const findBoxIdByRole = (children: BoxData[], role: BoxRole): string | null => {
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
const isSingleContent = (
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
const ensureIdsDeep = (data: DocumentData): DocumentData => {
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
const applyRoleToDocumentData = (data: DocumentData, role: LayoutEditorRole): DocumentData => {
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

const resolveEditableRootId = (data: DocumentData, role: LayoutEditorRole): string | null => {
  if (role === 'header' || role === 'ad') {
    const children = Array.isArray(data.children) ? data.children : [];
    const boxRole: BoxRole = role === 'header' ? 'header' : 'ad';
    return findBoxIdByRole(children, boxRole) ?? data.id ?? null;
  }
  return data.id ?? null;
};

const extractColumnSetting = (data: DocumentData | null): ColumnSetting => {
  if (!data) return { columnCount: 1, columnWidths: [], gap: DEFAULT_COLUMN_SETTING.gap };
  const { columns, gap } = data;
  const columnCount = Array.isArray(columns) ? columns.length : columns;
  const columnWidths = Array.isArray(columns) ? columns : [];
  const gapValue = Array.isArray(gap) ? (gap[0] ?? 0) : gap;
  return { columnCount, columnWidths, gap: gapValue };
};

const extractTextStyleSetting = (data: DocumentData | null): TextStyleSetting => ({
  ...DEFAULT_TEXT_STYLE_SETTING,
  ...(data?.textStyle ?? {}),
});

const extractParagraphStyleSetting = (data: DocumentData | null): ParagraphStyleSetting => ({
  ...DEFAULT_PARAGRAPH_STYLE_SETTING,
  ...(data?.paragraphStyle ?? {}),
});

const mergeTextStyle = (paragraph: LayoutParagraphElement) => {
  const filtered: TextStyle = Object.fromEntries(
    Object.entries(paragraph.textStyle).filter(([_, value]) => value !== undefined)
  );
  return Object.assign({ ...paragraph.inheritStyle || {} }, filtered);
};

const mergeParagraphStyle = (paragraph: LayoutParagraphElement) => {
  const filtered: ParagraphStyle = Object.fromEntries(
    Object.entries(paragraph.paragraphStyle).filter(([_, value]) => value !== undefined)
  );
  return Object.assign({ ...paragraph.inheritStyle || {} }, filtered);
};

/**
 * 여러 단락에서 공통으로 겹치는 텍스트 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 * @param paragraphs - 선택된 단락 요소 배열
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 TextStyle
 */
const recomputeSelectionTextStyle = (paragraphs: LayoutParagraphElement[]): TextStyle => {
  const selectionTextStyle = mergeTextStyle(paragraphs[0]!);
  for (let i = 1; i < paragraphs.length; i++) {
    const layoutTextStyle = mergeTextStyle(paragraphs[i]!);
    if (selectionTextStyle.color !== layoutTextStyle.color) delete selectionTextStyle.color;
    if (selectionTextStyle.fontFamily !== layoutTextStyle.fontFamily) delete selectionTextStyle.fontFamily;
    if (selectionTextStyle.fontWeight !== layoutTextStyle.fontWeight) delete selectionTextStyle.fontWeight;
    if (selectionTextStyle.fontSize !== layoutTextStyle.fontSize) delete selectionTextStyle.fontSize;
    if (selectionTextStyle.fontStyle !== layoutTextStyle.fontStyle) delete selectionTextStyle.fontStyle;
    if (selectionTextStyle.letterSpacing !== layoutTextStyle.letterSpacing) delete selectionTextStyle.letterSpacing;
    if (selectionTextStyle.widthRatio !== layoutTextStyle.widthRatio) delete selectionTextStyle.widthRatio;
    if (selectionTextStyle.spaceRatio !== layoutTextStyle.spaceRatio) delete selectionTextStyle.spaceRatio;
  }
  return selectionTextStyle;
};

/**
 * 여러 단락에서 공통으로 겹치는 단락 스타일을 계산한다.
 * 값이 서로 다르면 해당 필드를 제거하여 "혼합" 상태를 표현한다.
 * @param paragraphs - 선택된 단락 요소 배열
 * @returns 첫 번째 단락을 기준으로 충돌 필드를 제거한 ParagraphStyle
 */
const recomputeSelectionParagraphStyle = (paragraphs: LayoutParagraphElement[]): ParagraphStyle => {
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
const recomputeSelectionColumnSetting = (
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
const buildSelectionKey = (layouts: readonly LayoutBoxElement[]): string => {
  if (layouts.length === 0) return '';
  return layouts.map((l) => `${l.id}:${l.zIndex}`).sort().join('|');
};

/**
 * Convert a paragraph's `column`/`gap` fields into a {@link ColumnSetting}.
 * `column: undefined` (inheriting parent grid) resolves to a single column
 * spanning the paragraph's full width.
 * @param paragraph - Selected paragraph element
 * @param fallbackWidth - Editable width (mm) used when column widths must be derived
 * @returns ColumnSetting and the editable width used to compute it
 */
const extractColumnSettingFromParagraph = (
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

/** 지면 정보에서 사이드바 패널 검색조건 기본값으로 전달할 항목. */
export type PageInfo = {
  /** 매체 UID */
  mediaUid?: string;
  /** 게재일 (YYYYMMDD) */
  pubDate?: string;
  /** 면 번호 */
  page?: number;
  /** 판 UID */
  editionUid?: string;
  /** 지역 UID */
  regionUid?: string;
  /** 광고지역 UID */
  adRegionUid?: string;
};

type LayoutEditorProps = {
  initialDocumentData: DocumentData;
  onDocumentDataChange?: (data: DocumentData) => void;
  role?: LayoutEditorRole;
  className?: string;
  /** 현재 지면 정보. mediaUid는 AI 자동 맞춤·사이드바 패널 검색조건 모두에 사용. */
  pageInfo?: PageInfo;
  /**
   * 시작 시 줌 모드. 마운트 시점에만 참조한다.
   * - `'width'` (기본값): 너비 맞춤
   * - `'auto'`: 화면 맞춤
   * - `'custom'`: 사용자 지정 배율 (`initialCustomZoom`과 함께 사용)
   */
  initialZoomMode?: ZoomMode;
  /**
   * `initialZoomMode: 'custom'`일 때 사용할 시작 배율(단위: %). 마운트 시점에만 참조한다.
   * 기본값 100.
   */
  initialCustomZoom?: number;
};

export function LayoutEditor({
  initialDocumentData,
  onDocumentDataChange,
  role = 'layout',
  className,
  pageInfo,
  initialZoomMode = 'width',
  initialCustomZoom = 100,
}: LayoutEditorProps): React.ReactElement {
  const mediaUid = pageInfo?.mediaUid;
  const isViewer = role === 'viewer';
  const [resourcesReady, setResourcesReady] = React.useState(false);
  const [documentData, setDocumentData] = React.useState<DocumentData>(() =>
    applyRoleToDocumentData(ensureIdsDeep(initialDocumentData), role),
  );
  const layoutDocRef = React.useRef<LayoutDocumentElement>(null);
  const editManagerRef = React.useRef<EditManager | null>(null);
  const [editManagerForProvider, setEditManagerForProvider] = React.useState<EditManager | null>(null);
  const width = documentData.width;
  const height = documentData.height;
  const paddingTop = documentData.paddingTop ?? 0;
  const paddingBottom = documentData.paddingBottom ?? 0;
  const paddingLeft = documentData.paddingLeft ?? 0;
  const paddingRight = documentData.paddingRight ?? 0;
  const previewRef = React.useRef<HTMLDivElement>(null);
  const previewScrollRef = React.useRef<HTMLDivElement>(null);
  const [previewContainerSize, setPreviewContainerSize] = React.useState(INITIAL_CONTAINER_SIZE);
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>(initialZoomMode);
  const [customZoom, setCustomZoom] = React.useState(initialCustomZoom);
  const [documentSettingOpen, setDocumentSettingOpen] = React.useState(false);

  /**
   * Ctrl+휠 줌 시 마우스 커서를 줌 앵커로 사용하기 위한 보조 상태.
   * `zoomAnchor`: 줌 직전 마우스가 가리키던 문서 픽셀 좌표(스케일 보정된 wrapper 기준).
   * `pendingZoomScale`: 다음 렌더에서 적용될 새 스케일. `useLayoutEffect`에서
   *   `previewScale`과 비교해 스크롤을 보정한 뒤 null로 초기화된다.
   * 렌더 전(paint 전)에 보정되므로 사용자에게 깜빡임이 보이지 않는다.
   */
  const [pendingZoomScale, setPendingZoomScale] = React.useState<number | null>(null);
  const zoomAnchorRef = React.useRef<{ docPxX: number; docPxY: number; mouseX: number; mouseY: number } | null>(null);

  const [columnSetting, setColumnSetting] = React.useState<ColumnSetting>(() =>
    extractColumnSetting(documentData),
  );
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>(() =>
    extractTextStyleSetting(documentData),
  );
  const [paragraphStyle, setParagraphStyle] =
    React.useState<ParagraphStyleSetting>(() => extractParagraphStyleSetting(documentData));

  const [sidebarOpen, setSidebarOpen] = React.useState(role !== 'header' && role !== 'template');
  const rootRef = React.useRef<HTMLDivElement>(null);

  const [toolbarMode, setToolbarMode] = React.useState<ToolbarMode>('select');
  const toolbarModeRef = React.useRef<ToolbarMode>(toolbarMode);
  const [ctrlPressed, setCtrlPressed] = React.useState(false);
  const [selectedLayouts, setSelectedLayouts] = React.useState<readonly LayoutBoxElement[]>([]);
  const selectedLayoutsRef = React.useRef<readonly LayoutBoxElement[]>(selectedLayouts);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [snapEnabled, setSnapEnabled] = React.useState(true);
  const [persistentDrawMode, setPersistentDrawMode] = React.useState(false);
  const persistentDrawModeRef = React.useRef(persistentDrawMode);
  React.useEffect(() => { persistentDrawModeRef.current = persistentDrawMode; }, [persistentDrawMode]);
  const [isPanning, setIsPanning] = React.useState(false);
  const panStartRef = React.useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  React.useEffect(() => {
    const manager = editManagerRef.current;
    if (manager) manager.snapEnabled = snapEnabled;
  }, [snapEnabled]);

  /**
   * EditManager.currentStyle 기반으로 Popover에 전달할 선택 스타일.
   * 텍스트 편집 포커스가 없으면 null → undefined로 변환하여 Popover 비활성화.
   */
  const [selectionTextStyle, setSelectionTextStyle] = React.useState<Partial<TextStyle> | undefined>(undefined);
  const [selectionParagraphStyle, setSelectionParagraphStyle] = React.useState<Partial<ParagraphStyle> | undefined>(undefined);
  /**
   * Selection-derived column setting for the selected paragraphs.
   * `undefined` when no paragraph is selected (popover disabled).
   * When multiple paragraphs with differing column/gap are selected,
   * conflicting fields resolve to a single representative (first paragraph)
   * — the popover still edits all of them together.
   */
  const [selectionColumnSetting, setSelectionColumnSetting] = React.useState<ColumnSetting | undefined>(undefined);
  /**
   * Editable inner width (mm) of the box that contains the first selected
   * paragraph. Drives the column-setting popover's width math.
   */
  const [selectionEditableWidth, setSelectionEditableWidth] = React.useState<number | undefined>(undefined);

  /**
   * Selection-derived box style for the selected boxes.
   * `undefined` when no box is selected (popover disabled).
   * When multiple boxes with differing values are selected,
   * conflicting fields resolve to `undefined` (mixed display).
   */
  const [selectionBoxStyle, setSelectionBoxStyle] = React.useState<PartialBoxStyle | undefined>(undefined);

  const [selectionImageStyle, setSelectionImageStyle] = React.useState<PartialImageStyle | undefined>(undefined);

  const [activePopover, setActivePopover] = React.useState<ActivePopover>(null);

  const [aiEnabled, setAiEnabled] = React.useState(false);
  const [aiFitMode, setAiFitMode] = React.useState<'auto' | 'manual' | undefined>(undefined);

  React.useEffect(() => {
    if (!mediaUid) {
      setAiEnabled(false);
      setAiFitMode(undefined);
      return;
    }
    let cancelled = false;
    void (async (): Promise<void> => {
      try {
        const { enabled } = await getAiStatus(mediaUid);
        if (cancelled) return;
        setAiEnabled(enabled);
        setAiFitMode(enabled ? 'manual' : undefined);
      } catch (err) {
        if (cancelled) return;
        logger.warn('AI status check failed', { mediaUid, error: err });
        setAiEnabled(false);
        setAiFitMode(undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mediaUid]);

  const initialDataRef = React.useRef({ initialDocumentData, role });

  /**
   * `initialDocumentData` prop이 변경되면 LayoutDocumentElement의 data를
   * 업데이트하여 외부 상태 변경이 즉시 반영되도록 한다.
   */
  React.useEffect(() => {
    if (!resourcesReady) return;
    const element = layoutDocRef.current;
    if (!element) return;
    const applied = applyRoleToDocumentData(ensureIdsDeep(initialDocumentData), role);
    element.data = applied;
    setDocumentData(applied);
  }, [initialDocumentData, resourcesReady, role, onDocumentDataChange]);

  /**
   * EditManager 이벤트로부터 LayoutDocumentElement의 현재 data를 읽어와
   * React state(documentData)를 동기화한다.
   * 편집 중 발생하는 모든 변경(텍스트 수정, 레이아웃 이동/리사이즈, 요소 추가/제거)을
   * Custom Element가 내부적으로 처리한 후, 변경된 data를 읽어온다.
   */
  const syncDocumentDataFromElement = React.useCallback((): void => {
    const element = layoutDocRef.current;
    if (!element) return;
    const currentData = element.data;
    setDocumentData(currentData);
    const emitted: DocumentData = Array.isArray(currentData.children)
      ? { ...currentData, children: stripLocksDeep(currentData.children) }
      : currentData;
    onDocumentDataChange?.(emitted);
  }, [onDocumentDataChange]);

  const {
    canUndo,
    canRedo,
    undo,
    redo,
    pushSnapshot,
    resetHistory,
    isRestoringRef,
  } = useEditorHistory({
    elementRef: layoutDocRef,
    managerRef: editManagerRef,
    scrollContainerRef: previewScrollRef,
    setToolbarMode,
    toolbarModeRef,
  });

  /**
   * 선택된 모든 레이아웃 요소를 삭제한다. 중첩 선택을 고려해
   * `getTopLevelDragTargets()`로 최상위 요소만 추출해 `.remove()`로 제거하고
   * `syncDocumentDataFromElement()`로 state를 동기화한다.
   *
   * @example
   * handleDeleteSelectedLayouts(); // 3개 박스 선택 → confirm → 3개 박스 DOM에서 제거
   * @returns {void}
   * @throws {never} layoutDocRef가 연결되지 않은 경우 에러를 던지지 않고 조기 반환
   */
  const handleDeleteSelectedLayouts = React.useCallback((): void => {
    if (!editManagerRef.current) return;
    const targets = editManagerRef.current.getTopLevelDragTargets();
    if (targets.length === 0) {
      setDeleteConfirmOpen(false);
      return;
    }
    for (const target of targets) {
      target.remove();
    }
    syncDocumentDataFromElement();
    pushSnapshot();
    setDeleteConfirmOpen(false);
  }, [syncDocumentDataFromElement, pushSnapshot]);

  const clipboardRef = React.useRef<BoxData[]>([]);

  /**
   * 선택된 박스 데이터를 클립보드에 복사한다.
   *
   * @example
   * handleCopy(); // 3개 박스 선택 → clipboardRef에 BoxData 3개 저장
   * @returns {void}
   */
  const handleCopy = React.useCallback((): void => {
    if (!editManagerRef.current) return;
    if (editManagerRef.current.focusedParagraph) return;
    const targets = editManagerRef.current.getTopLevelDragTargets();
    if (targets.length === 0) return;
    clipboardRef.current = targets.map((box) => box.data);
  }, []);

  /**
   * 선택된 박스를 잘라내기한다 (복사 후 삭제).
   *
   * @example
   * handleCut(); // 3개 박스 선택 → clipboardRef에 저장 후 DOM에서 제거
   * @returns {void}
   */
  const handleCut = React.useCallback((): void => {
    if (!editManagerRef.current) return;
    if (editManagerRef.current.focusedParagraph) return;
    const targets = editManagerRef.current.getTopLevelDragTargets();
    if (targets.length === 0) return;
    clipboardRef.current = targets.map((box) => box.data);
    for (const target of targets) {
      target.remove();
    }
    editManagerRef.current.clearLayoutSelection(false);
    syncDocumentDataFromElement();
    pushSnapshot();
  }, [syncDocumentDataFromElement, pushSnapshot]);

  /**
   * 클립보드의 박스 데이터를 Place Gun에 장전한다.
   * 사용자가 문서 위에서 클릭하면 해당 위치에 박스가 배치된다.
   * 각 박스는 id 제거·left/top=0 정규화 후 ElementPatternContent로 장전된다.
   *
   * @example
   * handlePaste(); // clipboardRef의 BoxData들 → Place Gun 장전
   * @returns {void}
   */
  const handlePaste = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager) return;
    if (manager.focusedParagraph) return;
    const clipboard = clipboardRef.current;
    if (clipboard.length === 0) return;

    const items: PlaceGunItem[] = clipboard.map((data) => {
      const normalized: BoxData = {
        ...data,
        id: undefined,
        left: 0,
        top: 0,
      };
      return {
        contentType: 'element',
        subType: 'element',
        title: '복사된 박스',
        sourceId: 'clipboard',
        content: {
          uid: genUUID(),
          boxData: normalized,
          position: data.position ?? 'static',
        },
      };
    });

    manager.loadPlaceGun(items);
  }, []);

  React.useEffect(() => {
    selectedLayoutsRef.current = selectedLayouts;
  }, [selectedLayouts]);

  React.useEffect(() => {
    toolbarModeRef.current = toolbarMode;
  }, [toolbarMode]);

  React.useEffect(() => {
    if (!resourcesReady) return;
    resetHistory();
  }, [initialDocumentData, resourcesReady, resetHistory]);

  React.useEffect(() => {
    const { insertMode, layoutEditMode, textEditMode } = resolveEditState(toolbarMode, ctrlPressed);
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    manager.layoutEditMode = layoutEditMode;
    manager.textEditMode = textEditMode;
    manager.insertMode = insertMode;
  }, [toolbarMode, ctrlPressed]);

  /**
   * `modeChange` 이벤트를 구독하여 툴바 외부 조작(단락 더블클릭으로 인한 텍스트
   * 편집 모드 진입, ESC로 인한 삽입 취소, `deactivateAll()` 등)에 의해 모드가
   * 전환된 경우 툴바 UI 상태(`toolbarMode`/`ctrlPressed`)를 동기화한다.
   *
   * 툴바 클릭으로 인한 모드 전환은 위 effect가 먼저 `EditManager` 상태를
   * 반영하므로, 이 리스너에서 계산된 모드가 현재 `toolbarMode`와 동일하면
   * setState를 건너뛰어 불필요한 리렌더/루프를 방지한다.
   */
  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleModeChange = (event: EditManagerEvent): void => {
      const next = event.mode;
      if (!next) return;
      const resolved = resolveToolbarModeFromModeState(next);
      setToolbarMode((prev) => {
        if (prev === resolved.mode) return prev;
        return resolved.mode;
      });
      if (resolved.ctrlPressed !== undefined) {
        setCtrlPressed((prev) => (prev === resolved.ctrlPressed ? prev : resolved.ctrlPressed as boolean));
      }
    };
    manager.addEventListener('modeChange', handleModeChange);
    return () => {
      manager.removeEventListener('modeChange', handleModeChange);
    };
  }, []);

  /**
   * 텍스트 편집 모드 활성 시 role/id 필터가 비어있으면 모든 paragraph가
   * 비활성화된다 ("모두 허용하지 않음 규칙"). LayoutEditor는 role/id 기반
   * 제한 없이 텍스트 편집을 허용하므로, mount 시 `null`로 초기화하여
   * 모든 role의 paragraph를 편집 가능 상태로 둔다.
   */
  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    manager.setEditableTextRoles(null);
    return () => {
      manager.setEditableTextRoles(null);
    };
  }, []);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const rootId = resolveEditableRootId(documentData, role);
    editManagerRef.current.setEditableRootId(rootId);
  }, [documentData, role]);



  const handleCtrlWheel = React.useCallback((e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();

    const scrollContainer = previewScrollRef.current;
    if (!scrollContainer) return;

    const oldScale = displayZoomPercentRef.current / 100;
    if (oldScale <= 0) return;

    const delta = e.deltaY > 0 ? -ZOOM_WHEEL_STEP : ZOOM_WHEEL_STEP;
    const nextZoom = Math.max(ZOOM_SLIDER_MIN, Math.min(ZOOM_SLIDER_MAX, displayZoomPercentRef.current + delta));
    const nextScale = nextZoom / 100;
    if (nextScale === oldScale) return;

    const scrollRect = scrollContainer.getBoundingClientRect();
    const mouseX = e.clientX - scrollRect.left;
    const mouseY = e.clientY - scrollRect.top;

    const docPxX = (scrollContainer.scrollLeft + mouseX - SCROLL_CONTAINER_PAD) / oldScale;
    const docPxY = (scrollContainer.scrollTop + mouseY - SCROLL_CONTAINER_PAD) / oldScale;

    zoomAnchorRef.current = { docPxX, docPxY, mouseX, mouseY };
    setCustomZoom(nextZoom);
    setZoomMode('custom');
    setPendingZoomScale(nextScale);
  }, []);

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.addEventListener('wheel', handleCtrlWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', handleCtrlWheel);
    };
  }, [resourcesReady, handleCtrlWheel]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleInsert = (event: EditManagerEvent): void => {
      if (event.canceled) return;
      const element = event.element as LayoutBoxElement | undefined;
      if (!element) return;

      if (!persistentDrawModeRef.current) {
        if (element.contentType === 'paragraph') {
          setToolbarMode('text-edit');
        } else {
          setToolbarMode('layout-edit');
        }
      }
      queueMicrotask(() => {
        manager.selectLayout(element);
      });

      insertContextMenu.openForInsertedElement(element);
    };
    const handleInsertCancel = (): void => {
      setToolbarMode('select');
    };
    manager.addEventListener('insert', handleInsert);
    manager.addEventListener('insertCancel', handleInsertCancel);
    return () => {
      manager.removeEventListener('insert', handleInsert);
      manager.removeEventListener('insertCancel', handleInsertCancel);
    };
  }, [role]);

  /**
   * PlaceGun → 오버플로우 → AI 길이 맞춤 루프를 위임.
   * 자동/수동 모드, 재시도 toast, `aiProcessing`/`box.lock` 시각적 피드백은
   * 모두 `useAiFitLoop` 내부에서 관리된다.
   */
  useAiFitLoop({ editManager: editManagerRef, aiFitMode, mediaUid });
  useBylinePosition({ layoutDocRef, editManager: editManagerRef });

  const recomputeSelectionBoxStyle = React.useCallback(
    (layouts: readonly LayoutBoxElement[]): void => {
      if (layouts.length < 1) {
        setSelectionBoxStyle(undefined);
        return;
      }
      const first = layouts[0]!;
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

      for (let i = 1; i < layouts.length; i++) {
        const b = layouts[i]!;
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
      setSelectionBoxStyle(next);
    },
    [],
  );

  const recomputeSelectionImageStyle = React.useCallback(
    (layouts: readonly LayoutBoxElement[]): void => {
      const imageBoxes = layouts.filter((l) => l.contentType === 'image');
      if (imageBoxes.length < 1) {
        setSelectionImageStyle(undefined);
        return;
      }
      const imageElements = imageBoxes
        .map((b) => b.items[0])
        .filter((item): item is LayoutImageElement => item != null && item.type === 'image');
      if (imageElements.length < 1) {
        setSelectionImageStyle(undefined);
        return;
      }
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
        overlapPadding: firstNormPadding,
      };

      for (let i = 1; i < imageElements.length; i++) {
        const el = imageElements[i]!;
        const box = imageBoxes[i]!;
        const elIsNone = el.objectFit === 'none';
        if (next.objectFit !== el.objectFit) delete next.objectFit;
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
      setSelectionImageStyle(next);
    },
    [],
  );

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleLayoutSelectionChange = (event: EditManagerEvent): void => {
      const layouts = event.selectedLayouts ?? [];
      setSelectedLayouts(layouts);

      const paragraphLayouts = resolveParagraphsFromLayouts(layouts);
      if (paragraphLayouts.length < 1) {
        setSelectionTextStyle(undefined);
        setSelectionParagraphStyle(undefined);
        setSelectionColumnSetting(undefined);
        setSelectionEditableWidth(undefined);
      } else {
        const selectionTextStyle = recomputeSelectionTextStyle(paragraphLayouts);
        const selectionParagraphStyle = recomputeSelectionParagraphStyle(paragraphLayouts);
        const { setting: selectionColumnSetting, editableWidth: selectionEditableWidth } =
          recomputeSelectionColumnSetting(paragraphLayouts);

        setSelectionTextStyle(selectionTextStyle);
        setSelectionParagraphStyle(selectionParagraphStyle);
        setSelectionColumnSetting(selectionColumnSetting);
        setSelectionEditableWidth(selectionEditableWidth);
      }

      if (layouts.length < 1) {
        setSelectionBoxStyle(undefined);
        setSelectionImageStyle(undefined);
      } else {
        recomputeSelectionBoxStyle(layouts);
        recomputeSelectionImageStyle(layouts);
      }
    };
    manager.addEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    return () => {
      manager.removeEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    };
  }, [recomputeSelectionBoxStyle, recomputeSelectionImageStyle]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;

    const handleMutation = (event: EditManagerEvent): void => {
      if (isRestoringRef.current) return;
      if (event.canceled) return;
      syncDocumentDataFromElement();
      pushSnapshot();
    };

    const handleBoxPropertyChange = (event: EditManagerEvent): void => {
      if (isRestoringRef.current) return;
      syncDocumentDataFromElement();
      pushSnapshot();
      const prop = event.boxPropertyDetail?.property;
      if (prop === 'zIndex' || prop === 'role' || prop === 'priority') {
        const current = selectedLayoutsRef.current;
        if (current.length > 0) {
          recomputeSelectionBoxStyle(current);
        }
      }
    };
    manager.addEventListener('textChange', handleMutation);
    manager.addEventListener('layoutMove', handleMutation);
    manager.addEventListener('layoutResize', handleMutation);
    manager.addEventListener('layoutAdd', handleMutation);
    manager.addEventListener('layoutRemove', handleMutation);
    manager.addEventListener('boxPropertyChange', handleBoxPropertyChange);
    return () => {
      manager.removeEventListener('textChange', handleMutation);
      manager.removeEventListener('layoutMove', handleMutation);
      manager.removeEventListener('layoutResize', handleMutation);
      manager.removeEventListener('layoutAdd', handleMutation);
      manager.removeEventListener('layoutRemove', handleMutation);
      manager.removeEventListener('boxPropertyChange', handleBoxPropertyChange);
    };
  }, [syncDocumentDataFromElement, recomputeSelectionBoxStyle, pushSnapshot, isRestoringRef]);

  React.useEffect(() => {
    const colorRegistry = ColorRegistry.getInstance();
    const fontLoader = FontLoader.getInstance();
    if (resourcesReady) return;
    void (async () => {
      try {
        await colorRegistry.init();
        await fontLoader.init();
      } catch {
        // Managers may fail to load resources in dev; that's acceptable for now
      }
      setResourcesReady(true);
    })();
  }, []);

  React.useEffect(() => {
    if (!resourcesReady) return;
    const element = previewRef.current;
    if (!element) return;

    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setPreviewContainerSize({ width: rect.width, height: rect.height });
    };

    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [resourcesReady]);

  const autoFitScale = React.useMemo(() => {
    if (width === undefined || height === undefined || previewContainerSize.width === 0 || previewContainerSize.height === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const maxH = previewContainerSize.height - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    const docPxH = height * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [width, height, previewContainerSize]);

  const widthFitScale = React.useMemo(() => {
    if (width === undefined || previewContainerSize.width === 0) {
      return 1;
    }
    const maxW = previewContainerSize.width - PADDING * 2;
    const docPxW = width * MM_TO_PX;
    return Math.max(0.05, maxW / docPxW);
  }, [width, previewContainerSize]);

  const previewScale = zoomMode === 'auto' ? autoFitScale : zoomMode === 'width' ? widthFitScale : customZoom / 100;

  /**
   * Ctrl+휠 줌 직후 마우스 커서가 가리키던 문서 픽셀 좌표가 동일한 화면 위치에
   * 머무르도록 스크롤을 보정한다. `handleCtrlWheel`에서 `pendingZoomScale`와
   * `zoomAnchorRef`를 세팅하면, 다음 렌더(paint 전 `useLayoutEffect`)에서
   * `previewScale`이 반영된 스크롤 컨테이너 크기 기준으로 scrollLeft/scrollTop을
   * 재계산한다. 깜빡임 없이 한 프레임에 보정이 완료된다.
   */
  React.useLayoutEffect(() => {
    const scrollContainer = previewScrollRef.current;
    const anchor = zoomAnchorRef.current;
    if (scrollContainer === null || anchor === null || pendingZoomScale === null) {
      setPendingZoomScale(null);
      return;
    }
    const newScale = pendingZoomScale;
    scrollContainer.scrollLeft = anchor.docPxX * newScale + SCROLL_CONTAINER_PAD - anchor.mouseX;
    scrollContainer.scrollTop = anchor.docPxY * newScale + SCROLL_CONTAINER_PAD - anchor.mouseY;
    zoomAnchorRef.current = null;
    setPendingZoomScale(null);
  }, [pendingZoomScale, previewScale]);

  /**
   * CSS `transform: scale(previewScale)`이 적용된 환경에서 mouse clientX/Y가
   * 변환된 픽셀 단위로 들어오므로, `EditManager`의 `screenPxToMm`/`screenDeltaToMm`이
   * `originalPpm * scale`을 사용해 mm을 정확히 환산하도록 보정 계수를 전달한다.
   * 텍스트 편집은 `getBoundingClientRect()`를 사용하므로 scale 보정과 무관.
   */
  React.useEffect(() => {
    if (!editManagerRef.current) return;
    editManagerRef.current.setScale(previewScale);
  }, [previewScale]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    return () => {
      editManagerRef.current?.reset();
    };
  }, []);

  const displayZoomPercent = React.useMemo(() => {
    if (zoomMode === 'auto') return Math.round(autoFitScale * 100);
    if (zoomMode === 'width') return Math.round(widthFitScale * 100);
    return customZoom;
  }, [zoomMode, autoFitScale, widthFitScale, customZoom]);

  /**
   * 네이티브 wheel 이벤트 핸들러에서 최신 표시 배율을 참조하기 위한 ref.
   * 이벤트 리스너 재등록 없이 항상 최신 상태를 읽기 위한 패턴이다.
   */
  const displayZoomPercentRef = React.useRef(displayZoomPercent);
  displayZoomPercentRef.current = displayZoomPercent;

  const handleDocumentSettingConfirm = React.useCallback(
    (column: ColumnSetting, text: TextStyleSetting, paragraph: ParagraphStyleSetting): void => {
      setColumnSetting(column);
      setTextStyle(text);
      setParagraphStyle(paragraph);

      const element = layoutDocRef.current;
      if (!element) return;
      element.columns = column.columnWidths.length > 0 ? column.columnWidths : column.columnCount;
      element.gap = column.gap;
      element.paragraphStyle = { ...paragraph } as ParagraphStyle;
      element.textStyle = { ...text } as TextStyle;

      setDocumentData(element.data);
      onDocumentDataChange?.(element.data);
    },
    [onDocumentDataChange],
  );

  const handlePopoverTextStyleChange = React.useCallback(
    (partial: Partial<TextStyle>): void => {
      const paragraphLayouts = resolveParagraphsFromLayouts(selectedLayouts);
      if (paragraphLayouts.length < 1) return;
      for (let i = 0; i < paragraphLayouts.length; i++) {
        const newTextStyle = { ...paragraphLayouts[i]!.textStyle };
        const inheritStyle = paragraphLayouts[i]!.inheritStyle;
        const pKey = Object.keys(partial);
        for (let j = 0; j < pKey.length; j++) {
          const key = pKey[j] as keyof TextStyle;
          if (partial[key] === undefined) continue;
          if (inheritStyle?.[key] === partial[key]) {
            delete newTextStyle[key];
          } else {
            newTextStyle[key] = partial[key] as any;
          }
        }
        paragraphLayouts[i]!.textStyle = newTextStyle;
      }
      syncDocumentDataFromElement();
      setSelectionTextStyle(recomputeSelectionTextStyle(paragraphLayouts));
    },
    [selectedLayouts, syncDocumentDataFromElement],
  );

  const handlePopoverParagraphStyleChange = React.useCallback(
    (partial: Partial<ParagraphStyle>): void => {
      const paragraphLayouts = resolveParagraphsFromLayouts(selectedLayouts);
      if (paragraphLayouts.length < 1) return;
      for (let i = 0; i < paragraphLayouts.length; i++) {
        const newParagraphStyle = { ...paragraphLayouts[i]!.paragraphStyle };
        const inheritStyle: any = paragraphLayouts[i]!.inheritStyle || {};
        const pKey = Object.keys(partial);
        for (let j = 0; j < pKey.length; j++) {
          const key = pKey[j] as keyof ParagraphStyle;
          if (partial[key] === undefined) continue;
          if (inheritStyle[key] === partial[key]) {
            delete newParagraphStyle[key];
          } else {
            newParagraphStyle[key] = partial[key] as any;
          }
        }
        paragraphLayouts[i]!.paragraphStyle = newParagraphStyle;
      }
      syncDocumentDataFromElement();
      setSelectionParagraphStyle(recomputeSelectionParagraphStyle(paragraphLayouts));
    },
    [selectedLayouts, syncDocumentDataFromElement],
  );

  const handlePopoverColumnSettingChange = React.useCallback(
    (setting: ColumnSetting): void => {
      const paragraphLayouts = resolveParagraphsFromLayouts(selectedLayouts);
      if (paragraphLayouts.length < 1) return;
      const columnValue: number[] = setting.columnWidths;
      const gapValue: number | number[] = setting.gap;
      for (let i = 0; i < paragraphLayouts.length; i++) {
        paragraphLayouts[i]!.column = columnValue;
        paragraphLayouts[i]!.gap = gapValue;
      }
      syncDocumentDataFromElement();
      const next = recomputeSelectionColumnSetting(paragraphLayouts);
      setSelectionColumnSetting(next.setting);
      setSelectionEditableWidth(next.editableWidth);
    },
    [selectedLayouts, syncDocumentDataFromElement],
  );

  const handlePopoverBoxStyleChange = React.useCallback(
    (partial: PartialBoxStyle): void => {
      if (selectedLayouts.length < 1) return;
      const pKey = Object.keys(partial) as (keyof PartialBoxStyle)[];
      for (let i = 0; i < selectedLayouts.length; i++) {
        const box = selectedLayouts[i]!;
        for (let j = 0; j < pKey.length; j++) {
          const key = pKey[j]!;
          const value = partial[key];
          if (value === undefined) continue;
          switch (key) {
            case 'paddingTop': box.paddingTop = value as number; break;
            case 'paddingRight': box.paddingRight = value as number; break;
            case 'paddingBottom': box.paddingBottom = value as number; break;
            case 'paddingLeft': box.paddingLeft = value as number; break;
            case 'borderTopWidth': box.borderTopWidth = value as number; break;
            case 'borderRightWidth': box.borderRightWidth = value as number; break;
            case 'borderBottomWidth': box.borderBottomWidth = value as number; break;
            case 'borderLeftWidth': box.borderLeftWidth = value as number; break;
            case 'borderStyle': box.borderStyle = value as BoxBorderStyle; break;
            case 'borderColor': box.borderColor = value as string; break;
            case 'backgroundColor': box.backgroundColor = value as string; break;
            case 'backgroundOpacity': box.backgroundOpacity = value as number; break;
            case 'position': {
              const targetPosition = value as BoxPosition;
              if (box.position !== targetPosition) {
                box.convertPosition(targetPosition);
              }
              break;
            }
            case 'zIndex': box.zIndex = Math.max(0, Math.min(value as number, Z_INDEX_MAX_LAYOUT)); break;
            case 'role': box.role = value as BoxRole; break;
            case 'priority': box.priority = value as number; break;
            default: break;
          }
        }
      }
      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, recomputeSelectionBoxStyle],
  );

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
   * @param order - z-index 변경 방향
   * @returns {void}
   * @throws {never} selectedLayouts가 비어있거나 documentData가 없으면 조기 반환
   * @example
   * // lock된 박스(z=5)와 예약 z-index 박스(z=91000)가 있고, 선택 박스 z=3일 때
   * handleZIndexOrderChange('bring-to-front'); // 비교 대상에서 lock/예약 제외 → 선택 박스만 남아 z 유지
   */
  const handleZIndexOrderChange = React.useCallback(
    (order: ZIndexOrder): void => {
      if (selectedLayouts.length < 1) return;

      for (const box of selectedLayouts) {
        const parent = box.parentElement;
        if (!parent) continue;

        const siblings = Array.from(parent.children).filter(
          (c): c is LayoutBoxElement =>
            c instanceof LayoutBoxElement && c !== box && !c.lock && (c.zIndex ?? 0) < Z_INDEX_MAX_LAYOUT,
        );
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

      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, recomputeSelectionBoxStyle],
  );

  const handlePopoverImageStyleChange = React.useCallback(
    (partial: PartialImageStyle): void => {
      const imageBoxes = selectedLayouts.filter((l) => l.contentType === 'image');
      if (imageBoxes.length < 1) return;
      const imageElements = imageBoxes
        .map((b) => b.items[0])
        .filter((item): item is LayoutImageElement => item != null && item.type === 'image');
      const pKeys = Object.keys(partial) as (keyof PartialImageStyle)[];
      for (let i = 0; i < imageElements.length; i++) {
        const el = imageElements[i]!;
        const box = imageBoxes[i]!;
        for (let j = 0; j < pKeys.length; j++) {
          const key = pKeys[j]!;
          const value = partial[key];
          if (value === undefined) continue;
          switch (key) {
            case 'objectFit': {
              el.objectFit = value as ImageObjectFit;
              break;
            }
            case 'x': el.x = value as number; break;
            case 'y': el.y = value as number; break;
            case 'width': el.width = value as number; break;
            case 'height': el.height = value as number; break;
            case 'overlapPadding': el.overlapPadding = value as OverlapPadding; break;
            default: break;
          }
        }
      }
      syncDocumentDataFromElement();
      recomputeSelectionImageStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, recomputeSelectionImageStyle],
  );

  const handleSidebarToggle = React.useCallback((): void => {
    setSidebarOpen((prev) => !prev);
  }, []);

  const insertContextMenu = useInsertContextMenu({
    syncDocumentDataFromElement,
    recomputeSelectionBoxStyle,
    role,
  });

  const editorContextMenu = useEditorContextMenu({
    editManager: editManagerRef,
    rootRef,
    selectedLayoutsRef,
    syncDocumentDataFromElement,
    recomputeSelectionBoxStyle,
    role,
    isReady: resourcesReady,
    onDeleteRequest: () => setDeleteConfirmOpen(true),
    mediaUid,
    documentData,
  });

  const closeAllContextMenus = React.useCallback((): void => {
    insertContextMenu.onClose();
    editorContextMenu.onClose();
  }, [insertContextMenu, editorContextMenu]);

  const handleUndo = React.useCallback((): void => {
    closeAllContextMenus();
    undo();
    // restoreSnapshot이 element.data를 동기적으로 갱신하므로,
    // undo 직후 React documentData state와 onDocumentDataChange를 동기화한다.
    // 이렇게 하지 않으면 저장 시 undo 이전의 stale한 documentData가 저장된다.
    syncDocumentDataFromElement();
  }, [closeAllContextMenus, undo, syncDocumentDataFromElement]);

  const handleRedo = React.useCallback((): void => {
    closeAllContextMenus();
    redo();
    // restoreSnapshot이 element.data를 동기적으로 갱신하므로,
    // redo 직후 React documentData state와 onDocumentDataChange를 동기화한다.
    syncDocumentDataFromElement();
  }, [closeAllContextMenus, redo, syncDocumentDataFromElement]);

  const handlePanMouseDown = React.useCallback((e: React.MouseEvent): void => {
    if (e.button !== 1) return;
    const container = previewScrollRef.current;
    if (!container) return;
    e.preventDefault();
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
    };
    const onMove = (ev: MouseEvent): void => {
      if (!panStartRef.current) return;
      container.scrollLeft = panStartRef.current.scrollLeft - (ev.clientX - panStartRef.current.x);
      container.scrollTop = panStartRef.current.scrollTop - (ev.clientY - panStartRef.current.y);
    };
    const onUp = (): void => {
      setIsPanning(false);
      panStartRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Control' && !ctrlPressed) setCtrlPressed(true);
      if (e.key === 'Alt') {
        const active = document.activeElement;
        const inInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!inInput) e.preventDefault();
      }
      // undo: Ctrl+Z (Mac: Cmd+Z)
      // redo: Ctrl+Shift+Z (Mac: Cmd+Shift+Z) 또는 Ctrl+Y
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
        const isRedo = e.shiftKey ? e.key === 'z' || e.key === 'Z' : e.key === 'y';
        const isUndo = !e.shiftKey && (e.key === 'z' || e.key === 'Z');
        if (isUndo && canUndo) {
          e.preventDefault();
          handleUndo();
        } else if (isRedo && canRedo) {
          e.preventDefault();
          handleRedo();
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const manager = editManagerRef.current;
        if (manager && !manager.focusedParagraph) {
          const active = document.activeElement;
          const inInput =
            active instanceof HTMLInputElement ||
            active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement ||
            (active instanceof HTMLElement && active.isContentEditable);
          if (!inInput) {
            const key = e.key.toLowerCase();
            if (key === 'c') {
              e.preventDefault();
              handleCopy();
            } else if (key === 'x') {
              e.preventDefault();
              handleCut();
            } else if (key === 'v') {
              e.preventDefault();
              handlePaste();
            }
          }
        }
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '[' || e.key === ']')) {
        const manager = editManagerRef.current;
        if (manager && !manager.focusedParagraph && selectedLayoutsRef.current.length > 0) {
          const active = document.activeElement;
          const inInput =
            active instanceof HTMLInputElement ||
            active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement ||
            (active instanceof HTMLElement && active.isContentEditable);
          if (!inInput) {
            e.preventDefault();
            if (e.key === ']') {
              handleZIndexOrderChange(e.shiftKey ? 'bring-to-front' : 'bring-forward');
            } else {
              handleZIndexOrderChange(e.shiftKey ? 'send-to-back' : 'send-backward');
            }
          }
        }
      }
      if (e.ctrlKey || e.metaKey) {
        const key = e.key;
        if (key === '=') {
          e.preventDefault();
          const next = Math.min(ZOOM_SLIDER_MAX, displayZoomPercentRef.current + ZOOM_WHEEL_STEP);
          setCustomZoom(next);
          setZoomMode('custom');
        } else if (key === '-') {
          e.preventDefault();
          const next = Math.max(ZOOM_SLIDER_MIN, displayZoomPercentRef.current - ZOOM_WHEEL_STEP);
          setCustomZoom(next);
          setZoomMode('custom');
        } else if (key === '0') {
          e.preventDefault();
          setZoomMode('auto');
        } else if (key === '1') {
          e.preventDefault();
          setCustomZoom(100);
          setZoomMode('custom');
        }
      }
      if (e.key === 'Escape') {
        const manager = editManagerRef.current;
        if (manager) {
          if (manager.focusedParagraph && manager.selection) {
            return;
          }
          if (manager.textEditMode) {
            e.preventDefault();
            setToolbarMode('select');
            return;
          }
          if (manager.layoutEditMode) {
            e.preventDefault();
            setToolbarMode('select');
            return;
          }
          if (manager.insertMode) {
            e.preventDefault();
            setToolbarMode('select');
            return;
          }
        }
      }
      // 도구 단축키: V/M/T/B/Shift+B/P/I — 텍스트 편집/입력 필드에서는 무시
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const manager = editManagerRef.current;
        const inTextEdit = manager?.focusedParagraph != null;
        const active = document.activeElement;
        const inInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!inTextEdit && !inInput) {
          const key = e.shiftKey ? `SHIFT+${e.key.toUpperCase()}` : e.key.toUpperCase();
          const modeMap: Record<string, ToolbarMode> = {
            V: 'select',
            M: 'layout-edit',
            T: 'text-edit',
            B: 'draw-box',
            'SHIFT+B': 'draw-title',
            P: 'draw-body',
            I: 'draw-image',
          };
          const next = modeMap[key];
          if (next) {
            e.preventDefault();
            setToolbarMode(next);
          }

          const arrowMap: Record<string, { dx: number; dy: number }> = {
            ArrowUp: { dx: 0, dy: -1 },
            ArrowDown: { dx: 0, dy: 1 },
            ArrowLeft: { dx: -1, dy: 0 },
            ArrowRight: { dx: 1, dy: 0 },
          };
          const dir = arrowMap[e.key];
          if (dir && manager && selectedLayoutsRef.current.length > 0) {
            e.preventDefault();
            manager.nudgeSelectedLayouts(dir.dx, dir.dy, 1, 10, e.shiftKey);
          }
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !deleteConfirmOpen) {
        const manager = editManagerRef.current;
        if (!manager) return;
        if (manager.focusedParagraph) return;
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || (active instanceof HTMLElement && active.isContentEditable)) return;
        if (selectedLayoutsRef.current.length === 0) return;
        e.preventDefault();
        setDeleteConfirmOpen(true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Control') setCtrlPressed(false);
    };
    const handleBlur = (): void => setCtrlPressed(false);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [ctrlPressed, canUndo, canRedo, handleUndo, handleRedo, deleteConfirmOpen, handleCopy, handleCut, handlePaste, handleZIndexOrderChange]);

  return (
    <EditManagerProvider editManager={editManagerForProvider}>
    <div
      ref={rootRef}
      data-layout-editor-root
      data-role={role}
      data-toolbar-mode={toolbarMode}
      className={cn('w-full h-full flex flex-col overflow-hidden rounded-lg border', className)}
    >
      {!resourcesReady && (
        <div className="absolute inset-0 z-[100001] flex items-center justify-center bg-background">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      )}
      {!isViewer && (
        <EditorToolbar
          positionValue={selectionBoxStyle?.position ?? null}
          onPositionChange={(position): void => { handlePopoverBoxStyleChange({ position }); }}
          selectedLayoutCount={selectedLayouts.length}
          onDeleteClick={() => setDeleteConfirmOpen(true)}
          onZIndexOrderChange={handleZIndexOrderChange}
          boxStyle={selectionBoxStyle}
          onBoxStyleChange={handlePopoverBoxStyleChange}
          boxContentType={selectedLayouts.length === 1 ? selectedLayouts[0]!.contentType : null}
          editorRole={role}
          columnSetting={selectionColumnSetting}
          onColumnSettingChange={handlePopoverColumnSettingChange}
          editableWidth={selectionEditableWidth}
          textStyle={selectionTextStyle}
          onTextStyleChange={handlePopoverTextStyleChange}
          paragraphStyle={selectionParagraphStyle}
          onParagraphStyleChange={handlePopoverParagraphStyleChange}
          paragraphBoxCount={selectedLayouts.filter((l) => l.contentType === 'paragraph').length}
          imageStyle={selectionImageStyle}
          onImageStyleChange={handlePopoverImageStyleChange}
          imageBoxCount={selectedLayouts.filter((l) => l.contentType === 'image').length}
          selectionKey={buildSelectionKey(selectedLayouts)}
          activePopover={activePopover}
          onActivePopoverChange={setActivePopover}
          onDocumentSettingOpen={() => setDocumentSettingOpen(true)}
          sidebarOpen={sidebarOpen}
          onSidebarToggle={handleSidebarToggle}
          aiFitMode={aiFitMode}
          onAiFitModeChange={setAiFitMode}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          snapEnabled={snapEnabled}
          onSnapEnabledChange={setSnapEnabled}
          persistentDrawMode={persistentDrawMode}
          onPersistentDrawModeChange={setPersistentDrawMode}
        />
      )}

      <div className="flex-1 flex min-h-0">
        {!isViewer && (
          <EditorModeToolbar mode={toolbarMode} onModeChange={setToolbarMode} />
        )}
        <div ref={previewRef} className="relative flex-1 min-w-0 min-h-0 bg-muted/90">
          <div
            ref={previewScrollRef}
            className="h-full overflow-auto p-4"
            style={{ cursor: isPanning ? 'grabbing' : undefined, userSelect: isPanning ? 'none' : undefined }}
            onMouseDown={handlePanMouseDown}
          >
            <div style={{
              boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
              width: `${width * previewScale}mm`,
              height: `${height * previewScale}mm`,
            }}
            >
              <div
                style={{
                  width: `${width}mm`,
                  height: `${height}mm`,
                  transform: `scale(${previewScale})`,
                  transformOrigin: 'top left',
                }}
              >
                <LayoutProvider>
                  <LayoutDocument ref={(el: LayoutDocumentElement | null): void => {
                    layoutDocRef.current = el;
                    editManagerRef.current = el?.editManager ?? null;
                    setEditManagerForProvider(el?.editManager ?? null);
                  }} />
                </LayoutProvider>
              </div>
            </div>
          </div>

          <ZoomBar
            zoomMode={zoomMode}
            onZoomModeChange={setZoomMode}
            customZoom={customZoom}
            onCustomZoomChange={setCustomZoom}
            displayZoomPercent={displayZoomPercent}
            autoFitScale={autoFitScale}
            widthFitScale={widthFitScale}
          />

          {!isViewer && <PlaceGunPanel />}
        </div>

        {!isViewer && (
          <EditorSidebar open={sidebarOpen} rootRef={rootRef} role={role} documentData={documentData} pageInfo={pageInfo} />
        )}
      </div>

      {!isViewer && (
        <DocumentSettingDialog
          open={documentSettingOpen}
          onOpenChange={setDocumentSettingOpen}
          columnSetting={columnSetting}
          textStyle={textStyle}
          paragraphStyle={paragraphStyle}
          onConfirm={handleDocumentSettingConfirm}
          pageWidth={width}
          pageHeight={height}
          paddingTop={paddingTop}
          paddingBottom={paddingBottom}
          paddingLeft={paddingLeft}
          paddingRight={paddingRight}
        />
      )}

      {!isViewer && (
        <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>요소 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                선택된 {selectedLayouts.length}개 요소를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDeleteSelectedLayouts}>
                삭제
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      <EditorContextMenu
        open={insertContextMenu.open}
        anchorRect={insertContextMenu.anchorRect}
        items={insertContextMenu.items}
        onClose={insertContextMenu.onClose}
      />

      <EditorContextMenu
        open={editorContextMenu.open}
        anchorRect={editorContextMenu.anchorRect}
        items={editorContextMenu.items}
        onClose={editorContextMenu.onClose}
      />

      {editorContextMenu.patternDialog.type === 'element' && (
        <ElementPatternDialog
          open={editorContextMenu.patternDialog.open}
          onOpenChange={(open) => { if (!open) editorContextMenu.closePatternDialog(); }}
          onSubmit={editorContextMenu.submitElementPattern}
          onCancel={editorContextMenu.closePatternDialog}
          boxData={editorContextMenu.patternDialog.boxData}
          position={editorContextMenu.patternDialog.position}
          documentData={editorContextMenu.patternDialog.documentData}
        />
      )}
      {editorContextMenu.patternDialog.type === 'style' && (
        <StylePatternDialog
          open={editorContextMenu.patternDialog.open}
          onOpenChange={(open) => { if (!open) editorContextMenu.closePatternDialog(); }}
          textStyle={editorContextMenu.patternDialog.textStyle}
          paragraphStyle={editorContextMenu.patternDialog.paragraphStyle}
          onSubmit={editorContextMenu.submitStylePattern}
          onCancel={editorContextMenu.closePatternDialog}
        />
      )}
    </div>
    </EditManagerProvider>
  );
}