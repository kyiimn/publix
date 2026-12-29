import {
  genUUID,
  normalizeDocumentData,
  resolveLineStyle,
  type DocumentData,
  type PageData,
  type StoryData,
  type LayoutDocumentElement,
  type FrameData,
  type FrameRole,
  type FrameBorderStyle,
  type FrameBorderRadius,
  type FrameShape,
  type LineStrokeStyle,
  type LineCap,
  type LineArrowhead,
  type FramePosition,
  type TextFrameData,
  type TextData,
  type ParagraphBlockStyle,
  type ImageData,
  type InsertMode,
  type EditModeState,
  type LayoutEditModeInput,
  type TableRowHeightMode,
  type TableData,
  type BorderFace,
  type TextStyle,
  type ParagraphStyle,
  type NamedStyleDefinition,
  type CMYKColor,
  type CMYKColorSet,
  type ColorSwatchEntry,
  type ImageObjectFit,
  type TextWrapMode,
  type LayoutElement,
} from 'layout-element/react';
import {
  isLegacyCmykColor,
  isSpotSwatch,
  isSystemSwatchName,
} from '@publix/core';
import {
  LayoutTextFrameElement,
  LayoutFrameElement,
  LayoutImageElement,
  LayoutTableCellElement,
  Z_INDEX_MAX_LAYOUT,
} from 'layout-element';
import {
  ColorResolver,
  areStructuredValuesEqual,
  labD50ToSrgb,
  rgbToHex,
} from 'layout-element/engine';
import {
  DEFAULT_COLUMN_SETTING,
  type ColumnSetting,
} from '../frame/column-setting';
import { DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING, type TextStyleSetting, type ParagraphStyleSetting } from '../text-style/text-style';
import type { ToolbarMode } from '../toolbar/editor-mode-toolbar';
import type { RibbonStylePresetOption } from '../ribbon/shared';
import type { PartialFrameStyle } from '../frame';
import { normalizeTextWrapOffset, type PartialImageStyle, type TextWrapOffset, type PartialTdStyle } from '../dialog';
import { type LayoutEditorRole, PROTECTED_ROLES } from '../frame/frame-role';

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
 * @param absoluteInsertDefault - 절대 모드 토글 여부
 *   - `false`(현행): Ctrl 미누름 정적 / 누름 절대
 *   - `true`(반전): Ctrl 미누름 절대 / 누름 정적
 * @param tableRows - 표 삽입 행 수
 * @param tableCols - 표 삽입 열 수
 * @param tableFillCells - 표 삽입 셀 채움 여부
 * @param tableHeightMode - 표 생성 행 기본 높이 모드. `'at-least'`면 모든
 *   행이 자동 확장 기본, undefined면 엔진 기본(고정) — 호스트 피처
 *   (`tableAutoGrowAndSplit`) 결정값을 전달한다.
 * @returns EditManager에 적용할 insertMode, layoutEditMode, textEditMode, imageEditMode
 */
export const resolveEditState = (
  mode: ToolbarMode,  ctrlPressed: boolean,
  absoluteInsertDefault: boolean,
  tableRows?: number,
  tableCols?: number,
  tableFillCells?: boolean,
  tableHeightMode?: TableRowHeightMode,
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
      const position = (ctrlPressed !== absoluteInsertDefault) ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'frame', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-title': {
      const position = (ctrlPressed !== absoluteInsertDefault) ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-body': {
      const position = (ctrlPressed !== absoluteInsertDefault) ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'text-frame', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-image': {
      const position = (ctrlPressed !== absoluteInsertDefault) ? 'absolute' as const : 'static' as const;
      return { insertMode: { type: 'image', position }, layoutEditMode: false, textEditMode: false, imageEditMode: false };
    }
    case 'draw-table': {
      const position = (ctrlPressed !== absoluteInsertDefault) ? 'absolute' as const : 'static' as const;
      return {
        insertMode: {
          type: 'table',
          position,
          tableRows,
          tableCols,
          tableFillCells,
          ...(tableHeightMode === 'at-least' ? { tableHeightMode: 'at-least' as const } : {}),
        },
        layoutEditMode: false,
        textEditMode: false,
        imageEditMode: false,
      };
    }
    case 'draw-line':
      return {
        insertMode: { type: 'line', position: 'absolute' },
        layoutEditMode: false,
        textEditMode: false,
        imageEditMode: false,
      };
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
 *    - `ctrlPressed = (position === 'absolute') !== absoluteInsertDefault` (절대 모드 토글 반영)
 * 3. `layoutEditMode === true` → `'layout-edit'`
 *    - `layoutEditType === 'reparent'` → `ctrlPressed = true`
 * 4. 위 조건에 모두 해당하지 않으면 `'select'`
 *
 * @param state - `modeChange` 이벤트의 `mode` 필드
 * @param absoluteInsertDefault - 절대 모드 토글 여부 (resolveEditState와 동일 의미)
 * @returns `ToolbarMode`와 그 모드를 활성화했을 때의 `ctrlPressed` 여부.
 *          `ctrlPressed`는 `undefined`일 수 있으며, 이 경우 기존 `ctrlPressed` state를 유지한다.
 *
 * @example
 * ```ts
 * // 단락 더블클릭 → textEditMode=true
 * resolveToolbarModeFromModeState({ textEditMode: true, layoutEditMode: false, layoutEditType: 'move', insertMode: null }, false)
 * // → { mode: 'text-edit', ctrlPressed: undefined }
 *
 * // ESC로 삽입 취소 → 모든 모드 off
 * resolveToolbarModeFromModeState({ textEditMode: false, layoutEditMode: false, layoutEditType: 'move', insertMode: null }, false)
 * // → { mode: 'select', ctrlPressed: undefined }
 *
 * // reparent 모드 (Ctrl + 레이아웃 편집)
 * resolveToolbarModeFromModeState({ textEditMode: false, layoutEditMode: true, layoutEditType: 'reparent', insertMode: null }, false)
 * // → { mode: 'layout-edit', ctrlPressed: true }
 * ```
 */
export const resolveToolbarModeFromModeState = (
  state: EditModeState,
  absoluteInsertDefault: boolean,
): { mode: ToolbarMode; ctrlPressed: boolean | undefined } => {
  if (state.imageEditMode) {
    return { mode: 'image-edit', ctrlPressed: undefined };
  }
  if (state.textEditMode) {
    return { mode: 'text-edit', ctrlPressed: undefined };
  }
  if (state.insertMode) {
    const ctrlPressed = (state.insertMode.position === 'absolute') !== absoluteInsertDefault;
    switch (state.insertMode.type) {
      case 'frame': return { mode: 'draw-frame', ctrlPressed };
      case 'text': return { mode: 'draw-title', ctrlPressed };
      case 'text-frame': return { mode: 'draw-body', ctrlPressed };
      case 'image': return { mode: 'draw-image', ctrlPressed };
      case 'table': return { mode: 'draw-table', ctrlPressed };
      case 'line': return { mode: 'draw-line', ctrlPressed: undefined };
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
  child !== null && child !== undefined && typeof child === 'object' && (child as { type?: string }).type === 'table';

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

const withoutLock = (frame: FrameData): FrameData => {
  const next: FrameData = { ...frame };
  delete next.lock;
  return next;
};

const mapTableCellFrames = (
  table: TableData,
  mapChildren: (children: FrameData[]) => FrameData[],
): TableData => ({
  ...table,
  children: (table.children ?? []).map((row) => ({
    ...row,
    children: row.children.map((cell) => ({
      ...cell,
      children: mapChildren(cell.children),
    })),
  })),
});

export const setTableLockDeep = (table: TableData, lock: boolean): TableData =>
  mapTableCellFrames(table, (children) => children.map((child) => setFrameLockDeep(child, lock)));

const EMPTY_FRAME_ID_SET: ReadonlySet<string> = new Set();

const stripForcedFrameLocks = (
  frame: FrameData,
  preserveLockIds: ReadonlySet<string>,
): FrameData => {
  const next = frame.id !== undefined && preserveLockIds.has(frame.id)
    ? { ...frame }
    : withoutLock(frame);
  if (isFrameData(next.children)) {
    next.children = next.children.map((child) => stripForcedFrameLocks(child, preserveLockIds));
  } else if (isTableData(next.children)) {
    next.children = mapTableCellFrames(next.children, (children) =>
      children.map((child) => stripForcedFrameLocks(child, preserveLockIds)));
  }
  return next;
};

/**
 * 원본 문서에서 사용자 잠금이 걸린 프레임 id를 수집한다.
 *
 * 역할이 강제하는 잠금은 세션 중 값이 덮어써지므로, 저장 시 "강제 이전의 사용자
 * 잠금"을 복원하려면 역할 적용 전 문서(`initialPageData`)가 필요하다. 이 함수는
 * 그 원본에서 `lock: true`인 프레임 id만 모은다(중첩 프레임·표 셀 포함).
 *
 * @param children - 원본 페이지 children
 * @param ids - 누적 집합 (재귀용, 생략 시 새 집합)
 * @returns 사용자 잠금 프레임 id 집합
 * @throws 없음
 *
 * @example
 * ```ts
 * const userLocked = collectUserLockedFrameIds(initialPageData.pages[0].children ?? []);
 * stripRoleForcedLocks(children, 'layout', userLocked);
 * ```
 */
export const collectUserLockedFrameIds = (
  children: FrameData[],
  ids: Set<string> = new Set(),
): Set<string> => {
  for (const frame of children) {
    if (frame.lock === true && frame.id !== undefined) ids.add(frame.id);
    if (isFrameData(frame.children)) {
      collectUserLockedFrameIds(frame.children, ids);
    } else if (isTableData(frame.children)) {
      for (const row of frame.children.children ?? []) {
        for (const cell of row.children) collectUserLockedFrameIds(cell.children, ids);
      }
    }
  }
  return ids;
};

/**
 * 역할이 **강제한** 잠금을 저장 데이터에서 제거한다.
 *
 * 역할 강제 잠금(`viewer` 전체, `layout`/`template`의 최상위 `ad`·`header` 서브트리)은
 * 로드 시 `applyRoleToDocumentData`가 다시 계산한다. 이를 문서에 실어 보내면
 * 다른 역할 세션(예: header 편집자)이 사용자 잠금처럼 물려받아 분업이 막힌다.
 * `applyRoleToDocumentData`가 강제하지 않는 프레임의 사용자 잠금은 그대로 보존한다
 * (비보호 부모 아래의 중첩 ad/header 포함 — 그 경로는 역할이 강제하지 않는다).
 *
 * 강제 대상 안에 **역할 적용 전부터 잠겨 있던 사용자 잠금**이 있으면
 * `preserveLockIds`로 복원한다 — 역할이 값을 덮어썼기 때문에 단순 제거하면
 * ad/header 편집자가 설정한 잠금이 layout 저장에서 유실된다. viewer 저장도 같은
 * 규칙으로 원본 잠금만 남겨, 강제 전체 잠금이 문서에 기록되지 않게 한다.
 *
 * @param children - 페이지 children
 * @param role - 현재 편집 역할
 * @param preserveLockIds - 역할 적용 전부터 사용자 잠금이던 프레임 id (원본 문서에서 수집)
 * @returns 강제 잠금만 제거된 children (강제 역할이 아니면 원본 참조)
 * @throws 없음
 *
 * @example
 * // layout 저장: ad/header의 강제 잠금은 제거, 원래 사용자 잠금은 복원
 * const children = stripRoleForcedLocks(page.children ?? [], 'layout', userLockedIds);
 */
export const stripRoleForcedLocks = (
  children: FrameData[],
  role: LayoutEditorRole,
  preserveLockIds: ReadonlySet<string> = EMPTY_FRAME_ID_SET,
): FrameData[] => {
  if (role === 'viewer') {
    return children.map((child) => stripForcedFrameLocks(child, preserveLockIds));
  }
  if (role === 'layout' || role === 'template') {
    return children.map((child) =>
      child.role !== undefined && PROTECTED_ROLES.has(child.role)
        ? stripForcedFrameLocks(child, preserveLockIds)
        : child,
    );
  }
  return children;
};

export const filterByRole = (children: FrameData[], role: FrameRole): FrameData[] =>
  children.filter((child) => child.role === role);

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
 * - `'layout'` / `'template'`: 보호된 역할(ad, header)의 프레임만 강제 잠금. 나머지는
 *   문서에 저장된 사용자 잠금을 그대로 유지한다.
 * - `'header'`: 각 페이지에서 header 역할의 프레임만 표시하고 저장된 잠금을 유지
 * - `'ad'`: 각 페이지에서 ad 역할의 프레임만 표시하고 저장된 잠금을 유지
 * - `'viewer'`: 모든 프레임를 잠금 (읽기 전용 — 저장값과 무관하게 강제)
 *
 * 역할은 분업 장치다 — 역할이 강제하는 잠금은 저장값을 이기고, 역할이 강제하지
 * 않는 프레임의 사용자 잠금은 문서 상태로 보존된다. 사이드바에서 해제 가능
 * 여부는 `lockForced`(역할 강제)로 결정된다.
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
          : child,
      );
    }
    if (role === 'header') {
      return filterByRole(children, 'header');
    }
    return filterByRole(children, 'ad');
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
 * 문서 데이터에 호스트의 현재 스타일·색 리소스를 재주입한다 (host-wins 전면 교체, T8).
 *
 * 문서에 이미 `styles`/`colors`가 있어도 덮어쓴다 — 정의 편집은 어드민(DB)
 * 소유이므로 문서 로컬 정의 편집은 존재하지 않는다. 빈 배열/빈 객체는 키를
 * 소거한다 (omit-when-empty, byte-identity).
 *
 * 문서 조립(레거시 매핑 후)·`LayoutEditor` 전달 직전에 호출한다.
 * 원본은 변경하지 않는다 (복사본 반환).
 *
 * @param data   - 문서 데이터 (변이하지 않음)
 * @param styles - 명명 스타일 정의 목록 (빈 배열이면 styles 키 소거)
 * @param colors - CMYK 색상셋 (빈 객체이면 colors 키 소거)
 * @returns styles·colors가 기록된 새 문서 데이터
 *
 * @example
 * ```ts
 * const injected = applyStyleResources(pageData, presetStyles, colorSet);
 * ```
 */
export const applyStyleResources = (
  data: DocumentData,
  styles: NamedStyleDefinition[],
  colors: CMYKColorSet,
): DocumentData => {
  const result: DocumentData = { ...data };
  if (styles.length > 0) result.styles = styles;
  else delete result.styles;
  if (Object.keys(colors).length > 0) result.colors = colors;
  else delete result.colors;
  return result;
};

/**
 * 문서 열기 시점에 문서 내 `styles` 또는 `colors`가 비어 있는(0개) 항목에 한해서만
 * 어드민(호스트) 기본값을 시드(seed)한다 (document-wins with initial fallback).
 *
 * - `data.styles`가 이미 1개 이상이면 문서의 `data.styles`를 그대로 보존한다.
 * - `data.colors`가 이미 1개 이상이면 문서의 `data.colors`를 그대로 보존한다.
 * - 비어 있는 항목에 대해 시드할 어드민 값도 비어 있으면 키 자체를 생략한다(omit-when-empty).
 *
 * @param data - 원본 문서 데이터 (변이하지 않음)
 * @param adminStyles - 어드민 명명 스타일 정의 목록
 * @param adminColors - 어드민 CMYK 색상셋
 * @returns 조건부 시드가 반영된 새 문서 데이터
 */
export const seedStyleResourcesIfMissing = (
  data: DocumentData,
  adminStyles: NamedStyleDefinition[],
  adminColors: CMYKColorSet,
): DocumentData => {
  const result: DocumentData = { ...data };
  const hasDocStyles = Array.isArray(data.styles) && data.styles.length > 0;
  const hasDocColors = data.colors !== undefined && Object.keys(data.colors).length > 0;

  if (hasDocStyles) {
    result.styles = data.styles;
  } else if (adminStyles.length > 0) {
    result.styles = adminStyles;
  } else {
    delete result.styles;
  }

  if (hasDocColors) {
    result.colors = data.colors;
  } else if (Object.keys(adminColors).length > 0) {
    result.colors = adminColors;
  } else {
    delete result.colors;
  }

  return result;
};

const PROCESS_COLORANT_PREVIEW_CMYK: Readonly<Record<string, CMYKColor>> = {
  Cyan: { c: 255, m: 0, y: 0, k: 0 },
  Magenta: { c: 0, m: 255, y: 0, k: 0 },
  Yellow: { c: 0, m: 0, y: 255, k: 0 },
  Black: { c: 0, m: 0, y: 0, k: 255 },
};

const FALLBACK_PREVIEW_CMYK: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };

const isFiniteCmyk = (cmyk: unknown): cmyk is CMYKColor => {
  if (typeof cmyk !== 'object' || cmyk === null) return false;
  const candidate = cmyk as Partial<CMYKColor>;
  return (
    typeof candidate.c === 'number' && Number.isFinite(candidate.c) &&
    typeof candidate.m === 'number' && Number.isFinite(candidate.m) &&
    typeof candidate.y === 'number' && Number.isFinite(candidate.y) &&
    typeof candidate.k === 'number' && Number.isFinite(candidate.k)
  );
};

/**
 * 레거시/Base(CMYK·ICC 폴백이 있는 Lab)/Tint/Mixed-Ink 스와치를
 * CMYK(0~255 정수)로 해석한다.
 *
 * - 무프로필 간이 `Lab → sRGB → rgbToCmyk` 근사는 절대 사용하지 않는다 (WU-P16-15).
 * - `mixed-ink` 감산 혼합은 `layout-element` `ColorResolver` 단일소스에 위임한다.
 */
export const resolveSwatchPreviewCmyk = (
  entry: ColorSwatchEntry | undefined,
  allColors: CMYKColorSet,
  visited: Set<string> = new Set(),
  resolver?: ColorResolver,
): CMYKColor => {
  if (!entry || typeof entry !== 'object') {
    return { ...FALLBACK_PREVIEW_CMYK };
  }
  if (isLegacyCmykColor(entry)) {
    return {
      c: Math.round(Math.max(0, Math.min(255, entry.c))),
      m: Math.round(Math.max(0, Math.min(255, entry.m))),
      y: Math.round(Math.max(0, Math.min(255, entry.y))),
      k: Math.round(Math.max(0, Math.min(255, entry.k))),
    };
  }
  if (entry.kind === 'base') {
    if (isFiniteCmyk(entry.cmyk)) {
      return {
        c: Math.round(Math.max(0, Math.min(255, entry.cmyk.c))),
        m: Math.round(Math.max(0, Math.min(255, entry.cmyk.m))),
        y: Math.round(Math.max(0, Math.min(255, entry.cmyk.y))),
        k: Math.round(Math.max(0, Math.min(255, entry.cmyk.k))),
      };
    }
    return { ...FALLBACK_PREVIEW_CMYK };
  }
  if (entry.kind === 'tint') {
    if (typeof entry.parentName !== 'string' || visited.has(entry.parentName)) {
      return { ...FALLBACK_PREVIEW_CMYK };
    }
    const parent = Object.prototype.hasOwnProperty.call(allColors, entry.parentName)
      ? allColors[entry.parentName]
      : undefined;
    if (!parent) {
      return { ...FALLBACK_PREVIEW_CMYK };
    }
    const nextVisited = new Set(visited);
    nextVisited.add(entry.parentName);
    const parentCmyk = resolveSwatchPreviewCmyk(parent, allColors, nextVisited, resolver);
    const factor = Number.isFinite(entry.tint)
      ? Math.max(0, Math.min(100, entry.tint)) / 100
      : 0;
    return {
      c: Math.round(parentCmyk.c * factor),
      m: Math.round(parentCmyk.m * factor),
      y: Math.round(parentCmyk.y * factor),
      k: Math.round(parentCmyk.k * factor),
    };
  }
  if (entry.kind === 'mixed-ink') {
    const activeResolver = resolver ?? (() => {
      const r = new ColorResolver();
      r.init(allColors);
      return r;
    })();
    const key = Object.entries(allColors).find(([, value]) => value === entry)?.[0];
    if (key !== undefined && key !== 'default') {
      const cmyk = activeResolver.get(key);
      if (isFiniteCmyk(cmyk)) {
        return {
          c: Math.round(Math.max(0, Math.min(255, cmyk.c))),
          m: Math.round(Math.max(0, Math.min(255, cmyk.m))),
          y: Math.round(Math.max(0, Math.min(255, cmyk.y))),
          k: Math.round(Math.max(0, Math.min(255, cmyk.k))),
        };
      }
    }
    return { ...FALLBACK_PREVIEW_CMYK };
  }
  return { ...FALLBACK_PREVIEW_CMYK };
};

export type SwatchColorOption = {
  name: string;
  cyan: number;
  magenta: number;
  yellow: number;
  black: number;
  isSpot?: boolean;
  swatchKind?: 'process' | 'spot' | 'tint' | 'mixed-ink' | 'lab';
  colorModel?: 'cmyk' | 'lab';
  lab?: { l: number; a: number; b: number };
  spotName?: string;
  previewCss?: string;
};

/**
 * 문서의 `CMYKColorSet`(0~255)을 UI 컴포넌트용 `ColorOption[]`으로 변환한다.
 * `ColorResolver`를 단일소스로 사용해 화면 칩 색상(`previewCss`)과
 * `colorModel`/`lab`/`spotName`/`isSpot` 메타데이터를 손실 없이 보존한다.
 */
export const cmykColorSetToOptions = (
  colors: CMYKColorSet | undefined,
): SwatchColorOption[] => {
  if (!colors) return [];
  const resolver = new ColorResolver();
  resolver.init(colors);
  return Object.entries(colors).map(([name, entry]) => {
    const preview = resolveSwatchPreviewCmyk(entry, colors, new Set(), resolver);
    if (isLegacyCmykColor(entry)) {
      return {
        name,
        cyan: preview.c,
        magenta: preview.m,
        yellow: preview.y,
        black: preview.k,
      };
    }
    const swatchKind: SwatchColorOption['swatchKind'] =
      entry.kind === 'tint'
        ? 'tint'
        : entry.kind === 'mixed-ink'
          ? 'mixed-ink'
          : entry.colorModel === 'lab'
            ? 'lab'
            : entry.colorType === 'spot'
              ? 'spot'
              : 'process';
    const isSpot = isSpotSwatch(name, colors);
    let previewCss: string | undefined;
    if (name !== 'default') {
      try {
        previewCss = resolver.getCSSColor(name);
      } catch {
        if (
          entry.kind === 'base' &&
          entry.colorModel === 'lab' &&
          entry.lab &&
          Number.isFinite(entry.lab.l) &&
          Number.isFinite(entry.lab.a) &&
          Number.isFinite(entry.lab.b)
        ) {
          previewCss = rgbToHex(labD50ToSrgb(entry.lab));
        }
      }
    }
    return {
      name,
      cyan: preview.c,
      magenta: preview.m,
      yellow: preview.y,
      black: preview.k,
      ...(isSpot && { isSpot: true }),
      swatchKind,
      ...(entry.kind === 'base' && { colorModel: entry.colorModel }),
      ...(entry.kind === 'base' && entry.lab !== undefined && { lab: { ...entry.lab } }),
      ...(entry.kind === 'base' && entry.spotName !== undefined && { spotName: entry.spotName }),
      ...(previewCss !== undefined && { previewCss }),
    };
  });
};

/**
 * 어드민 기본 `ColorOption[]`을 기존 문서 스와치셋과 병합한다.
 * 기존 문서의 비레거시(Spot/Lab/Tint/Mixed-Ink)·시스템 스와치 및
 * 그들이 재귀적으로 참조하는 레거시 CMYK 부모 스와치를 모두 보존한다 (WU-P16-17).
 */
export const mergeAdminColorOptionsIntoCmykColorSet = (
  options: readonly { name: string; cyan: number; magenta: number; yellow: number; black: number }[],
  existingColors?: CMYKColorSet,
): CMYKColorSet => {
  const next: CMYKColorSet = {};
  if (existingColors) {
    const referencedParents = new Set<string>();
    const collectRefs = (entry: ColorSwatchEntry | undefined, visited: Set<string>): void => {
      if (!entry || typeof entry !== 'object' || isLegacyCmykColor(entry)) return;
      if (entry.kind === 'tint' && typeof entry.parentName === 'string' && !visited.has(entry.parentName)) {
        visited.add(entry.parentName);
        referencedParents.add(entry.parentName);
        if (Object.prototype.hasOwnProperty.call(existingColors, entry.parentName)) {
          collectRefs(existingColors[entry.parentName], visited);
        }
      } else if (entry.kind === 'mixed-ink' && Array.isArray(entry.components)) {
        for (const comp of entry.components) {
          if (comp && comp.type === 'spot' && typeof comp.name === 'string' && !visited.has(comp.name)) {
            visited.add(comp.name);
            referencedParents.add(comp.name);
            if (Object.prototype.hasOwnProperty.call(existingColors, comp.name)) {
              collectRefs(existingColors[comp.name], visited);
            }
          }
        }
      }
    };
    for (const entry of Object.values(existingColors)) {
      collectRefs(entry, new Set());
    }
    for (const [name, entry] of Object.entries(existingColors)) {
      if (!isLegacyCmykColor(entry) || isSystemSwatchName(name) || referencedParents.has(name)) {
        next[name] = entry;
      }
    }
  }
  for (const option of options) {
    if (Object.prototype.hasOwnProperty.call(next, option.name)) {
      continue;
    }
    next[option.name] = {
      c: option.cyan,
      m: option.magenta,
      y: option.yellow,
      k: option.black,
    };
  }
  return next;
};

/**
 * `ColorOption[]`을 문서 저장용 `CMYKColorSet`(0~255)으로 변환한다.
 * `existingColors`가 주어지면 기존 비레거시/시스템 스와치를 보존하며 병합한다.
 */
export const colorOptionsToCmykColorSet = (
  options: readonly { name: string; cyan: number; magenta: number; yellow: number; black: number }[],
  existingColors?: CMYKColorSet,
): CMYKColorSet => {
  if (existingColors) {
    return mergeAdminColorOptionsIntoCmykColorSet(options, existingColors);
  }
  return Object.fromEntries(
    options.map((c) => [c.name, { c: c.cyan, m: c.magenta, y: c.yellow, k: c.black }]),
  );
};

/**
 * 어드민 스타일 프리셋(`RibbonStylePresetOption[]`)을 문서 저장용 `NamedStyleDefinition[]`으로 변환한다.
 */
export const stylePresetsToDefinitions = (
  presets: readonly RibbonStylePresetOption[],
): NamedStyleDefinition[] =>
  presets.map((p) => ({
    name: p.name,
    ...(p.styleType === 'character' && { type: 'character' as const }),
    ...(p.sort !== undefined && { sort: p.sort }),
    ...(p.basedOn !== undefined && { basedOn: p.basedOn }),
    ...(p.styleType !== 'character' && p.nextStyle !== undefined && { nextStyle: p.nextStyle }),
    textStyle: p.textStyle,
    ...(p.styleType !== 'character' && { paragraphStyle: p.paragraphStyle }),
  }));

/**
 * 부분 스타일 객체에서 값이 `undefined`인 키를 제거하고, 남은 키가 없으면 `undefined`를 반환한다.
 */
export const sanitizePartialStyle = <T extends Record<string, unknown>>(
  style: T | undefined,
): T | undefined => {
  if (!style) return undefined;
  const entries = Object.entries(style).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries) as T;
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
  const model = textFrame.model;
  if (model) {
    return model.getCommonParagraphStyleInRange(0, model.plainText.length);
  }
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
 * 비교 필드는 `TEXT_INLINE_STYLE_FIELDS`(엔진 인라인 14종)다 — 문단 필드는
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
 * 선택된 단락들의 명명 스타일 참조를 집계한다 (4상태 모델, §6.1).
 *
 * - `undefined` = textFrame 선택 없음 (상태 A)
 * - `null` = 전원 `styleName` 없음 (상태 B)
 * - `string` = 전원 동일 `styleName` (상태 C)
 * - 참조가 서로 다르면 `mixed: true` (상태 D — 표시값은 무의미)
 *
 * @param textFrames - 선택된 단락 요소 배열
 * @returns 집계된 참조 이름과 혼합 여부
 */
export const recomputeSelectionStyleName = (
  textFrames: LayoutTextFrameElement[],
): { styleName: string | null | undefined; mixed: boolean } => {
  if (textFrames.length === 0) return { styleName: undefined, mixed: false };
  const getInfo = (tf: LayoutTextFrameElement): { name: string | null; mixed: boolean } => {
    if (tf.model) {
      const info = tf.model.getCommonBlockStyleNameInRange(0, tf.model.plainText.length);
      return { name: info.name, mixed: info.mixed };
    }
    return { name: tf.styleName ?? null, mixed: false };
  };
  const firstInfo = getInfo(textFrames[0]!);
  const first = firstInfo.name;
  let mixed = firstInfo.mixed;
  if (!mixed) {
    for (let i = 1; i < textFrames.length; i++) {
      const info = getInfo(textFrames[i]!);
      if (info.mixed || info.name !== first) {
        mixed = true;
        break;
      }
    }
  }
  return { styleName: first, mixed };
};

/**
 * 스타일 이름 매칭 정규화 (trim + 라틴 계열 case-fold, §7.5).
 *
 * 유니코드 NFKC 정규화는 하지 않는다 (의도치 않은 결합 위험). CJK는
 * `toLowerCase()`가 항등이므로 사실상 라틴 대소문자만 접힌다.
 *
 * @param name - 정규화할 스타일 이름
 * @returns 정규화된 이름 (trim + 소문자)
 */
export const normalizeStyleNameForMatch = (name: string): string => name.trim().toLowerCase();

/**
 * 두 스타일 이름이 동일한지 §7.5 규칙으로 판정한다.
 *
 * 1. 정확 일치 → true.
 * 2. 정규화 일치(trim + 라틴 case-fold) → true.
 * 3. 그 외 → false.
 *
 * 콤보 dangling 판정과 import 어댑터가 공용으로 사용하는 단일 매칭 계약이다.
 *
 * @param a - 비교할 이름
 * @param b - 비교할 이름
 * @returns 동일 이름이면 true
 */
export const styleNamesEqual = (a: string, b: string): boolean => {
  if (a === b) return true;
  return normalizeStyleNameForMatch(a) === normalizeStyleNameForMatch(b);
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
    if (selectionParagraphStyle.textAlign !== layoutParagraphStyle.textAlign) delete selectionParagraphStyle.textAlign;
    if (selectionParagraphStyle.verticalAlign !== layoutParagraphStyle.verticalAlign) delete selectionParagraphStyle.verticalAlign;
    if (selectionParagraphStyle.spaceBefore !== layoutParagraphStyle.spaceBefore) delete selectionParagraphStyle.spaceBefore;
    if (selectionParagraphStyle.spaceAfter !== layoutParagraphStyle.spaceAfter) delete selectionParagraphStyle.spaceAfter;
    if (selectionParagraphStyle.leftIndent !== layoutParagraphStyle.leftIndent) delete selectionParagraphStyle.leftIndent;
    if (selectionParagraphStyle.rightIndent !== layoutParagraphStyle.rightIndent) delete selectionParagraphStyle.rightIndent;
    if (selectionParagraphStyle.firstLineIndent !== layoutParagraphStyle.firstLineIndent) delete selectionParagraphStyle.firstLineIndent;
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
      ...(model.columnRule !== undefined && { columnRule: model.columnRule }),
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
  const firstLine = first.shape === 'line' ? resolveLineStyle(first.lineStyle) : undefined;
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
    borderRadius: first.borderRadius,
    shape: first.shape,
    ...(firstLine && {
      lineStrokeWidth: firstLine.strokeWidth,
      lineStrokeColor: firstLine.strokeColor,
      lineStrokeStyle: firstLine.strokeStyle,
      lineCap: firstLine.lineCap,
      lineStartArrow: firstLine.startArrow,
      lineEndArrow: firstLine.endArrow,
      lineArrowScale: firstLine.arrowScale,
    }),
    backgroundColor: first.backgroundColor,
    backgroundOpacity: first.backgroundOpacity,
    opacity: first.opacity ?? 1,
    position: first.position,
    zIndex: first.zIndex,
    role: first.role,
    priority: first.priority,
    rotation: first.rotation ?? 0,
    masterLayer: first.masterLayer,
    allowMasterOverride: first.allowMasterOverride,
    primaryFlow: first.primaryFlow,
  };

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
    if (!areStructuredValuesEqual(next.borderRadius, b.borderRadius)) delete next.borderRadius;
    if (next.shape !== b.shape) delete next.shape;
    if (b.shape === 'line') {
      const bLine = resolveLineStyle(b.lineStyle);
      if (next.lineStrokeWidth !== bLine.strokeWidth) delete next.lineStrokeWidth;
      if (next.lineStrokeColor !== bLine.strokeColor) delete next.lineStrokeColor;
      if (next.lineStrokeStyle !== bLine.strokeStyle) delete next.lineStrokeStyle;
      if (next.lineCap !== bLine.lineCap) delete next.lineCap;
      if (next.lineStartArrow !== bLine.startArrow) delete next.lineStartArrow;
      if (next.lineEndArrow !== bLine.endArrow) delete next.lineEndArrow;
      if (next.lineArrowScale !== bLine.arrowScale) delete next.lineArrowScale;
    } else {
      delete next.lineStrokeWidth;
      delete next.lineStrokeColor;
      delete next.lineStrokeStyle;
      delete next.lineCap;
      delete next.lineStartArrow;
      delete next.lineEndArrow;
      delete next.lineArrowScale;
    }
    if (next.backgroundColor !== b.backgroundColor) delete next.backgroundColor;
    if (next.backgroundOpacity !== b.backgroundOpacity) delete next.backgroundOpacity;
    if (next.opacity !== (b.opacity ?? 1)) delete next.opacity;
    if (next.position !== b.position) delete next.position;
    if (next.zIndex !== b.zIndex) delete next.zIndex;
    if (next.role !== b.role) delete next.role;
    if (next.priority !== b.priority) delete next.priority;
    if (next.rotation !== (b.rotation ?? 0)) delete next.rotation;
    if (next.masterLayer !== b.masterLayer) delete next.masterLayer;
    if (next.allowMasterOverride !== b.allowMasterOverride) delete next.allowMasterOverride;
    if (next.primaryFlow !== b.primaryFlow) delete next.primaryFlow;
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
    .filter((item): item is LayoutImageElement => item !== undefined && item !== null && item.type === 'image');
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
    flipX: first.flipX,
    flipY: first.flipY,
    rotation: first.rotation,
  };

  for (let i = 1; i < imageElements.length; i++) {
    const el = imageElements[i]!;
    const frame = imageFramees[i]!;
    const elIsNone = el.objectFit === 'none';
    if (next.objectFit !== el.objectFit) delete next.objectFit;
    if (next.textWrapMode !== el.textWrapMode) delete next.textWrapMode;
    if (next.flipX !== el.flipX) delete next.flipX;
    if (next.flipY !== el.flipY) delete next.flipY;
    if (next.rotation !== el.rotation) delete next.rotation;
    const elX = elIsNone ? (el.x ?? 0) : el.x;
    const elY = elIsNone ? (el.y ?? 0) : el.y;
    const elW = elIsNone ? (el.width ?? frame.absWidth) : el.width;
    const elH = elIsNone ? (el.height ?? frame.absHeight) : el.height;
    if (next.x !== elX) delete next.x;
    if (next.y !== elY) delete next.y;
    if (next.width !== elW) delete next.width;
    if (next.height !== elH) delete next.height;
    const elNormPadding = normalizeTextWrapOffset(el.textWrapOffset);
    if (next.textWrapOffset !== undefined) {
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
  for (const tf of textFrameLayouts) {
    tf.column = columnValue;
    tf.gap = gapValue;
    tf.columnRule = setting.columnRule;
  }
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
        case 'borderRadius': frame.borderRadius = value as FrameBorderRadius | undefined; break;
        case 'shape': frame.shape = value === 'rect' ? undefined : (value as FrameShape); break;
        case 'lineStrokeWidth':
          if (frame.shape === 'line' && typeof value === 'number') {
            frame.lineStyle = { ...frame.lineStyle, strokeWidth: value };
          }
          break;
        case 'lineStrokeColor':
          if (frame.shape === 'line' && typeof value === 'string') {
            frame.lineStyle = { ...frame.lineStyle, strokeColor: value };
          }
          break;
        case 'lineStrokeStyle':
          if (frame.shape === 'line' && value !== undefined) {
            frame.lineStyle = { ...frame.lineStyle, strokeStyle: value as LineStrokeStyle };
          }
          break;
        case 'lineCap':
          if (frame.shape === 'line' && value !== undefined) {
            frame.lineStyle = { ...frame.lineStyle, lineCap: value as LineCap };
          }
          break;
        case 'lineStartArrow':
          if (frame.shape === 'line' && value !== undefined) {
            frame.lineStyle = { ...frame.lineStyle, startArrow: value as LineArrowhead };
          }
          break;
        case 'lineEndArrow':
          if (frame.shape === 'line' && value !== undefined) {
            frame.lineStyle = { ...frame.lineStyle, endArrow: value as LineArrowhead };
          }
          break;
        case 'lineArrowScale':
          if (frame.shape === 'line' && typeof value === 'number') {
            frame.lineStyle = { ...frame.lineStyle, arrowScale: value };
          }
          break;
        case 'backgroundColor': frame.backgroundColor = value as string | undefined; break;
        case 'backgroundOpacity': frame.backgroundOpacity = value as number | undefined; break;
        case 'opacity': frame.opacity = value as number | undefined; break;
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
        case 'masterLayer': if (value !== undefined) frame.masterLayer = value as 'underlay' | 'overlay'; break;
        case 'allowMasterOverride': if (value !== undefined) frame.allowMasterOverride = value as boolean; break;
        case 'primaryFlow': frame.primaryFlow = value as 'text' | 'image' | undefined; break;
        default: break;
      }
    }
  }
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
    .filter((item): item is LayoutImageElement => item !== undefined && item !== null && item.type === 'image');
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
        case 'flipX': el.flipX = value as boolean; break;
        case 'flipY': el.flipY = value as boolean; break;
        case 'rotation': el.rotation = value as number; break;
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
const frameDisplayX = (frame: LayoutFrameElement): number => {
  const span = frame.engine?.crossPageSpan;
  if ((frame.position ?? 'static') === 'absolute' && span) {
    return span.renderRect.left - (frame.paddingLeft ?? 0);
  }
  return frame.left;
};

const frameDisplayY = (frame: LayoutFrameElement): number => {
  const span = frame.engine?.crossPageSpan;
  if ((frame.position ?? 'static') === 'absolute' && span) {
    return span.renderRect.top - (frame.paddingTop ?? 0);
  }
  return frame.top;
};

const frameDisplayW = (frame: LayoutFrameElement): number => {
  const span = frame.engine?.crossPageSpan;
  if (span) {
    return (frame.position ?? 'static') === 'absolute'
      ? span.spanWidthMm
      : (span.totalColumns ?? frame.width);
  }
  return frame.width;
};

const frameDisplayH = (frame: LayoutFrameElement): number => {
  const span = frame.engine?.crossPageSpan;
  if ((frame.position ?? 'static') === 'absolute' && span) {
    return span.spanHeightMm;
  }
  return frame.height;
};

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
      x: frameDisplayX(first),
      y: frameDisplayY(first),
      w: frameDisplayW(first),
      h: frameDisplayH(first),
      pt: first.paddingTop ?? 0,
      pr: first.paddingRight ?? 0,
      pb: first.paddingBottom ?? 0,
      pl: first.paddingLeft ?? 0,
      mixedPosition: false,
    };
  }

  const xSet = new Set(frames.map((b) => frameDisplayX(b)));
  const ySet = new Set(frames.map((b) => frameDisplayY(b)));
  const wSet = new Set(frames.map((b) => frameDisplayW(b)));
  const hSet = new Set(frames.map((b) => frameDisplayH(b)));
  const ptSet = new Set(frames.map((b) => b.paddingTop ?? 0));
  const prSet = new Set(frames.map((b) => b.paddingRight ?? 0));
  const pbSet = new Set(frames.map((b) => b.paddingBottom ?? 0));
  const plSet = new Set(frames.map((b) => b.paddingLeft ?? 0));

  return {
    position: firstPos,
    x: xSet.size === 1 ? frameDisplayX(first) : undefined,
    y: ySet.size === 1 ? frameDisplayY(first) : undefined,
    w: wSet.size === 1 ? frameDisplayW(first) : undefined,
    h: hSet.size === 1 ? frameDisplayH(first) : undefined,
    pt: ptSet.size === 1 ? (first.paddingTop ?? 0) : undefined,
    pr: prSet.size === 1 ? (first.paddingRight ?? 0) : undefined,
    pb: pbSet.size === 1 ? (first.paddingBottom ?? 0) : undefined,
    pl: plSet.size === 1 ? (first.paddingLeft ?? 0) : undefined,
    mixedPosition: false,
  };
};

type ColorBearingTextStyle = {
  color?: string;
  underlineColor?: string;
  breaklineColor?: string;
  outlineColor?: string;
};

const replaceColorRef = (value: string | undefined, fromName: string, toName: string): string | undefined =>
  value === fromName ? toName : value;

const renameColorInTextStyle = <T extends ColorBearingTextStyle>(
  style: T | undefined,
  fromName: string,
  toName: string,
): T | undefined => {
  if (!style) return undefined;
  const color = replaceColorRef(style.color, fromName, toName);
  const underlineColor = replaceColorRef(style.underlineColor, fromName, toName);
  const breaklineColor = replaceColorRef(style.breaklineColor, fromName, toName);
  const outlineColor = replaceColorRef(style.outlineColor, fromName, toName);
  if (
    color === style.color &&
    underlineColor === style.underlineColor &&
    breaklineColor === style.breaklineColor &&
    outlineColor === style.outlineColor
  ) {
    return style;
  }
  return {
    ...style,
    ...(color !== undefined && { color }),
    ...(underlineColor !== undefined && { underlineColor }),
    ...(breaklineColor !== undefined && { breaklineColor }),
    ...(outlineColor !== undefined && { outlineColor }),
  };
};

const renameColorInTextContent = (
  content: TextFrameData['content'] | undefined,
  fromName: string,
  toName: string,
): TextFrameData['content'] | undefined => {
  if (!Array.isArray(content)) return content;
  return content.map((run) => {
    if (typeof run === 'string' || !run.textInlineStyle) return run;
    const nextInline = renameColorInTextStyle(run.textInlineStyle, fromName, toName);
    return nextInline === run.textInlineStyle ? run : { ...run, textInlineStyle: nextInline };
  });
};

const renameColorInParagraphs = (
  paragraphs: ParagraphBlockStyle[] | undefined,
  fromName: string,
  toName: string,
): ParagraphBlockStyle[] | undefined => {
  if (!paragraphs) return undefined;
  return paragraphs.map((blk) => {
    if (!blk.textStyle) return blk;
    const nextText = renameColorInTextStyle(blk.textStyle, fromName, toName);
    return nextText === blk.textStyle ? blk : { ...blk, textStyle: nextText };
  });
};

const renameColorInBorderFaces = (
  grid: BorderFace[][],
  fromName: string,
  toName: string,
): BorderFace[][] =>
  grid.map((row) =>
    row.map((face) => (face.color === fromName ? { ...face, color: toName } : face)),
  );

const renameColorInTable = (table: TableData, fromName: string, toName: string): TableData => ({
  ...table,
  ...(table.borders !== undefined && {
    borders: {
      h: renameColorInBorderFaces(table.borders.h, fromName, toName),
      v: renameColorInBorderFaces(table.borders.v, fromName, toName),
    },
  }),
  ...(table.children !== undefined && {
    children: table.children.map((row) => ({
      ...row,
      children: row.children.map((td) => ({
        ...td,
        ...(td.backgroundColor !== undefined && {
          backgroundColor: replaceColorRef(td.backgroundColor, fromName, toName),
        }),
        ...(td.diagonalColor !== undefined && {
          diagonalColor: replaceColorRef(td.diagonalColor, fromName, toName),
        }),
        children: td.children.map((child) => renameColorInFrame(child, fromName, toName)),
      })),
    })),
  }),
});

const renameColorInFrame = (frame: FrameData, fromName: string, toName: string): FrameData => {
  let nextChildren = frame.children;
  if (Array.isArray(nextChildren)) {
    nextChildren = nextChildren.map((child) => renameColorInFrame(child, fromName, toName));
  } else if (nextChildren?.type === 'text-frame') {
    const nextTextStyle = renameColorInTextStyle(nextChildren.textStyle, fromName, toName);
    const nextParagraphs = renameColorInParagraphs(nextChildren.paragraphs, fromName, toName);
    const nextContent = renameColorInTextContent(nextChildren.content, fromName, toName);
    nextChildren = {
      ...nextChildren,
      ...(nextTextStyle !== undefined && { textStyle: nextTextStyle }),
      ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }),
      ...(nextContent !== undefined && { content: nextContent }),
    };
  } else if (nextChildren?.type === 'table') {
    nextChildren = renameColorInTable(nextChildren, fromName, toName);
  }
  return {
    ...frame,
    ...(frame.backgroundColor !== undefined && {
      backgroundColor: replaceColorRef(frame.backgroundColor, fromName, toName),
    }),
    ...(frame.borderColor !== undefined && {
      borderColor: replaceColorRef(frame.borderColor, fromName, toName),
    }),
    ...(nextChildren !== undefined && { children: nextChildren }),
  };
};

const renameColorInStories = (
  stories: StoryData[] | undefined,
  fromName: string,
  toName: string,
): StoryData[] | undefined =>
  stories?.map((story) => {
    const nextContent = renameColorInTextContent(story.content, fromName, toName);
    const nextParagraphs = renameColorInParagraphs(story.paragraphs, fromName, toName);
    return {
      ...story,
      ...(nextContent !== undefined && { content: nextContent }),
      ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }),
    };
  });

const renameColorInPage = (page: PageData, fromName: string, toName: string): PageData => ({
  ...page,
  ...(page.textStyle !== undefined && {
    textStyle: renameColorInTextStyle(page.textStyle, fromName, toName),
  }),
  ...(page.children !== undefined && {
    children: page.children.map((frame) => renameColorInFrame(frame, fromName, toName)),
  }),
  ...(page.stories !== undefined && {
    stories: renameColorInStories(page.stories, fromName, toName),
  }),
});

/**
 * CMYK 스와치 이름 변경 시 문서 내 모든 색상 참조(`styles`, `textStyle`, 프레임, 표, 스레드)를
 * 새 이름으로 일괄 치환한다.
 *
 * @param doc - 원본 문서 데이터 (변이하지 않음)
 * @param fromName - 변경 전 색상 이름
 * @param toName - 변경 후 색상 이름
 * @returns 참조가 갱신된 새 문서 데이터
 */
/**
 * `CMYKColorSet` 내부의 `tint.parentName` 및 `mixed-ink.components[i].name`(`type === 'spot'`)
 * 참조를 `fromName → toName`으로 불변 연쇄 갱신한다.
 */
export const renameSwatchReferencesInColorSet = (
  colors: CMYKColorSet,
  fromName: string,
  toName: string,
): CMYKColorSet => {
  if (!fromName || !toName || fromName === toName) return colors;
  return Object.fromEntries(
    Object.entries(colors).map(([key, entry]) => {
      if (typeof entry !== 'object' || entry === null || isLegacyCmykColor(entry)) {
        return [key, entry];
      }
      if (entry.kind === 'tint' && entry.parentName === fromName) {
        return [key, { ...entry, parentName: toName }];
      }
      if (entry.kind === 'mixed-ink' && Array.isArray(entry.components)) {
        let changed = false;
        const nextComponents = entry.components.map((comp) => {
          if (comp && comp.type === 'spot' && comp.name === fromName) {
            changed = true;
            return { ...comp, name: toName };
          }
          return comp;
        });
        return [key, changed ? { ...entry, components: nextComponents } : entry];
      }
      return [key, entry];
    }),
  );
};

export const renameColorInDocumentData = (
  doc: DocumentData,
  fromName: string,
  toName: string,
): DocumentData => {
  if (!fromName || !toName || fromName === toName) return doc;
  const nextColors = doc.colors
    ? renameSwatchReferencesInColorSet(doc.colors, fromName, toName)
    : undefined;

  const nextMixedInkGroups = doc.mixedInkGroups?.map((group) => {
    let changed = false;
    const nextInks = group.inks.map((ink) => {
      if (ink.type === 'spot' && ink.name === fromName) {
        changed = true;
        return { ...ink, name: toName };
      }
      return ink;
    });
    return changed ? { ...group, inks: nextInks } : group;
  });

  return {
    ...doc,
    ...(nextColors !== undefined && { colors: nextColors }),
    ...(nextMixedInkGroups !== undefined && { mixedInkGroups: nextMixedInkGroups }),
    ...(doc.textStyle !== undefined && {
      textStyle: renameColorInTextStyle(doc.textStyle, fromName, toName),
    }),
    ...(doc.styles !== undefined && {
      styles: doc.styles.map((s) => {
        const nextText = renameColorInTextStyle(s.textStyle, fromName, toName);
        return nextText === s.textStyle ? s : { ...s, textStyle: nextText };
      }),
    }),
    ...(doc.pages !== undefined && {
      pages: doc.pages.map((p) => renameColorInPage(p, fromName, toName)),
    }),
    ...(doc.masters !== undefined && {
      masters: doc.masters.map((m) => ({
        ...m,
        pages: m.pages.map((p) => renameColorInPage(p, fromName, toName)),
      })),
    }),
    ...(doc.stories !== undefined && {
      stories: renameColorInStories(doc.stories, fromName, toName),
    }),
  };
};

const renameListInParagraphStyle = (
  ps: ParagraphStyle | undefined,
  fromName: string,
  toName: string,
): ParagraphStyle | undefined => {
  if (!ps?.listStyle?.listName || ps.listStyle.listName !== fromName) return ps;
  return { ...ps, listStyle: { ...ps.listStyle, listName: toName } };
};

const renameListInParagraphs = (
  paragraphs: ParagraphBlockStyle[] | undefined,
  fromName: string,
  toName: string,
): ParagraphBlockStyle[] | undefined => {
  if (!paragraphs) return undefined;
  let changed = false;
  const next = paragraphs.map((blk) => {
    const nextPs = renameListInParagraphStyle(blk.paragraphStyle, fromName, toName);
    if (nextPs === blk.paragraphStyle) return blk;
    changed = true;
    return { ...blk, ...(nextPs !== undefined && { paragraphStyle: nextPs }) };
  });
  return changed ? next : paragraphs;
};

const renameListInFrame = (frame: FrameData, fromName: string, toName: string): FrameData => {
  let nextChildren = frame.children;
  if (Array.isArray(nextChildren)) {
    nextChildren = nextChildren.map((child) => renameListInFrame(child, fromName, toName));
  } else if (nextChildren?.type === 'text-frame') {
    const nextPs = renameListInParagraphStyle(nextChildren.paragraphStyle, fromName, toName);
    const nextParagraphs = renameListInParagraphs(nextChildren.paragraphs, fromName, toName);
    if (nextPs !== nextChildren.paragraphStyle || nextParagraphs !== nextChildren.paragraphs) {
      nextChildren = {
        ...nextChildren,
        ...(nextPs !== undefined && { paragraphStyle: nextPs }),
        ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }),
      };
    }
  } else if (nextChildren?.type === 'table' && nextChildren.children !== undefined) {
    nextChildren = {
      ...nextChildren,
      children: nextChildren.children.map((row) => ({
        ...row,
        children: row.children.map((td) => ({
          ...td,
          children: td.children.map((child) => renameListInFrame(child, fromName, toName)),
        })),
      })),
    };
  }
  return nextChildren === frame.children ? frame : { ...frame, children: nextChildren };
};

const renameListInStories = (
  stories: StoryData[] | undefined,
  fromName: string,
  toName: string,
): StoryData[] | undefined =>
  stories?.map((story) => {
    const nextParagraphs = renameListInParagraphs(story.paragraphs, fromName, toName);
    return nextParagraphs === story.paragraphs
      ? story
      : { ...story, ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }) };
  });

const renameListInPage = (page: PageData, fromName: string, toName: string): PageData => {
  const nextPs = renameListInParagraphStyle(page.paragraphStyle, fromName, toName);
  const nextChildren = page.children?.map((frame) => renameListInFrame(frame, fromName, toName));
  const nextStories = renameListInStories(page.stories, fromName, toName);
  return {
    ...page,
    ...(nextPs !== undefined && { paragraphStyle: nextPs }),
    ...(nextChildren !== undefined && { children: nextChildren }),
    ...(nextStories !== undefined && { stories: nextStories }),
  };
};

/**
 * 명명 목록(`DocumentData.lists`) 이름 변경 시 문서 내 모든 `listStyle.listName` 참조
 * (`paragraphStyle`, `styles`, `pages`, `masters[].pages`, `stories`, 표 셀)를 일괄 치환한다.
 */
export const renameListInDocumentData = (
  doc: DocumentData,
  fromName: string,
  toName: string,
): DocumentData => {
  if (!fromName || !toName || fromName === toName) return doc;
  const nextRootPs = renameListInParagraphStyle(doc.paragraphStyle, fromName, toName);
  return {
    ...doc,
    ...(nextRootPs !== undefined && { paragraphStyle: nextRootPs }),
    ...(doc.styles !== undefined && {
      styles: doc.styles.map((s) => {
        const nextPs = renameListInParagraphStyle(s.paragraphStyle, fromName, toName);
        return nextPs === s.paragraphStyle ? s : { ...s, ...(nextPs !== undefined && { paragraphStyle: nextPs }) };
      }),
    }),
    ...(doc.pages !== undefined && {
      pages: doc.pages.map((p) => renameListInPage(p, fromName, toName)),
    }),
    ...(doc.masters !== undefined && {
      masters: doc.masters.map((m) => ({
        ...m,
        pages: m.pages.map((p) => renameListInPage(p, fromName, toName)),
      })),
    }),
    ...(doc.stories !== undefined && {
      stories: renameListInStories(doc.stories, fromName, toName),
    }),
  };
};

/**
 * 명명 스타일의 `basedOn` 변경이 순환 참조를 유발하는지 검사한다.
 * 인앱 `NamedStyleDialog`와 어드민 `TextStylePresetEditor`가 단일 소스로 공유한다.
 */
export const wouldCreateBasedOnCycle = (
  candidateParent: string,
  targetName: string,
  sameTypeStyles: readonly { name: string; basedOn?: string }[],
): boolean => {
  if (styleNamesEqual(candidateParent, targetName)) return true;
  const visited = new Set<string>();
  let cur: string | undefined = candidateParent;
  while (cur) {
    const matched = sameTypeStyles.find((s) => styleNamesEqual(s.name, cur!));
    if (!matched) return false;
    if (styleNamesEqual(matched.name, targetName)) return true;
    if (visited.has(matched.name)) return false;
    visited.add(matched.name);
    cur = matched.basedOn;
  }
  return false;
};
