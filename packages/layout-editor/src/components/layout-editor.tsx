import * as React from 'react';
import {
  Button,
  cn,
  DensityProvider,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@publix/ui';
import { ColorRegistry, FontLoader, LayoutFrameElement } from 'layout-element';
import { formatMasterSlotSuffix } from '../lib/master-slot-label';
import { readPageDataFlushed } from '../lib/read-page-data';
import { createLogger, ErrorCode } from '@publix/core';
import { PAGE_ADD_MAX_COUNT, type LayoutOp, type ProposalMessage, type LayoutSessionScope, type PlaceGunPlaceOp } from '@publix/dto';
import { AgentApprovalDialogs } from './dialog';
import { applyLayoutOps } from '../lib/editor-commands';
import { buildDocumentSummary, findPageIdOf } from '../lib/layout-summary';
import { LayoutAgentExecutor, type BookAgentBridge } from '../lib/layout-agent-executor';
import { LayoutSessionClient, type AttachApprovalRequest } from '../lib/layout-session-client';
import { useWebMcp } from '../hooks/use-web-mcp';
import type { WebMcpToolDefinition } from '../lib/web-mcp-types';
import { BUILTIN_PANELS, type PanelRegistration } from './panel/panel-registry';
import { PanelsStateProvider } from './panel/panels-state-context';
import { resolveFeatures, type LayoutEditorFeatures } from './features/features';
import { FeaturesProvider } from './features/features-context';
import {
  PageSettingDialog,
  TextStyleDialog,
  ColumnSettingDialog,
  FrameStyleDialog,
  ImageStyleDialog,
  TdStyleDialog,
  PageAddDialog,
  DocumentSpecDialog,
  PageSpecDialog,
  PageNumberSingleDialog,
  PageRemoveConfirm,
  MasterPageDialog,
  FindReplaceDialog,
  TocDialog,
  TocStyleManagerDialog,
  FootnoteOptionsDialog,
  EndnoteOptionsDialog,
  CrossRefInsertDialog,
  IndexReferenceDialog,
  IndexGenerateDialog,
  type MasterPageDialogResult,
} from './dialog';
import type { DocumentSpec, PageAddDefaults, PageAddRequest, PageGeometrySpec, PageNumberSingleTarget } from './dialog';
import type { ColumnSetting } from './frame/column-setting';
import { computeEqualColumnWidths } from './frame/column-setting';
import type { TextStyleSetting, ParagraphStyleSetting } from './text-style/text-style';
import {
  collectCrossPageInvolvedPageIds,
  collectCrossPageSpanGroupForPage,
  pickNearestCenterIndex,
  toPageListItems,
} from './page/page-focus';
import {
  insertPages,
  nullInvalidPageNumbers,
  reorderPageAsAuto,
  setPageNumber,
  type PageData,
} from './page/page-edit-ops';
import {
  buildNewPage,
  buildPageAddDefaults,
  resolveNewPageContext,
} from './page/page-add-core';
import {
  EditManager,
  findTocInstanceForFrame,
  LayoutDocument,
  LayoutProvider,
  applyMasterToPages,
  applyPageSpecToMaster,
  applyPageSpecToPages,
  buildMasterEditViewData,
  buildRowTable,
  collectDescendantMasterIds,
  connectPrimaryTextFlow,
  createMasterPage,
  deleteMasterPage,
  detachAllMasterFramesOnPage,
  detachMasterFrameOnPage,
  duplicateMasterPage,
  genUUID,
  hasOverridableMasterFramesOnPage,
  hasOverriddenMasterFramesOnPage,
  mergeDocumentData,
  mergeMasterCanvasData,
  overrideAllMasterFramesOnPage,
  overrideMasterFrameOnPage,
  reapplyMasterPreservingContent,
  processBookDocuments,
  removeMasterLocalOverrides,
  resolveInsertedPageSlotPos,
  resolveMasterSpecTargetContext,
  resolvePageSlotPos,
  resolvePageSlotPosMap,
  resolvePageSpecTargetContext,
  setPageSectionName,
  suggestNextMasterPrefix,
  syncDocumentSpreadMargins,
  updateMasterPage,
  type BookData,
  type DataMergeOptions,
  type DataRecord,
  type DocumentData,
  type EdgeMode,
  type EditManagerEvent,
  type LayoutPreviewDetail,
  type FacingSide,
  type FrameData,
  type FramePosition,
  type LayoutDocumentElement,
  type LayoutImageElement,
  type LayoutPageElement,
  type LayoutTextFrameElement,
  type ListCounterState,
  type MasterPageData,
  type OversetTextReport,
  type ParagraphStyle,
  type PlaceGunItem,
  type TextStyle,
} from 'layout-element/react';
import { DataMergePanel, EditorSidebar, PlaceGunPanel, type EditorSidebarHandle, type PagePaneProps, type PreflightHostProps } from './pane';
import { DataMergeProvider, DataMergeOptionsDialog, MergeDialog, OversetReportDialog } from './data-merge';
import { BookProvider, type BookHostAdapter } from '../contexts';
import { loadBookDocsMap, saveBookChangedDocs } from '../lib/book-io';
import {
  computeBookRuntimeContext,
  hasDocumentNoteActivity,
  resolveInitialNamedListSeeds,
  resolveInitialNoteSeeds,
  withActiveDocumentListSeeds,
  withActiveDocumentNoteSeeds,
  type BookNoteSeedSession,
} from '../hooks/use-book-runtime-context';
import { useBookDocumentPageCounts } from '../hooks/use-book-document-page-counts';
import type { DataMergeSource } from '../lib/data-merge';
import type { PreflightIssue } from '../lib/preflight';
import { ZoomBar, type ZoomMode } from './toolbar/zoom-bar';
import { ThreadStatusChip } from './toolbar/thread-status-chip';
import { EditorRibbon } from './toolbar/editor-ribbon';
import { EditManagerProvider } from '../contexts/edit-manager-context';
import { useUnits } from '../contexts/unit-context';
import { useShortcutMetricSteps } from '../hooks/use-shortcut-metric-steps';
import { EditorModeToolbar, type ToolbarMode } from './toolbar/editor-mode-toolbar';
import {
  CanvasRuler,
  GuideContextMenuPopover,
  GuideDragPreviewOverlay,
  RULER_THICKNESS_PX,
  computeRulerSegments,
  useRulerFrameExtents,
  useGuideInteraction,
  type RulerSegment,
} from './ruler';
import { useEditorHistory } from '../hooks/use-editor-history';
import { useEditorZoom, MM_TO_PX } from '../hooks/use-editor-zoom';
import { usePageFocus } from '../hooks/use-page-focus';
import { usePageMountManager } from '../hooks/use-page-mount-manager';
import { useEditorClipboard } from '../hooks/use-editor-clipboard';
import { useEditorSelectionStyle } from '../hooks/use-editor-selection-style';
import { useLockupActions } from '../hooks/use-lockup-actions';
import { useAlignActions } from '../hooks/use-align-actions';
import { useEditorTableActions } from '../hooks/use-editor-table-actions';
import { useEditorDialogHandlers } from '../hooks/use-editor-dialog-handlers';
import { useEditorKeyboard } from '../hooks/use-editor-keyboard';
import { useFindReplace } from '../hooks/use-find-replace';
import type { FindReplaceSessionDeps } from '../lib/find-replace-session';
import { useToolbarScrollCompensation } from '../hooks/use-toolbar-scroll-compensation';
import {
  resolveEditState,
  resolveToolbarModeFromModeState,
  ensureIdsDeep,
  applyRoleToDocumentData,
  applyStyleResources,
  seedStyleResourcesIfMissing,
  cmykColorSetToOptions,
  colorOptionsToCmykColorSet,
  stylePresetsToDefinitions,
  sanitizePartialStyle,
  styleNamesEqual,
  renameColorInDocumentData,
  renameSwatchReferencesInColorSet,
  renameListInDocumentData,
  applyProgressiveRendering,
  resolveEditableRootId,
  extractColumnSetting,
  extractTextStyleSetting,
  extractParagraphStyleSetting,
  collectUserLockedFrameIds,
  stripRoleForcedLocks,
  buildSelectionKey,
  computeFrameDimensions,
  isTableData,
  isSingleContent,
} from './util/layout-editor-utils';
import { type LayoutEditorRole } from './frame/frame-role';
import { EditorContextMenu } from './context-menu/editor-context-menu';
import { beginMutationBatch, endMutationBatch, isMutationBatching } from './util/mutation-batch';
import { ElementPatternDialog } from './pattern/element-pattern-dialog';
import { StylePatternDialog } from './pattern/style-pattern-dialog';
import {
  NamedStyleDialog,
  CmykSwatchDialog,
  DefineListsDialog,
  TableInsertDialog,
} from './dialog';
import { DocumentResourcesProvider } from '../contexts';
import type { NamedStyleDefinition, CMYKColorSet, ListDefinition } from 'layout-element/react';
import type { TableBorderSide, TableBorderFaceValue, TableDiagonalSide } from './frame/table-border-utils';
import { Loader2 } from 'lucide-react';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { useEditorContextMenu, type SavePatternRequest } from '../hooks/use-editor-context-menu';
import { useInsertContextMenu } from '../hooks/use-insert-context-menu';
import type { EditorMetadata } from '../lib/editor-metadata';

const TEXT_DEBOUNCE_MS = 2000;
const MERGE_FAILED_MESSAGE = '병합을 실행할 수 없습니다.';

/** 엔진 `mergeDocumentData` 오류(영문)를 화면 표시용 한글 문구로 매핑한다. */
const MERGE_ERROR_DETAILS: ReadonlyArray<{ match: string; message: string }> = [
  { match: 'tileColumns must be a positive integer', message: '타일 열 수는 1 이상의 정수여야 합니다.' },
  { match: 'tileSpacing must be a non-negative finite number', message: '타일 간격은 0 이상의 숫자여야 합니다.' },
  { match: 'template must have at least 1 page', message: '병합할 템플릿에 페이지가 하나 이상 있어야 합니다.' },
  { match: 'recordsPerPage as a number requires a single-page template', message: '페이지당 여러 레코드(타일) 모드는 단일 페이지 템플릿에서만 사용할 수 있습니다.' },
  { match: 'recordsPerPage must be a positive integer', message: '페이지당 레코드 수는 1 이상의 정수여야 합니다.' },
];

const toMergeFailureMessage = (err: unknown): string => {
  if (!(err instanceof Error) || err.message.length === 0) return MERGE_FAILED_MESSAGE;
  const detail = MERGE_ERROR_DETAILS.find(({ match }) => err.message.includes(match));
  return detail ? `${MERGE_FAILED_MESSAGE} ${detail.message}` : MERGE_FAILED_MESSAGE;
};

const logger = createLogger('LayoutEditor');



/**
 * 페이지 배열에서 남은 프레임·문단·이미지·표 셀 내부 id를 재귀적으로 수집한다.
 *
 * 스레드 무결성 검증에서 `stories[].textFrameIds`가 제거된
 * 페이지에 속한 프레임을 잔류 참조하는지 판별하기 위해 사용한다. 중첩
 * 프레임(`FrameData[]`)과 표(`TableData`) 셀 프레임, 단일 콘텐츠(문단/이미지)
 * id를 모두 포함한다.
 *
 * @param pages - 제거 후 남은 페이지 배열
 * @returns 남은 페이지의 모든 프레임·콘텐츠 id 집합
 * @throws 없음
 */
const collectRemainingFrameIds = (pages: ReadonlyArray<PageData>): Set<string> => {
  const ids = new Set<string>();
  const walk = (frame: FrameData): void => {
    if (frame.id !== undefined) ids.add(frame.id);
    const children = frame.children;
    if (Array.isArray(children)) {
      for (const child of children) walk(child);
    } else if (isTableData(children)) {
      for (const row of children.children ?? []) {
        for (const cell of row.children) {
          for (const child of cell.children) walk(child);
        }
      }
    } else if (isSingleContent(children)) {
      if (children.id !== undefined) ids.add(children.id);
    }
  };
  for (const page of pages) {
    for (const frame of page.children ?? []) walk(frame);
  }
  return ids;
};

/**
 * 문서 콘텐츠 크기 측정 값의 동등 판정 오차(mm).
 * ResizeObserver 콜백의 float 환산 drift 무시에 사용한다.
 */
const DOC_CONTENT_SIZE_EPSILON_MM = 0.01;

/**
 * {@link LayoutEditor}의 ref를 통해 외부에서 호출할 수 있는 메서드.
 *
 * 저장·교정출력·강판·개판 등 데이터가 필요한 시점에 {@link getPageData}를
 * 호출하면, {@link LayoutEditor} 내부의 {@link LayoutDocumentElement}에서
 * 최신 `pageData`를 즉시 추출하여 반환한다. 대기 중인 rAF 동기화가
 * 있으면 취소 후 동기적으로 읽으므로 항상 최종 편집본을 보장한다.
 */
export type LayoutEditorHandle = {
  /**
   * 현재 {@link LayoutEditor}의 최신 `pageData`를 추출하여 반환한다.
   *
   * 내부적으로 `layoutPageRef.current.data`에서 직접 읽으며, 모든 페이지를
   * 페이지 수·순서 그대로 보존해 반환한다. 잠금(`lock`)은 문서 상태이므로
   * 사용자 잠금은 유지하고, 역할이 강제한 잠금만 제거한다(로드 시 재계산 —
   * `packages/layout-element/docs/EDITING_LAYOUT.md` §2.4.2).
   * `LayoutDocumentElement`가 아직 마운트되지 않았거나 리소스 초기화가
   * 완료되지 않은 경우 `null`을 반환한다.
   *
   * @returns 최신 pageData (사용자 잠금 포함), 또는 준비되지 않았으면 null
   *
   * @example
   * // 저장 버튼 클릭 시:
   * const data = editorRef.current?.getPageData();
   * if (data) {
   *   await fetchApi('/editor/page-layout/uid/save', {
   *     method: 'PUT',
   *     body: JSON.stringify({ pageData: data }),
   *   });
   * }
   */
  getPageData: () => DocumentData | null;

  /**
   * 현재 편집기 UI 상태를 {@link EditorMetadata}로 추출하여 반환한다.
   *
   * 편집 모드, 선택된 요소 ID, 확대/축소 상태, 스크롤 위치,
   * 사이드바 열림 상태 및 활성 탭, 사이드바 패널 검색 조건 등을
   * 포함한다. 저장 시 `pageData._editorMetadata`에 포함하여
   * 다음 열기 시 UI를 복원하는 데 사용한다.
   *
   * 지면편집·광고지면편집에서만 사용한다.
   * 미리보기·지면모니터링에서는 사용하지 않는다.
   *
   * @returns 현재 편집기 UI 상태 메타데이터
   *
   * @example
   * // 저장 시 메타데이터 포함:
   * const data = editorRef.current?.getPageData();
   * const metadata = editorRef.current?.getEditorMetadata();
   * if (data && metadata) {
   *   data._editorMetadata = metadata;
   *   await fetchApi(`/editor/page-layout/${uid}/save`, {
   *     method: 'PUT',
   *     body: JSON.stringify({ pageData: data }),
   *   });
   * }
   */
  getEditorMetadata: () => EditorMetadata;

  /**
   * 편집 중 스타일셋(명명 스타일 정의·색)을 비파괴로 즉시 반영한다.
   *
   * `initialPageData` prop을 갈아끼우지 않으므로 `resetHistory()`(undo/redo)가
   * 호출되지 않고, 포커스·커서·진행 중 편집도 보존된다. 엔진의
   * `LayoutDocumentElement.updateStyleResources`에 위임해 `styles`/`colors`만
   * 교체하고, React state(`pageData`)와 리본 선택/유효 스타일 표시를 즉시
   * 재계산한다.
   *
   * @param styles - 새 명명 스타일 정의 목록
   * @param colors - 새 CMYK 색상셋
   * @returns 없음
   *
   * @example
   * editorRef.current?.updateStyleResources(presetStyles, colorSet);
   */
  updateStyleResources: (styles: NamedStyleDefinition[], colors: CMYKColorSet) => void;

  /**
   * 현재 문서를 주어진 전체 문서로 교체한다(undo 가능).
   *
   * `initialPageData` prop을 갈아끼우지 않으므로 `resetHistory()`가 호출되지 않고,
   * 직전 문서가 undo 스택에 남아 병합 결과 교체 등을 undo/redo로 되돌릴 수 있다.
   * 데이터 병합의 "현재 문서 교체"처럼 호스트가 문서를 통째로 교체할 때 사용한다.
   * 문서 로드와 같은 관문(id 보장·역할 적용·사용자 잠금 수집)을 거치며, 교체 전 문서의
   * 선택/포커스는 해제되고 dirty 신호(`onDirtyChange`)가 발화된다.
   *
   * @param data - 교체할 전체 문서
   * @returns 없음
   *
   * @example
   * editorRef.current?.replaceDocument(merged);
   */
  replaceDocument: (data: DocumentData) => void;

  /**
   * 북 전체 장문(목차·색인·상호참조) 갱신을 수행한다.
   *
   * 비활성 문서는 `BookHostAdapter`로 로드해 갱신 후 저장하고, 활성 문서는 현재 편집
   * 데이터를 기준으로 갱신해 `replaceDocument`로 편집기에 반영한다(1 Undo 스냅샷).
   * 호스트 저장 핸들러에서 `autoUpdatePageAndSectionNumbers !== false`일 때 호출한다.
   *
   * @returns 갱신된 문서 수
   * @throws 없음 — 문서 로드 실패(누락)는 건너뛴다
   *
   * @example
   * await editorRef.current?.refreshBookDocuments();
   */
  refreshBookDocuments: () => Promise<number>;
};

type LayoutEditorProps = {
  initialPageData: DocumentData;
  /**
   * 편집으로 인해 문서가 변경되었을 때 호출된다.
   * 데이터 본체는 전달하지 않고 dirty 신호만 보낸다.
   * 외부에서 데이터가 필요한 시점에 `ref.current.getPageData()`를 호출한다.
   */
  onDirtyChange?: () => void;
  role?: LayoutEditorRole;
  className?: string;
  /**
   * 요소/스타일 패턴 저장 핸들러 (우클릭 컨텍스트 메뉴 → 패턴 저장 다이얼로그).
   * 호스트 도메인(예: 신문 매체 스코프 `/editor/page-pattern`)이 주입한다.
   */
  onSavePattern?: (request: SavePatternRequest) => Promise<void>;
  /**
   * 데이터 소스 선택 핸들러(선택). 주입 시 리본의 "데이터소스" 버튼이
   * 로컬 CSV 파일 피커 대신 이 콜백을 호출한다.
   */
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  /**
   * 데이터 병합 출력 핸들러. 병합 다이얼로그 제출 시 `mergeDocumentData` 결과를 전달한다.
   * 호스트가 새 지면 저장·현재 문서 교체·내보내기를 결정한다 (InDesign "새 문서 생성" 대응).
   */
  onMergeOutput?: (mergedDocument: DocumentData, meta: { recordCount: number }) => void;
  /**
   * 병합 결과의 오버셋(넘침) 리포트 계산 콜백. 호스트가 폰트·색상 리소스로
   * `detectOversetText`를 실행해 정확한 리포트를 반환한다. 미주입 시 병합 다이얼로그의
   * 오버셋 체크박스를 비노출한다.
   */
  onReportOverset?: (mergedDocument: DocumentData) => OversetTextReport | Promise<OversetTextReport>;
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
  /**
   * 이전 편집 세션에서 저장된 UI 상태 메타데이터.
   * 지면편집·광고지면편집에서 열 때 복원에 사용한다.
   * 미리보기·지면모니터링에서는 전달하지 않는다.
   * 마운트 시점에만 참조한다.
   */
  initialEditorMetadata?: EditorMetadata;
  /**
   * 레이아웃 세션을 열 지면 uid. 지정하면 사람 편집 중 에이전트(MCP) 연동 WS가 열린다.
   * 미리보기·뷰어 모드에서는 전달하지 않는다.
   */
  layoutSessionLayoutUid?: string;
  /**
   * layout 세션 WebSocket URL 리졸버. `layoutSessionLayoutUid`가 있을 때 세션을 열며,
   * 전달하면 기본 위치 기반 리졸버 대신 사용한다 (배포 환경별 origin 주입).
   */
  layoutSessionResolveWsUrl?: () => string;
  /**
   * 사이드바 탭으로 조립할 패널 등록 목록 (순서대로 노출).
   * 미전달 시 {@link BUILTIN_PANELS}(page/frame)만 사용한다.
   */
  panels?: PanelRegistration[];
  /**
   * `placeGun.place` op의 sourceUid로 콘텐츠를 fetch해 PlaceGun 항목을 만든다.
   * 호스트(desk 도메인)가 주입한다 — 미주입 시 place op는 에러로 강등된다.
   */
  resolvePlaceGunItem?: (op: PlaceGunPlaceOp) => Promise<PlaceGunItem>;
  /**
   * 편집기 피처 구성(멀티 페이지·걸침 프레임 등). 미전달 시 기본값(전부 ON)을 따른다.
   */
  features?: LayoutEditorFeatures;
  /**
   * 사이드바 기본 활성 탭. 저장된 `sidebarTab`이 없을 때 사용하며, 역할별 기본값은 호스트가 전달한다.
   */
  defaultSidebarTab?: string;
  /**
   * 브라우저 WebMCP(`navigator.modelContext`) 툴 노출 여부.
   * 미지정 시 편집 모드(`!isViewer`)에서 자동 활성화한다.
   */
  webMcpEnabled?: boolean;
  /**
   * 호스트 앱이 WebMCP에 추가 등록할 도메인 툴(예: 콘텐츠 조회, Place Gun) 목록 또는 팩토리.
   */
  webMcpExtraTools?:
    | readonly WebMcpToolDefinition[]
    | ((executor: LayoutAgentExecutor) => readonly WebMcpToolDefinition[]);
  /**
   * 북 호스트 어댑터. 전달 시 북 패널·런타임 번호 컨텍스트가 활성화된다.
   * 미전달 시 기존 단일 문서 동작과 100% 동일하다.
   */
  bookAdapter?: BookHostAdapter;
};

/**
 * 프리플라이트 이슈 대상 프레임을 선택하고, 선택된 프레임의 DOM 요소를 반환한다.
 *
 * 대상 프레임(또는 그 조상)이 잠겨 있어 `selectLayoutExclusive`가 `false`를 반환하면
 * DOM을 상위로 거슬러 올라가 가장 가까운 선택 가능한 프레임으로 폴백한다.
 *
 * @param editManager - 레이아웃 편집 관리자
 * @param targetFrameId - 우선 선택할 프레임 ID
 * @returns 선택된 프레임 DOM 요소 (선택 실패 시 null)
 */
const selectPreflightIssueTarget = (
  editManager: EditManager,
  targetFrameId: string,
): HTMLElement | null => {
  if (editManager.selectLayoutExclusive(targetFrameId)) {
    return editManager.pageEl.querySelector<HTMLElement>(`#${CSS.escape(targetFrameId)}`);
  }
  const targetEl = editManager.pageEl.querySelector<HTMLElement>(`#${CSS.escape(targetFrameId)}`);
  let ancestor: HTMLElement | null = targetEl?.parentElement ?? null;
  while (ancestor) {
    if (ancestor instanceof LayoutFrameElement && editManager.isFrameSelectable(ancestor)) {
      editManager.selectLayoutExclusive(ancestor.id);
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  return null;
};

export const LayoutEditor = React.forwardRef<LayoutEditorHandle, LayoutEditorProps>(({
  initialPageData,
  onDirtyChange,
  role = 'layout',
  className,
  onSavePattern,
  initialZoomMode = 'width',
  initialCustomZoom = 100,
  initialEditorMetadata,
  layoutSessionLayoutUid,
  layoutSessionResolveWsUrl,
  panels,
  resolvePlaceGunItem,
  features,
  onSelectDataSource,
  onMergeOutput,
  onReportOverset,
  defaultSidebarTab,
  webMcpEnabled,
  webMcpExtraTools,
  bookAdapter,
}, ref): React.ReactElement => {
  const isViewer = role === 'viewer';
  const resolvedFeatures = React.useMemo(() => resolveFeatures(features), [features]);
  const [panelStates, setPanelStates] = React.useState<Record<string, unknown>>(
    initialEditorMetadata?.panelStates ?? {},
  );
  // 새 문서의 메타데이터(initialEditorMetadata 변경)가 주입되면 패널 상태를 동기화한다.
  React.useEffect(() => {
    setPanelStates(initialEditorMetadata?.panelStates ?? {});
  }, [initialEditorMetadata]);
  const handlePanelStateChange = React.useCallback((key: string, value: unknown): void => {
    setPanelStates((prev) => ({ ...prev, [key]: value }));
  }, []);
  const [resourcesReady, setResourcesReady] = React.useState(false);
  const [pageData, setDocumentData] = React.useState<DocumentData>(() =>
    applyRoleToDocumentData(ensureIdsDeep(initialPageData), role),
  );
  /** 스타일/색 리소스 갱신 버전 — EditorRibbon이 색·폰트 옵션을 재로드하게 한다. */
  const [resourcesVersion, setResourcesVersion] = React.useState(0);
  /** 역할 적용 전 원본에서 사용자 잠금이던 프레임 id (주입 데이터와 같은 id 기준). */
  const userLockedFrameIdsRef = React.useRef<ReadonlySet<string>>(new Set());
  /**
   * `replaceDocument`로 교체된 문서와 그 시점의 `initialPageData` 참조.
   * `initialPageData` effect가 `role`/`resourcesReady` 변화로 재실행될 때 교체 이전의 prop
   * 문서로 되돌아가지 않도록, 같은 prop 아래에서는 교체된 문서를 기준 문서로 사용한다.
   */
  const replacedDocumentRef = React.useRef<{ initial: DocumentData; doc: DocumentData } | null>(null);
  const layoutPageRef = React.useRef<LayoutDocumentElement>(null);
  const editManagerRef = React.useRef<EditManager | null>(null);
  const [editManagerForProvider, setEditManagerForProvider] = React.useState<EditManager | null>(null);
  const layoutSessionClientRef = React.useRef<LayoutSessionClient | null>(null);
  const revisionRef = React.useRef(0);
  const documentDataRef = React.useRef<DocumentData>(pageData);
  const ensureMountedRef = React.useRef<(id: string) => void>(() => { });
  const attachResolverRef = React.useRef<((scope: LayoutSessionScope | null) => void) | null>(null);
  const proposalResolverRef = React.useRef<((approved: boolean) => void) | null>(null);
  const undoRef = React.useRef<() => void>(() => { });
  const lastSnapshotRef = React.useRef<(() => { id: string; actor: string } | null)>(() => null);
  const [layoutSessionAttachRequest, setLayoutSessionAttachRequest] = React.useState<AttachApprovalRequest | null>(null);
  const [layoutSessionProposal, setLayoutSessionProposal] = React.useState<ProposalMessage | null>(null);
  const { units } = useUnits();
  useShortcutMetricSteps(editManagerForProvider, units);
  /**
   * rAF flush에서 읽은 `element.data`의 reference를 저장한다.
   * `initialPageData` effect가 편집 기원의 데이터 변경에 의해 재실행될 때,
   * `element.data = applied` 재주입을 suppress하기 위한 가드로 사용한다.
   * element가 이미 해당 데이터를 반영하고 있으면 재주입이 전체 트리 reconcile을
   * 유발하므로 성능 병목이 된다.
   */
  const lastSyncedElementDataRef = React.useRef<DocumentData | null>(null);

  /**
   * LayoutDocumentElement에서 일관 스냅샷으로 data를 읽는다 (flush-then-read).
   * 엔진 dirty 시 `DirtyPendingError`를 throw하는 계약(자가 치유 없음)을 따르며,
   * 읽기 전 `ensureCommitted` + 편집 중 단락 `flushRender`를 수행한다.
   *
   * @param element - LayoutDocumentElement
   * @returns element.data (flush 후 보장된 최신값)
   */
  const readElementDataSafe = React.useCallback((element: LayoutDocumentElement): DocumentData => {
    return readPageDataFlushed(element);
  }, []);
  /**
   * rAF 배치: 한 프레임 내에 여러 mutation 이벤트가 발생하면
   * element.data → setDocumentData → pushSnapshot
   * 파이프라인을 최초 1회만 실행하고, 이후 이벤트는 dirty flag만 올린다.
   * rAF 콜백에서 dirty flag를 확인하여 flush 시 최신 data를 한 번만 읽는다.
   */
  const pendingSyncRafRef = React.useRef<number | null>(null);
  const dirtyDataRef = React.useRef(false);

  /**
   * textChange 이벤트의 debounce 타이머 ID.
   * 타이핑 중에는 2초 동안 element.data 추출/emit/pushSnapshot을 지연하고,
   * 타이핑이 멈추면 한 번만 실행하여 부하를 줄인다.
   * 비텍스트 mutation이나 undo/redo/getPageData 호출 시 즉시 flush된다.
   */
  const textDebounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /** textChange debounce가 대기 중인지 여부. flush 분기용. */
  const textDebouncingRef = React.useRef(false);
  const width = pageData.width;
  const height = pageData.height;
  const paddingTop = pageData.paddingTop ?? 0;
  const paddingBottom = pageData.paddingBottom ?? 0;
  const paddingLeft = pageData.paddingLeft ?? 0;
  const paddingRight = pageData.paddingRight ?? 0;
  const bleedTop = pageData.bleedTop ?? 0;
  const bleedRight = pageData.bleedRight ?? 0;
  const bleedBottom = pageData.bleedBottom ?? 0;
  const bleedLeft = pageData.bleedLeft ?? 0;
  const previewRef = React.useRef<HTMLDivElement>(null);
  const previewScrollRef = React.useRef<HTMLDivElement>(null);
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const [pageSettingOpen, setPageSettingOpen] = React.useState(false);
  /** 면 설정 다이얼로그의 대상 페이지 지오메트리 — 다이얼로그 열림 시 포커스 페이지에서 채운다. */
  const [pageSettingTarget, setPageSettingTarget] = React.useState<{
    pageNumber: number | null;
    width: number;
    height: number;
    paddingTop: number;
    paddingRight: number;
    paddingBottom: number;
    paddingLeft: number;
    bleedTop: number;
    bleedRight: number;
    bleedBottom: number;
    bleedLeft: number;
    styleName?: string;
  } | null>(null);
  /**
   * 면 설정 다이얼로그의 적용 대상 페이지 id 목록.
   * 패널 다중 선택이 있으면 그 목록, 없으면 포커스 페이지 단일.
   */
  const [pageSettingTargetIds, setPageSettingTargetIds] = React.useState<string[]>([]);

  // ── 페이지 추가/제거/순서변경/면번호 편집 상태 (ARCHITECTURE.md "Page Management") ──
  /** 페이지 추가 사양 다이얼로그 열림 상태. */
  const [pageAddOpen, setPageAddOpen] = React.useState(false);
  /** 페이지 추가 다이얼로그 초기값(현재 문서 사양) — 열릴 때 flush하여 채운다. */
  const [pageAddDefaults, setPageAddDefaults] = React.useState<PageAddDefaults | null>(null);
  /** 문서 규격 설정 다이얼로그 열림 상태 및 초기값. */
  const [documentSpecOpen, setDocumentSpecOpen] = React.useState(false);
  const [documentSpecDefaults, setDocumentSpecDefaults] = React.useState<PageAddDefaults | null>(null);
  /** 문서 규격 다이얼로그의 펼침면·출력 모드 초기값 (열릴 때 flush하여 채운다). */
  const [documentSpecSpreadPages, setDocumentSpecSpreadPages] = React.useState(1);
  const [documentSpecOutputMode, setDocumentSpecOutputMode] = React.useState<'pages' | 'spreads'>('pages');
  /** 단일 페이지 번호 수정 대상 (id·현재 번호·최소 허용 번호). */
  const [pageNumberTarget, setPageNumberTarget] = React.useState<PageNumberSingleTarget | null>(null);
  /** 페이지 규격 설정 다이얼로그 대상 (선택 페이지들 또는 마스터). */
  const [pageSpecTarget, setPageSpecTarget] = React.useState<
    | {
        kind: 'pages';
        pageIds: string[];
        initialGeometry: PageGeometrySpec;
        edgeMode: EdgeMode;
        previewFacingSide: FacingSide;
        previewColumns: number[];
        previewGap: number;
        previewTextStyle: TextStyle;
        previewParagraphStyle: ParagraphStyle;
        targetLabel: string;
      }
    | {
        kind: 'master';
        masterId: string;
        slotIndex?: number;
        applyToAllLabel?: string;
        defaultApplyToAll?: boolean;
        initialGeometry: PageGeometrySpec;
        edgeMode: EdgeMode;
        previewFacingSide: FacingSide;
        previewColumns: number[];
        previewGap: number;
        previewTextStyle: TextStyle;
        previewParagraphStyle: ParagraphStyle;
        targetLabel: string;
      }
    | null
  >(null);
  const [editingContext, setEditingContext] = React.useState<
    { kind: 'document' } | { kind: 'master'; masterId: string }
  >({ kind: 'document' });
  const editingContextRef = React.useRef(editingContext);
  editingContextRef.current = editingContext;
  const [masterDialogState, setMasterDialogState] = React.useState<
    { mode: 'create' } | { mode: 'edit'; masterId: string } | null
  >(null);
  /** 제거 확인 대상 (ids·유효 면번호·걸침 경고 여부). */
  const [pendingRemove, setPendingRemove] = React.useState<{
    ids: string[];
    pageNumbers: number[];
    hasCrossPage: boolean;
  } | null>(null);
  /** 순서변경 걸침 경고 대기 (드롭 확정된 전체 id 순서 + 드래그된 페이지 id). */
  const [pendingReorder, setPendingReorder] = React.useState<{
    orderedIds: string[];
    draggedPageId: string;
  } | null>(null);
  /** 페이지 추가·이동 후 포커스할 페이지 id (focusPages 반영 시 1회 소비). */
  const pendingFocusPageIdRef = React.useRef<string | null>(null);

  const [columnSetting, setColumnSetting] = React.useState<ColumnSetting>(() =>
    extractColumnSetting(pageData),
  );
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>(() =>
    extractTextStyleSetting(pageData),
  );
  const [paragraphStyle, setParagraphStyle] =
    React.useState<ParagraphStyleSetting>(() => extractParagraphStyleSetting(pageData));

  const [sidebarOpen, setSidebarOpen] = React.useState(
    initialEditorMetadata?.sidebarOpen ?? (role !== 'header' && role !== 'template'),
  );
  const sidebarRef = React.useRef<EditorSidebarHandle>(null);
  const handleSidebarToggle = React.useCallback((): void => {
    setSidebarOpen((prev) => !prev);
  }, []);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const [toolbarMode, setToolbarMode] = React.useState<ToolbarMode>(
    initialEditorMetadata?.toolbarMode ?? 'select',
  );
  const toolbarModeRef = React.useRef<ToolbarMode>(toolbarMode);
  const activePageIdRef = React.useRef<string | null>(null);
  const [ctrlPressed, setCtrlPressed] = React.useState(false);
  const [snapEnabled, setSnapEnabled] = React.useState(
    initialEditorMetadata?.snapEnabled ?? true,
  );
  const [absoluteInsertDefault, setAbsoluteInsertDefault] = React.useState(
    initialEditorMetadata?.absoluteInsertDefault ?? resolvedFeatures.absoluteInsertDefault,
  );
  // modeChange 리스너가 토글 전환 직후 동기 발화되는 insertMode setter와 경합하지
  // 않도록 항상 최신 값을 참조한다 (리렌더 시점에 즉시 갱신하는 latest-ref 패턴).
  const absoluteInsertDefaultRef = React.useRef(absoluteInsertDefault);
  absoluteInsertDefaultRef.current = absoluteInsertDefault;
  const [persistentDrawMode, setPersistentDrawMode] = React.useState(false);
  const [showPlaceholderBorders, setShowPlaceholderBorders] = React.useState(
    initialEditorMetadata?.showPlaceholderBorders ?? true,
  );
  const [showThreadConnectors, setShowThreadConnectors] = React.useState(
    initialEditorMetadata?.showThreadConnectors ?? true,
  );
  const [showRulers, setShowRulers] = React.useState(
    initialEditorMetadata?.showRulers ?? true,
  );
  const [isPreviewMode, setIsPreviewMode] = React.useState(false);
  const previewSnapshotRef = React.useRef<{
    showPlaceholderBorders: boolean;
    showRulers: boolean;
    showThreadConnectors: boolean;
  } | null>(null);
  const [dragSpanPageIds, setDragSpanPageIds] = React.useState<string[]>([]);
  const [guideRevision, setGuideRevision] = React.useState(0);
  const topRulerRef = React.useRef<HTMLDivElement>(null);
  const leftRulerRef = React.useRef<HTMLDivElement>(null);
  const [rulerSegments, setRulerSegments] = React.useState<{ x: RulerSegment[]; y: RulerSegment[] }>({ x: [], y: [] });
  // 스레드/오버셋 관련 파생 상태(리본 버튼·오버셋 칩)의 재계산 트리거.
  // 선택 변경이 아닌 threadChange/textChange/layoutResize/undo 후에도 반영되도록
  // 선택 키와 별도의 리비전 카운터로 구동한다.
  const [threadRevision, setThreadRevision] = React.useState(0);
  const [threadConfirm, setThreadConfirm] = React.useState<{ sourceId: string; targetId: string } | null>(null);
  const persistentDrawModeRef = React.useRef(persistentDrawMode);
  React.useEffect(() => { persistentDrawModeRef.current = persistentDrawMode; }, [persistentDrawMode]);

  const [tableInsertDialogOpen, setTableInsertDialogOpen] = React.useState(false);
  const [tableRows, setTableRows] = React.useState(3);
  const [tableCols, setTableCols] = React.useState(3);
  const [tableFillCells, setTableFillCells] = React.useState(true);

  const [flipLayoutConfirmOpen, setFlipLayoutConfirmOpen] = React.useState(false);
  const flipTargetIdRef = React.useRef<string | undefined>(undefined);
  const [namedStyleDialogState, setNamedStyleDialogState] = React.useState<{
    open: boolean;
    initialTab: 'paragraph' | 'character';
    initialStyleName: string | null;
  }>({ open: false, initialTab: 'paragraph', initialStyleName: null });
  const [cmykSwatchDialogOpen, setCmykSwatchDialogOpen] = React.useState(false);
  const [defineListsDialogOpen, setDefineListsDialogOpen] = React.useState(false);
  const [tocDialogOpen, setTocDialogOpen] = React.useState(false);
  const [tocStylesDialogOpen, setTocStylesDialogOpen] = React.useState(false);
  const [mergeDialogOpen, setMergeDialogOpen] = React.useState(false);
  const [placementDialogOpen, setPlacementDialogOpen] = React.useState(false);
  const [oversetDialogOpen, setOversetDialogOpen] = React.useState(false);
  const [oversetReport, setOversetReport] = React.useState<OversetTextReport | null>(null);
  const [footnoteOptionsDialogOpen, setFootnoteOptionsDialogOpen] = React.useState(false);
  const [endnoteOptionsDialogOpen, setEndnoteOptionsDialogOpen] = React.useState(false);
  const [crossRefInsertDialogOpen, setCrossRefInsertDialogOpen] = React.useState(false);
  const [indexRefDialogOpen, setIndexRefDialogOpen] = React.useState(false);
  const [indexGenDialogOpen, setIndexGenDialogOpen] = React.useState(false);

  const readMergedDocumentData = React.useCallback((element: LayoutDocumentElement): DocumentData => {
    const canvasData = readElementDataSafe(element);
    const ctx = editingContextRef.current;
    if (ctx.kind !== 'master') return canvasData;
    return mergeMasterCanvasData(documentDataRef.current, ctx.masterId, canvasData);
  }, [readElementDataSafe]);

  const projectDocumentForElement = React.useCallback((fullDoc: DocumentData): DocumentData => {
    const ctx = editingContextRef.current;
    if (ctx.kind !== 'master') return fullDoc;
    const view = buildMasterEditViewData(fullDoc, ctx.masterId);
    if (view !== null) return view;
    editingContextRef.current = { kind: 'document' };
    setEditingContext({ kind: 'document' });
    return fullDoc;
  }, []);

  const syncDocumentStateRefs = React.useCallback((nextDoc: DocumentData): void => {
    documentDataRef.current = nextDoc;
    lastSyncedElementDataRef.current = nextDoc;
    setDocumentData(nextDoc);
  }, []);

  /**
   * 전체 문서(`nextDoc`)를 현재 편집 컨텍스트(`editingContextRef`)에 맞게 투영하여
   * `LayoutDocumentElement`에 주입하고, ref/React state에는 원본 전체 문서를 동기화한다.
   *
   * `element.data` 직접 대입의 단일 진입점으로 사용하여 마스터 편집 중
   * 일반 페이지가 캔버스에 노출되거나 마스터를 덮어쓰는 현상을 방지한다.
   */
  const writeDocumentToElement = React.useCallback((
    element: LayoutDocumentElement,
    nextDoc: DocumentData,
    options?: { progressive?: boolean; reReadFromElement?: boolean },
  ): DocumentData => {
    documentDataRef.current = nextDoc;
    const viewDoc = projectDocumentForElement(nextDoc);
    if (options?.progressive !== false) {
      applyProgressiveRendering(element, viewDoc);
    }
    element.data = viewDoc;
    const synced = options?.reReadFromElement ? readMergedDocumentData(element) : nextDoc;
    syncDocumentStateRefs(synced);
    return synced;
  }, [projectDocumentForElement, readMergedDocumentData, syncDocumentStateRefs]);

  /**
   * 호스트 문서를 편집기 주입용으로 준비한다 — id 보장 → (역할 적용 전) 사용자 잠금 수집 → 역할 적용.
   *
   * 문서 로드(`initialPageData` effect)와 문서 교체({@link replaceDocument})의 단일 관문이다.
   * 역할이 강제하는 잠금은 세션 중 값이 덮어써지므로, 저장 시 사용자 잠금만 복원할 수 있도록
   * 역할 적용 전 문서에서 잠금 id를 수집한다.
   *
   * @param data - 역할 강제 잠금이 없는 호스트 문서
   * @returns `applied`: 엔진에 주입할 문서, `userLockedIds`: 역할 적용 전 사용자 잠금 프레임 id
   */
  const prepareHostDocument = React.useCallback((data: DocumentData): { applied: DocumentData; userLockedIds: Set<string> } => {
    const base = ensureIdsDeep(data);
    const userLockedIds = new Set<string>();
    for (const page of base.pages ?? []) {
      if (Array.isArray(page.children)) collectUserLockedFrameIds(page.children, userLockedIds);
    }
    return { applied: applyRoleToDocumentData(base, role), userLockedIds };
  }, [role]);

  /**
   * 역할 강제 잠금을 제거한 호스트 문서를 만든다 (저장·병합 입력 경계).
   *
   * 다중 페이지 문서의 모든 페이지를 그대로 유지한다 — `pages[0]`만 쓰면 2번째 이후
   * 페이지가 유실된다. 역할 강제 잠금은 로드 시 {@link prepareHostDocument}가 재계산하므로
   * 호스트로 나가는 문서에서는 제거하고, 사용자 잠금만 남긴다.
   *
   * @param doc - 엔진에서 읽은 현재 문서
   * @returns 강제 잠금이 제거된 문서
   */
  const stripForcedLocksFromDocument = React.useCallback((doc: DocumentData): DocumentData => {
    const pages = (doc.pages ?? []).map((page) => ({
      ...page,
      ...(Array.isArray(page.children) && {
        children: stripRoleForcedLocks(page.children, role, userLockedFrameIdsRef.current),
      }),
    }));
    return { ...doc, pages };
  }, [role]);

  /**
   * `initialPageData` prop이 변경되면 LayoutDocumentElement의 data를
   * 업데이트하여 외부 상태 변경이 즉시 반영되도록 한다.
   *
   * 편집 기원 가드: 부모가 새 `initialPageData` prop reference를 전달하면 이 effect가 재실행된다.
   * 이때 element가 이미 해당 데이터를 반영하고 있으면 `element.data = applied`가
   * 불필요하게 전체 트리 reconcile을 유발하므로, `lastSyncedElementDataRef`와
   * reference 비교하여 동일하면 skip한다.
   */
  React.useEffect(() => {
    if (!resourcesReady) return;
    const element = layoutPageRef.current;
    if (!element) return;
    // 저장 시 강제 잠금을 제거하면서도 원래 사용자 잠금을 복원할 수 있도록,
    // 역할 적용 전(같은 id 기준) 잠금 id를 기록한다.
    const replaced = replacedDocumentRef.current;
    const source = replaced !== null && replaced.initial === initialPageData ? replaced.doc : initialPageData;
    const { applied, userLockedIds } = prepareHostDocument(source);
    userLockedFrameIdsRef.current = userLockedIds;
    if (lastSyncedElementDataRef.current === applied) return;
    writeDocumentToElement(element, applied);
    if (applied.colors !== undefined) {
      void ColorRegistry.getInstance().init(applied.colors);
    }

    // 문서 열기 시점에만 styles 또는 colors가 0개인 항목에 대해 어드민 기본값을 1회 시드한다.
    const needStyles = !Array.isArray(applied.styles) || applied.styles.length === 0;
    const needColors = !applied.colors || Object.keys(applied.colors).length === 0;
    if (isViewer || (!needStyles && !needColors)) return;

    let cancelled = false;
    void (async () => {
      try {
        const [presets, colorOpts] = await Promise.all([
          needStyles ? EditorResourceRegistry.loadStylePresets() : Promise.resolve([]),
          needColors ? EditorResourceRegistry.loadColors() : Promise.resolve([]),
        ]);
        if (cancelled) return;
        const adminStyles = stylePresetsToDefinitions(presets);
        const adminColors = colorOptionsToCmykColorSet(colorOpts);
        if (adminStyles.length === 0 && Object.keys(adminColors).length === 0) return;
        const seeded = seedStyleResourcesIfMissing(applied, adminStyles, adminColors);
        if (seeded.colors !== undefined) {
          void ColorRegistry.getInstance().init(seeded.colors);
        }
        element.updateStyleResources(seeded.styles, seeded.colors);
        syncDocumentStateRefs(seeded);
        setResourcesVersion((v) => v + 1);
        resetHistoryRef.current?.();
      } catch {
        // 로더 실패 시 문서 상태 유지
      }
    })();

    return () => { cancelled = true; };
  }, [initialPageData, resourcesReady, isViewer, prepareHostDocument, writeDocumentToElement, syncDocumentStateRefs]);

  /**
   * EditManager 이벤트로부터 LayoutDocumentElement의 현재 data를 읽어와
   * React state(pageData)를 동기화한다.
   *
   * rAF 배치: 한 프레임 내에 여러 mutation 이벤트가 발생하더라도
   * `element.data` getter → `setDocumentData` → `pushSnapshot`
   * 파이프라인을 최초 1회만 실행한다. 이후 이벤트는 dirty flag만 설정하고
   * 다음 rAF에서 flush된다.
   *
   * 직접 호출(clipboard, popover, undo/redo) 시에는 대기 중인 rAF와
   * textChange debounce 타이머를 취소하고 즉시 동기 실행하여 항상 최신 상태를 보장한다.
   *
   * dirty 신호: 이 함수는 스타일 변경(popover/툴바), 클립보드, 표 액션,
   * 컨텍스트 메뉴 등 명시적 편집 핸들러의 공통 관문이므로 여기서
   * `onDirtyChange`를 발화한다. 이벤트 기원(rAF/flush) 경로는 각자 발화한다.
   */
  const syncPageDataFromElement = React.useCallback((): void => {
    const element = layoutPageRef.current;
    if (!element) return;
    // 직접 호출 시: 대기 중인 rAF를 취소하고 즉시 동기 실행
    if (pendingSyncRafRef.current !== null) {
      cancelAnimationFrame(pendingSyncRafRef.current);
      pendingSyncRafRef.current = null;
      dirtyDataRef.current = false;
    }
    // 대기 중인 textChange debounce도 즉시 flush
    if (textDebounceTimerRef.current !== null) {
      clearTimeout(textDebounceTimerRef.current);
      textDebounceTimerRef.current = null;
      textDebouncingRef.current = false;
    }
    // 엔진이 dirty 상태면 extractData가 throw하므로 readElementDataSafe로 안전 읽기
    const currentData = readMergedDocumentData(element);
    syncDocumentStateRefs(currentData);
    onDirtyChange?.();
  }, [readMergedDocumentData, syncDocumentStateRefs, onDirtyChange]);

  const handleSnapshotPushed = React.useCallback((): void => {
    revisionRef.current += 1;
    layoutSessionClientRef.current?.notifyEditorChanged();
  }, []);

  const readHistoryDocumentData = React.useCallback((): DocumentData => {
    const element = layoutPageRef.current;
    if (!element) return documentDataRef.current;
    return readMergedDocumentData(element);
  }, [readMergedDocumentData]);

  const resetHistoryRef = React.useRef<(() => void) | null>(null);
  const {
    canUndo,
    canRedo,
    undo,
    redo,
    pushSnapshot,
    getLastSnapshot,
    resetHistory,
    isRestoringRef,
  } = useEditorHistory({
    elementRef: layoutPageRef,
    managerRef: editManagerRef,
    scrollContainerRef: previewScrollRef,
    setToolbarMode,
    toolbarModeRef,
    onSnapshotPushed: handleSnapshotPushed,
    readDocumentData: readHistoryDocumentData,
    projectForElement: projectDocumentForElement,
  });
  resetHistoryRef.current = resetHistory;

  /**
   * 대기 중인 rAF 배치 동기화와 textChange debounce를 즉시 확정(flush)하여
   * 최신 문서 상태를 undo 스택에 push한다.
   *
   * undo/redo 실행 직전에 호출한다. 타이핑 직후(2초 debounce 대기 중) Ctrl+Z를
   * 누르면 아직 push되지 않은 편집 내용이 undo와 함께 DOM에서 사라지고 redo로도
   * 복구할 수 없다. flush를 먼저 실행하면 편집 내용이 하나의 undo 단위로 스택에
   * 남아 Ctrl+Z가 편집 내용만 되돌리고, redo로 다시 복원할 수 있다.
   *
   * 대기 중인 작업이 없으면 `pushSnapshot` 내부의 `documentDataEqual` 가드가
   * 동일 데이터 push를 차단하므로 부작용 없다.
   *
   * @example
   * ```tsx
   * const handleUndo = React.useCallback((): void => {
   *   closeAllContextMenus();
   *   flushPendingMutations(); // debounce 대기 중인 타이핑을 스택에 확정
   *   undo();
   *   syncPageDataFromElement();
   * }, [closeAllContextMenus, flushPendingMutations, undo, syncPageDataFromElement]);
   * ```
   *
   * @returns void — 동기 flush 결과는 React state(pageData)와 undo 스택에 반영된다
   */
  const flushPendingMutations = React.useCallback((): void => {
    const element = layoutPageRef.current;
    if (!element) return;
    // 대기 중인 rAF 배치 취소 — 이 함수가 동기 flush를 대신한다.
    if (pendingSyncRafRef.current !== null) {
      cancelAnimationFrame(pendingSyncRafRef.current);
      pendingSyncRafRef.current = null;
      dirtyDataRef.current = false;
    }
    // 대기 중인 textChange debounce 취소 — 마지막 편집까지 한 번에 push한다.
    if (textDebounceTimerRef.current !== null) {
      clearTimeout(textDebounceTimerRef.current);
      textDebounceTimerRef.current = null;
      textDebouncingRef.current = false;
    }
    const currentData = readMergedDocumentData(element);
    syncDocumentStateRefs(currentData);
    pushSnapshot(currentData);
    onDirtyChange?.();
  }, [readMergedDocumentData, syncDocumentStateRefs, pushSnapshot, onDirtyChange]);

  /**
   * 병합 다이얼로그 제출을 처리한다 — 대기 중인 편집을 확정한 뒤 엔진 `mergeDocumentData`로
   * 병합 문서를 만들어 호스트에 전달하고, 선택 시 오버셋 리포트를 요청한다.
   *
   * @param records - 병합할 레코드
   * @param options - 병합 옵션
   * @param checkOverset - 병합 후 오버셋 리포트 생성 여부
   * @returns 병합에 실패했을 때 다이얼로그에 보여 줄 메시지. 성공하면 `null`
   */
  const handleMergeSubmit = React.useCallback(
    (records: DataRecord[], options: DataMergeOptions, checkOverset: boolean): string | null => {
      flushPendingMutations();
      let merged: DocumentData;
      try {
        merged = mergeDocumentData(stripForcedLocksFromDocument(documentDataRef.current), records, options);
      } catch (err: unknown) {
        logger.error('Failed to merge document data', err);
        return toMergeFailureMessage(err);
      }
      if (onMergeOutput === undefined) {
        logger.warn('onMergeOutput is not provided; the merged document is discarded');
      } else {
        onMergeOutput(merged, { recordCount: records.length });
      }
      if (checkOverset && onReportOverset !== undefined) {
        void Promise.resolve(onReportOverset(merged))
          .then((report) => {
            setOversetReport(report);
            setOversetDialogOpen(true);
          })
          .catch((err: unknown) => {
            logger.error('Failed to compute overset report', err);
          });
      }
      return null;
    },
    [flushPendingMutations, stripForcedLocksFromDocument, onMergeOutput, onReportOverset],
  );

  React.useEffect(() => {
    documentDataRef.current = pageData;
  }, [pageData]);

  const applyAgentOps = React.useCallback(
    (
      ops: LayoutOp[],
      intent: string,
      _sessionKey: string,
      _baseRevision: number,
      agentKey: string,
      resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
    ): ReturnType<typeof applyLayoutOps> => {
      const element = layoutPageRef.current;
      const manager = editManagerRef.current;
      if (!element || !manager) {
        return {
          ok: false,
          code: ErrorCode.SESSION_UNAVAILABLE,
          message: 'Editor is not ready',
          revision: revisionRef.current,
        };
      }
      if (editingContextRef.current.kind === 'master') {
        return {
          ok: false,
          code: ErrorCode.OP_NOT_ALLOWED,
          message: 'Cannot apply document agent ops while editing a master page',
          revision: revisionRef.current,
        };
      }
      // 에이전트 op 적용 전 대기 중 타이핑을 확정 — 배치와 사용자 입력이 섞이지 않게 한다 (C-4).
      flushPendingMutations();
      const outcome = applyLayoutOps(
        {
          element,
          manager,
          pushSnapshot,
          isRestoring: (): boolean => isRestoringRef.current,
          focusedTextFrameId: manager.focusedTextFrame?.id ?? null,
          focusedNoteId: manager.focusedNote?.footnoteId ?? null,
          revision: revisionRef.current,
          getRevision: (): number => revisionRef.current,
          ensureMounted: (id: string): void => ensureMountedRef.current(id),
          getActivePageId: (): string | null => activePageIdRef.current,
        },
        ops,
        intent,
        agentKey,
        resolvedPlaceGunItems,
      );
      // 원자적 롤백(실패)도 DOM을 재구축하므로 성공·실패 모두 React 상태를 재동기화한다.
      syncPageDataFromElement();
      return outcome;
    },
    [pushSnapshot, isRestoringRef, syncPageDataFromElement, flushPendingMutations],
  );

  const handleApproveAttach = React.useCallback((scope: LayoutSessionScope): void => {
    attachResolverRef.current?.(scope);
    attachResolverRef.current = null;
    setLayoutSessionAttachRequest(null);
  }, []);

  const handleRejectAttach = React.useCallback((): void => {
    attachResolverRef.current?.(null);
    attachResolverRef.current = null;
    setLayoutSessionAttachRequest(null);
  }, []);

  const handleProposalDecision = React.useCallback((approved: boolean): void => {
    proposalResolverRef.current?.(approved);
    proposalResolverRef.current = null;
    setLayoutSessionProposal(null);
  }, []);

  const applyAgentOpsRef = React.useRef(applyAgentOps);
  applyAgentOpsRef.current = applyAgentOps;
  const resolvePlaceGunItemRef = React.useRef(resolvePlaceGunItem);
  resolvePlaceGunItemRef.current = resolvePlaceGunItem;
  const bookBridgeRef = React.useRef<BookAgentBridge | null>(null);
  const stableBookBridge = React.useMemo<BookAgentBridge>(
    () => ({
      getBook: () => bookBridgeRef.current?.getBook() ?? null,
      getBookVersion: () => bookBridgeRef.current?.getBookVersion() ?? 0,
      saveBook: async (next): Promise<void> => {
        if (bookBridgeRef.current !== null) await bookBridgeRef.current.saveBook(next);
      },
      loadDocsMap: async () =>
        bookBridgeRef.current?.loadDocsMap() ?? { docsById: new Map(), missingIds: [] },
      saveBookChangedDocs: async (changedIds, docsById) =>
        bookBridgeRef.current?.saveBookChangedDocs(changedIds, docsById) ?? {
          savedIds: [],
          failedIds: [],
        },
      notifyChanged: (): void => {
        bookBridgeRef.current?.notifyChanged();
      },
      notifyNumberingChanged: (): void => {
        bookBridgeRef.current?.notifyNumberingChanged();
      },
    }),
    [],
  );

  const agentExecutor = React.useMemo(
    () =>
      new LayoutAgentExecutor({
        getElement: () => layoutPageRef.current,
        getManager: () => editManagerRef.current,
        getRevision: () => revisionRef.current,
        getSummary: () => buildDocumentSummary(documentDataRef.current),
        applyOps: (ops, intent, sessionKey, baseRevision, agentKey, resolvedPlaceGunItems) =>
          applyAgentOpsRef.current(
            ops,
            intent,
            sessionKey,
            baseRevision,
            agentKey,
            resolvedPlaceGunItems,
          ),
        resolvePlaceGunItem: (op) => {
          const resolver = resolvePlaceGunItemRef.current;
          if (resolver === undefined) {
            return Promise.reject(new Error('placeGun resolver is not configured'));
          }
          return resolver(op);
        },
        requestProposalApproval: (proposal): Promise<boolean> =>
          new Promise((resolve) => {
            proposalResolverRef.current?.(false);
            proposalResolverRef.current = resolve;
            setLayoutSessionProposal(proposal);
          }),
        undo: (): void => undoRef.current(),
        getLastSnapshot: () => lastSnapshotRef.current(),
        ensureMounted: (id: string): void => ensureMountedRef.current(id),
        bookBridge: stableBookBridge,
      }),
    [],
  );

  React.useEffect(
    () => (): void => {
      proposalResolverRef.current?.(false);
      proposalResolverRef.current = null;
    },
    [],
  );

  useWebMcp({
    enabled: webMcpEnabled ?? !isViewer,
    executor: agentExecutor,
    features: resolvedFeatures,
    isViewer,
    onAfterMutation: (): void => {
      layoutSessionClientRef.current?.notifyEditorChanged();
    },
    ...(webMcpExtraTools !== undefined && { extraTools: webMcpExtraTools }),
  });

  React.useEffect(() => {
    if (layoutSessionLayoutUid === undefined || layoutSessionLayoutUid === '' || isViewer) {
      return undefined;
    }
    const client = new LayoutSessionClient(
      {
        layoutUid: layoutSessionLayoutUid,
        ...(layoutSessionResolveWsUrl !== undefined && { resolveWsUrl: layoutSessionResolveWsUrl }),
        getElement: () => layoutPageRef.current,
        getManager: () => editManagerRef.current,
        getRevision: () => revisionRef.current,
        getMode: () => toolbarModeRef.current,
        getSelection: () => editManagerRef.current?.selectedLayoutIds ?? [],
        getFocusedTextFrameId: () => editManagerRef.current?.focusedTextFrame?.id ?? null,
        getSummary: () => buildDocumentSummary(documentDataRef.current),
        getActivePageId: () => activePageIdRef.current,
        applyOps: applyAgentOps,
        ...(resolvePlaceGunItem !== undefined && { resolvePlaceGunItem }),
        requestAttachApproval: (request): Promise<LayoutSessionScope | null> =>
          new Promise((resolve) => {
            attachResolverRef.current?.(null);
            attachResolverRef.current = resolve;
            setLayoutSessionAttachRequest(request);
          }),
        requestProposalApproval: (proposal): Promise<boolean> =>
          new Promise((resolve) => {
            proposalResolverRef.current?.(false);
            proposalResolverRef.current = resolve;
            setLayoutSessionProposal(proposal);
          }),
        undo: (): void => undoRef.current(),
        getLastSnapshot: () => lastSnapshotRef.current(),
        ensureMounted: (id: string): void => ensureMountedRef.current(id),
      },
      agentExecutor,
    );
    layoutSessionClientRef.current = client;
    client.connect();
    return (): void => {
      client.disconnect();
      layoutSessionClientRef.current = null;
      attachResolverRef.current?.(null);
      attachResolverRef.current = null;
      proposalResolverRef.current?.(false);
      proposalResolverRef.current = null;
      setLayoutSessionAttachRequest(null);
      setLayoutSessionProposal(null);
    };
  }, [
    layoutSessionLayoutUid,
    layoutSessionResolveWsUrl,
    resolvePlaceGunItem,
    isViewer,
    applyAgentOps,
    toolbarModeRef,
    agentExecutor,
  ]);

  const documentSummary = React.useMemo(() => buildDocumentSummary(pageData), [pageData]);
  const documentPageIds = React.useMemo(
    () => documentSummary.pages.map((page) => page.id),
    [documentSummary],
  );
  const documentFrameIds = React.useMemo(
    () => documentSummary.pages.flatMap((page) => page.frames.map((frame) => frame.id)),
    [documentSummary],
  );

  // ── 문서 콘텐츠 크기 추적 (다중 페이지 스프레드 포함) ────────────────
  /**
   * 문서 요소(`x-layout-document`)의 실제 콘텐츠 크기(mm).
   *
   * 문서 요소는 `layout()`에서 페이지 spread 배치에 맞춰 스스로 mm 단위 크기를
   * 설정하므로(단일 페이지 = 문서 기준 크기, 다중 페이지 = 스프레드 전체 확장
   * 크기), ResizeObserver로 그 박스를 관측하면 페이지 수와 무관하게 종이 박스·
   * 줌 fit 계산에 필요한 실제 크기를 별도 산술 없이 얻는다. 관측 전에는 문서
   * 기준 width/height로 폴백한다.
   */
  const [docContentSizeMm, setDocContentSizeMm] = React.useState<{ width: number; height: number } | null>(null);
  React.useEffect(() => {
    if (!resourcesReady) return;
    const element = layoutPageRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries): void => {
      const entry = entries[0];
      if (!entry) return;
      const nextWidthMm = entry.contentRect.width / MM_TO_PX;
      const nextHeightMm = entry.contentRect.height / MM_TO_PX;
      if (nextWidthMm <= 0 || nextHeightMm <= 0) return;
      setDocContentSizeMm((prev) => {
        if (prev !== null
          && Math.abs(prev.width - nextWidthMm) < DOC_CONTENT_SIZE_EPSILON_MM
          && Math.abs(prev.height - nextHeightMm) < DOC_CONTENT_SIZE_EPSILON_MM) {
          return prev;
        }
        return { width: nextWidthMm, height: nextHeightMm };
      });
    });
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [resourcesReady]);
  const contentWidthMm = docContentSizeMm?.width ?? width;
  const contentHeightMm = docContentSizeMm?.height ?? height;

  // ── 줌/팬 ─────────────────────────────────────────────────────
  const {
    zoomMode,
    setZoomMode,
    customZoom,
    setCustomZoom,
    previewScale,
    displayZoomPercent,
    autoFitScale,
    widthFitScale,
    handlePanMouseDown,
    isPanning,
  } = useEditorZoom({
    initialZoomMode,
    initialCustomZoom,
    width: contentWidthMm,
    height: contentHeightMm,
    previewScrollRef,
    rootRef,
    resourcesReady,
    previewRef,
  });

  // ── 페이지 가상화 (스프레드 단위 마운트) ─────────────────────────
  const {
    ensureSpreadMounted,
    ensureSpreadsMounted,
    mountTarget,
  } = usePageMountManager({
    documentRef: layoutPageRef,
    scrollRef: previewScrollRef,
    pageData,
    editManager: editManagerForProvider,
  });

  React.useEffect(() => {
    ensureMountedRef.current = (id: string): void => {
      const pageId = findPageIdOf(documentDataRef.current, id);
      if (pageId !== null) ensureSpreadMounted(pageId);
    };
  }, [ensureSpreadMounted]);

  const resolveThreadPageId = React.useCallback((frameId: string): string | null => {
    const doc = layoutPageRef.current;
    const engine = doc?.engine;
    if (!engine) return null;
    for (const pe of engine.pageEngines) {
      if (pe.findEngineById(frameId)) return pe.data.id ?? null;
    }
    return null;
  }, []);

  // ── 페이지 포커스 (다중 페이지 활성 페이지) ────────────────────────
  const {
    mode: pageFocusMode,
    setMode: setPageFocusMode,
    pages: focusPages,
    activePageId,
    activePageNumber,
    selectedPageIds,
    selectPage,
    togglePageSelection,
    extendPageSelection,
    focusPage,
    revealPage,
  } = usePageFocus({
    pageData,
    editManager: editManagerForProvider,
    layoutPageRef,
    previewScrollRef,
    previewScale,
    initialPageFocus: initialEditorMetadata?.pageFocus,
    ensurePageMounted: ensureSpreadMounted,
    disabled: editingContext.kind === 'master',
  });

  /**
   * 프리플라이트 이슈 클릭 시 마스터 모드 복귀·페이지 마운트·스크롤·프레임 선택을
   * 원자적으로 수행한다.
   */
  const handlePreflightSelectIssue = React.useCallback(
    (issue: PreflightIssue): void => {
      if (editingContextRef.current.kind === 'master' && issue.pageId !== null) {
        editingContextRef.current = { kind: 'document' };
        setEditingContext({ kind: 'document' });
      }
      if (issue.pageId !== null) {
        ensureSpreadMounted(issue.pageId);
        focusPage(issue.pageId);
      }
      const targetFrameId = issue.selectableFrameId ?? issue.frameId;
      if (targetFrameId !== null && editManagerForProvider) {
        const selectedEl = selectPreflightIssueTarget(editManagerForProvider, targetFrameId);
        if (selectedEl) {
          // 프레임이 이미 보이면 스크롤하지 않고, 보이지 않으면 최소 스크롤로 프레임을 노출한다.
          selectedEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
          return;
        }
      }
      if (issue.pageId !== null) {
        revealPage(issue.pageId);
      }
    },
    [ensureSpreadMounted, focusPage, revealPage, editManagerForProvider],
  );

  const navigateToFindReplaceFrame = React.useCallback(
    (pageId: string, frameId: string): void => {
      ensureSpreadMounted(pageId);
      focusPage(pageId);
      const manager = editManagerRef.current;
      if (manager) {
        const selectedEl = selectPreflightIssueTarget(manager, frameId);
        if (selectedEl) {
          selectedEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
          return;
        }
      }
      revealPage(pageId);
    },
    [ensureSpreadMounted, focusPage, revealPage],
  );

  const findReplaceEnabled = resolvedFeatures.findReplace && !isViewer;
  // 언마운트 시 host ref가 먼저 null로 분리된 뒤 passive cleanup이 하이라이트를 지울 수
  // 있으므로, 마지막으로 관측된 요소/매니저를 보존해 정리 경로가 null을 소비하지 않게 한다.
  const lastFindReplaceDocElementRef = React.useRef<LayoutDocumentElement | null>(null);
  const lastFindReplaceManagerRef = React.useRef<EditManager | null>(null);
  if (layoutPageRef.current !== null) lastFindReplaceDocElementRef.current = layoutPageRef.current;
  if (editManagerRef.current !== null) lastFindReplaceManagerRef.current = editManagerRef.current;
  const findReplaceDeps = React.useMemo<FindReplaceSessionDeps>(
    () => ({
      get docElement() {
        return (layoutPageRef.current ?? lastFindReplaceDocElementRef.current) as LayoutDocumentElement;
      },
      get manager() {
        return (editManagerRef.current ?? lastFindReplaceManagerRef.current) as EditManager;
      },
      syncPageData: (): DocumentData => {
        syncPageDataFromElement();
        return documentDataRef.current;
      },
      pushSnapshot: (data, meta): void => {
        const actor = meta?.actor === 'find-replace' ? 'find-replace' : 'user';
        pushSnapshot(data, { actor, ...(meta?.label !== undefined && { label: meta.label }) });
      },
      navigateToFrame: navigateToFindReplaceFrame,
      ensureMounted: (pageId: string): void => {
        ensureSpreadMounted(pageId);
      },
      mountTarget,
    }),
    [syncPageDataFromElement, pushSnapshot, navigateToFindReplaceFrame, ensureSpreadMounted, mountTarget],
  );
  const findReplace = useFindReplace(findReplaceDeps, { enabled: findReplaceEnabled });

  React.useEffect(() => {
    activePageIdRef.current = activePageId;
  }, [activePageId]);

  // ── 마스터 편집 중 슬롯 포커스 추적 ──────────────────────────────────
  const [masterActivePageId, setMasterActivePageId] = React.useState<string | null>(null);
  const activeMasterSlots = React.useMemo(() => {
    if (editingContext.kind !== 'master') return [];
    const m = (pageData.masters ?? []).find((item) => item.id === editingContext.masterId);
    return m?.pages ?? [];
  }, [editingContext, pageData.masters]);

  React.useEffect(() => {
    if (editingContext.kind !== 'master') {
      setMasterActivePageId((prev) => (prev === null ? prev : null));
      return;
    }
    setMasterActivePageId((prev) => {
      if (prev !== null && activeMasterSlots.some((slot) => slot.id === prev)) return prev;
      return activeMasterSlots[0]?.id ?? null;
    });
  }, [editingContext, activeMasterSlots]);

  React.useEffect(() => {
    if (editingContext.kind !== 'master') return;
    const manager = editManagerForProvider;
    const container = previewScrollRef.current;

    const applyMasterFocus = (page: LayoutPageElement): void => {
      if (!activeMasterSlots.some((slot) => slot.id === page.id)) return;
      setMasterActivePageId((prev) => (prev === page.id ? prev : page.id));
    };

    const MASTER_SCROLL_DEBOUNCE_MS = 150;
    const handleManagerFocus = (): void => {
      if (!manager) return;
      const noteHost = manager.focusedNote !== null ? (manager.noteEditSession?.hostFrame ?? null) : null;
      const source: Element | null = manager.focusedTextFrame ?? noteHost ?? manager.selectedLayouts[0] ?? null;
      const page = source?.closest('x-layout-page') ?? null;
      if (page !== null) applyMasterFocus(page as LayoutPageElement);
    };

    const handleMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0 || !manager) return;
      const page = manager.resolvePageAtPoint(event.clientX, event.clientY);
      if (page) applyMasterFocus(page);
    };

    let scrollTimer: number | null = null;
    const handleScroll = (): void => {
      if (!container) return;
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        scrollTimer = null;
        if (
          manager &&
          (manager.focusedTextFrame !== null || manager.focusedNote !== null || manager.selectedLayouts.length > 0)
        ) {
          return;
        }
        const doc = layoutPageRef.current;
        if (!doc) return;
        const containerRect = container.getBoundingClientRect();
        const center = {
          x: containerRect.left + containerRect.width / 2,
          y: containerRect.top + containerRect.height / 2,
        };
        const items = doc.items;
        const rects = items.map((p) => {
          const r = p.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        });
        const idx = pickNearestCenterIndex(rects, center);
        const page = idx === null ? null : items[idx];
        if (page) applyMasterFocus(page);
      }, MASTER_SCROLL_DEBOUNCE_MS);
    };

    if (manager) {
      manager.addEventListener('focusChange', handleManagerFocus);
      manager.addEventListener('layoutSelectionChange', handleManagerFocus);
      manager.addEventListener('cursorMove', handleManagerFocus);
    }
    if (container) {
      container.addEventListener('mousedown', handleMouseDown);
      container.addEventListener('scroll', handleScroll);
    }
    return () => {
      if (manager) {
        manager.removeEventListener('focusChange', handleManagerFocus);
        manager.removeEventListener('layoutSelectionChange', handleManagerFocus);
        manager.removeEventListener('cursorMove', handleManagerFocus);
      }
      if (container) {
        container.removeEventListener('mousedown', handleMouseDown);
        container.removeEventListener('scroll', handleScroll);
      }
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
    };
  }, [editingContext, activeMasterSlots, editManagerForProvider]);

  const effectiveActivePageId = editingContext.kind === 'master' ? masterActivePageId : activePageId;

  const rulersActive = resolvedFeatures.rulersAndGuides === true && showRulers && !isViewer;

  const visibleRulerPageIds = React.useMemo(() => {
    if (dragSpanPageIds.length > 0) return dragSpanPageIds;
    if (effectiveActivePageId === null) return [];
    if (editingContext.kind === 'master') {
      // 마스터 슬롯은 위치 객체 — positional(슬롯 인덱스=위치)로 그룹화한다.
      return collectCrossPageSpanGroupForPage(
        activeMasterSlots,
        Math.max(1, activeMasterSlots.length),
        effectiveActivePageId,
        'positional',
      );
    }
    return collectCrossPageSpanGroupForPage(
      pageData.pages ?? [],
      pageData.spreadPages ?? 1,
      effectiveActivePageId,
    );
  }, [
    activeMasterSlots,
    dragSpanPageIds,
    editingContext.kind,
    effectiveActivePageId,
    pageData.pages,
    pageData.spreadPages,
  ]);

  const recomputeRulers = React.useCallback(() => {
    if (!rulersActive) {
      setRulerSegments((prev) => (prev.x.length === 0 && prev.y.length === 0 ? prev : { x: [], y: [] }));
      return;
    }
    const doc = layoutPageRef.current;
    const topEl = topRulerRef.current;
    const leftEl = leftRulerRef.current;
    if (!doc || !topEl || !leftEl) return;

    const pageEls = doc.items ?? [];
    const pagesInput = pageEls.map((p) => ({
      pageId: p.id,
      rect: p.getBoundingClientRect(),
      widthMm: p.width,
      heightMm: p.height,
      ppm: p.ppm,
      bleedLeft: p.bleedLeft,
      bleedRight: p.bleedRight,
      bleedTop: p.bleedTop,
      bleedBottom: p.bleedBottom,
      guides: p.guides,
    }));

    const topRect = topEl.getBoundingClientRect();
    const leftRect = leftEl.getBoundingClientRect();

    setRulerSegments({
      x: computeRulerSegments({
        axis: 'x',
        visiblePageIds: visibleRulerPageIds,
        pages: pagesInput,
        rulerRect: topRect,
        previewScale,
      }),
      y: computeRulerSegments({
        axis: 'y',
        visiblePageIds: visibleRulerPageIds,
        pages: pagesInput,
        rulerRect: leftRect,
        previewScale,
      }),
    });
  }, [previewScale, rulersActive, visibleRulerPageIds]);

  React.useEffect(() => {
    recomputeRulers();
  }, [recomputeRulers, guideRevision, pageData]);

  React.useEffect(() => {
    if (!rulersActive) return;
    const scrollEl = previewScrollRef.current;
    if (!scrollEl) return;
    let rafId: number | null = null;
    const schedule = (): void => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        recomputeRulers();
      });
    };
    scrollEl.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(scrollEl);
    return () => {
      scrollEl.removeEventListener('scroll', schedule);
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [recomputeRulers, rulersActive]);

  const rulerFrameExtents = useRulerFrameExtents({
    enabled: rulersActive,
    manager: editManagerForProvider,
    topRulerRef,
    leftRulerRef,
    scrollRef: previewScrollRef,
    previewScale,
    documentData: pageData,
  });

  const handleShowPlaceholderBordersChange = React.useCallback((enabled: boolean): void => {
    setShowPlaceholderBorders(enabled);
    if (enabled) {
      previewSnapshotRef.current = null;
      setIsPreviewMode(false);
    }
  }, []);

  const handleShowRulersChange = React.useCallback((enabled: boolean): void => {
    setShowRulers(enabled);
    if (enabled) {
      previewSnapshotRef.current = null;
      setIsPreviewMode(false);
    }
  }, []);

  const handleToggleRulers = React.useCallback((): void => {
    if (!resolvedFeatures.rulersAndGuides) return;
    handleShowRulersChange(!showRulers);
  }, [resolvedFeatures.rulersAndGuides, showRulers, handleShowRulersChange]);

  const handleTogglePreviewMode = React.useCallback((): void => {
    if (isViewer) return;
    if (!isPreviewMode) {
      previewSnapshotRef.current = {
        showPlaceholderBorders,
        showRulers,
        showThreadConnectors,
      };
      setShowPlaceholderBorders(false);
      setShowRulers(false);
      setShowThreadConnectors(false);
      setIsPreviewMode(true);
      return;
    }
    const snap = previewSnapshotRef.current;
    previewSnapshotRef.current = null;
    const hasAnyVisible =
      snap !== null &&
      (snap.showPlaceholderBorders || snap.showRulers || snap.showThreadConnectors);
    if (hasAnyVisible && snap) {
      setShowPlaceholderBorders(snap.showPlaceholderBorders);
      setShowRulers(snap.showRulers);
      setShowThreadConnectors(snap.showThreadConnectors);
    } else {
      setShowPlaceholderBorders(true);
      setShowRulers(true);
      setShowThreadConnectors(true);
    }
    setIsPreviewMode(false);
  }, [isViewer, isPreviewMode, showPlaceholderBorders, showRulers, showThreadConnectors]);

  const {
    dragPreview: guideDragPreview,
    contextMenu: guideContextMenu,
    closeContextMenu: closeGuideContextMenu,
    canvasCursor: guideCanvasCursor,
    handleRulerPointerDown,
    handleRulerContextMenu,
    updateGuideOffset,
    toggleGuideLock,
    deleteGuide,
    clearPageGuides,
  } = useGuideInteraction({
    enabled: resolvedFeatures.rulersAndGuides === true && !isViewer,
    previewScrollRef,
    docRef: layoutPageRef,
    editManager: editManagerForProvider,
    previewScale,
    toolbarMode,
    showPlaceholderBorders,
    onShowPlaceholderBordersChange: handleShowPlaceholderBordersChange,
    horizontalSegments: rulerSegments.x,
    verticalSegments: rulerSegments.y,
  });

  /**
   * 패널 셀 클릭 수정자 해석 — InDesign Pages panel 관례.
   * 클릭 단일 선택, Ctrl/Cmd 토글, Shift 범위 선택.
   */
  const handlePageCellClick = React.useCallback((pageId: string, modifiers: { ctrl: boolean; shift: boolean }): void => {
    if (modifiers.ctrl) togglePageSelection(pageId);
    else if (modifiers.shift) extendPageSelection(pageId);
    else {
      selectPage(pageId);
      revealPage(pageId);
    }
  }, [togglePageSelection, extendPageSelection, selectPage, revealPage]);

  /**
   * 포커스 페이지 요소를 반환한다 (페이지 범위 명령의 대상).
   * 포커스가 없거나 무효면 첫 페이지로 폴백한다 — 빈 문서면 null.
   */
  const getActivePageElement = React.useCallback((): LayoutPageElement | null => {
    const doc = layoutPageRef.current;
    if (!doc) return null;
    if (effectiveActivePageId !== null) {
      // 패널 수동 지정 등 원거리 포커스 페이지는 가상화로 parked일 수 있다 —
      // 스프레드 마운트 보장 후 items에서 조회한다.
      if (editingContextRef.current.kind !== 'master') {
        ensureSpreadMounted(effectiveActivePageId);
      }
      const found = doc.items.find((page) => page.id === effectiveActivePageId);
      if (found) return found;
    }
    // 폴백(포커스 무효·미설정)도 첫 페이지의 스프레드를 마운트 보장한다.
    if (editingContextRef.current.kind !== 'master') {
      const firstPageId = focusPages[0]?.id;
      if (firstPageId !== undefined) ensureSpreadMounted(firstPageId);
    }
    return doc.items[0] ?? null;
  }, [effectiveActivePageId, ensureSpreadMounted, focusPages]);

  useToolbarScrollCompensation({ toolbarRef, scrollRef: previewScrollRef });

  /**
   * `initialEditorMetadata`의 스크롤 위치를 복원한다.
   * 리소스가 준비되고 문서가 렌더링된 후에만 의미가 있으므로
   * `resourcesReady`가 true가 될 때 실행한다.
   * 마운트 시점에만 실행하기 위해 `initialEditorMetadata`를 ref로 보관한다.
   */
  const initialScrollPositionRef = React.useRef(initialEditorMetadata?.scrollPosition);
  React.useEffect(() => {
    if (!resourcesReady) return;
    const scroll = initialScrollPositionRef.current;
    if (!scroll) return;
    const container = previewScrollRef.current;
    if (!container) return;
    // Use requestAnimationFrame to ensure the layout has been painted
    // before we attempt to restore scroll position.
    const rafId = requestAnimationFrame(() => {
      container.scrollLeft = scroll.scrollLeft;
      container.scrollTop = scroll.scrollTop;
    });
    initialScrollPositionRef.current = undefined;
    return () => cancelAnimationFrame(rafId);
  }, [resourcesReady]);

  /**
   * 네이티브 wheel 이벤트 핸들러에서 최신 표시 배율을 참조하기 위한 ref.
   * 이벤트 리스너 재등록 없이 항상 최신 상태를 읽기 위한 패턴이다.
   */
  const displayZoomPercentRef = React.useRef(displayZoomPercent);
  displayZoomPercentRef.current = displayZoomPercent;

  // ── 클립보드/삭제 ─────────────────────────────────────────────
  const {
    handleCopy,
    handleCut,
    handlePaste,
    handleDeleteSelectedLayouts,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
  } = useEditorClipboard({
    editManagerRef,
    syncPageDataFromElement,
    pushSnapshot,
  });

  // ── 선택 파생 스타일 ───────────────────────────────────────────
  const {
    selectedLayouts,
    selectedLayoutsRef,
    selectionTextStyle,
    selectionParagraphStyle,
    selectionStyleName,
    selectionStyleNameMixed,
    selectionStyleNameOverride,
    selectionCharacterStyleName,
    selectionCharacterStyleNameMixed,
    selectionCharacterStyleNameOverride,
    hasTextSelection,
    noteFocused,
    selectionFrameStyle,
    selectionImageStyle,
    selectionTdStyle,
    selectedTds,
    setSelectionTextStyle,
    setSelectionParagraphStyle,
    setSelectionColumnSetting,
    setSelectionEditableWidth,
    setSelectionTdStyle,
    recomputeSelectionFrameStyle,
    recomputeSelectionImageStyle,
    recomputeSelectionTdStyle,
    recomputeStyleName,
    recomputeAllStyles,
  } = useEditorSelectionStyle({ editManagerRef });

  /**
   * 콤보 스타일 옵션 — 문서 임베드 `styles`에서 파생(단일 소스 §6.1).
   * `sort` 오름차순, 없으면 `name` 오름차순. 로더 목록을 직접 쓰지 않는다.
   */
  const { styleOptions, characterStyleOptions } = React.useMemo(
    () => {
      const styles = pageData.styles ?? [];
      const sortFn = (a: { sort?: number; name: string }, b: { sort?: number; name: string }) =>
        (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name);
      const paragraphSorted = styles.filter((s) => s.type !== 'character').sort(sortFn);
      const characterSorted = styles.filter((s) => s.type === 'character').sort(sortFn);
      return {
        styleOptions: paragraphSorted.map((s) => ({ value: s.name, label: s.name })),
        characterStyleOptions: characterSorted.map((s) => ({ value: s.name, label: s.name })),
      };
    },
    [pageData.styles],
  );

  const documentColorOptions = React.useMemo(
    () => cmykColorSetToOptions(pageData.colors),
    [pageData.colors],
  );
  const documentColorOptionsRef = React.useRef(documentColorOptions);
  documentColorOptionsRef.current = documentColorOptions;

  const documentResourcesValue = React.useMemo(
    () => ({
      hasDocumentContext: true,
      colorOptions: documentColorOptions,
      colors: pageData.colors ?? {},
      styles: pageData.styles ?? [],
      lists: pageData.lists ?? [],
      openNamedStyleDialog: (initialTab: 'paragraph' | 'character' = 'paragraph', initialStyleName?: string): void => {
        setNamedStyleDialogState({ open: true, initialTab, initialStyleName: initialStyleName ?? null });
      },
      openCmykSwatchDialog: (): void => {
        setCmykSwatchDialogOpen(true);
      },
      openDefineListsDialog: (): void => {
        setDefineListsDialogOpen(true);
      },
    }),
    [documentColorOptions, pageData.colors, pageData.styles, pageData.lists],
  );

  const commitStyleResourcesChange = React.useCallback(
    (
      nextStyles: NamedStyleDefinition[],
      nextColors: CMYKColorSet,
      options?: { skipFlush?: boolean; renamedColors?: { from: string; to: string }[] },
    ): void => {
      const element = layoutPageRef.current;
      if (!element) return;
      if (!options?.skipFlush) {
        flushPendingMutations();
      }
      if (options?.renamedColors && options.renamedColors.length > 0) {
        let renamedData = readMergedDocumentData(element);
        let cascadedNextColors = nextColors;
        for (const { from, to } of options.renamedColors) {
          renamedData = renameColorInDocumentData(renamedData, from, to);
          cascadedNextColors = renameSwatchReferencesInColorSet(cascadedNextColors, from, to);
        }
        const updatedData = applyStyleResources(
          renamedData,
          renamedData.styles ?? nextStyles,
          cascadedNextColors,
        );
        const synced = writeDocumentToElement(element, updatedData, { progressive: false });
        pushSnapshot(synced);
      } else {
        element.updateStyleResources(nextStyles, nextColors);
        const currentData = readMergedDocumentData(element);
        const updatedData = applyStyleResources(currentData, nextStyles, nextColors);
        syncDocumentStateRefs(updatedData);
        pushSnapshot(updatedData);
      }
      recomputeAllStyles();
      setResourcesVersion((v) => v + 1);
      onDirtyChange?.();
    },
    [flushPendingMutations, readMergedDocumentData, writeDocumentToElement, syncDocumentStateRefs, pushSnapshot, recomputeAllStyles, onDirtyChange],
  );

  /**
   * 전체 문서를 엔진에 주입하고 1 Undo 스냅샷으로 커밋한다 — 문서 단위 변경의 단일 관문.
   *
   * 엔진이 정규화한 결과를 다시 읽어 스냅샷/React state에 반영하고 dirty 신호를 발화한다.
   * `pruneLongDoc`이면 본문에서 참조가 사라진 긴 문서 고아 엔트리(각주·미주·색인·앵커·
   * 상호참조) 정리를 같은 커밋에 포함한다 — 정리 단계의 `documentMutation` 스냅샷은
   * 배치로 억제하고 최종 상태를 한 번만 push한다.
   *
   * @param nextDoc - 주입할 전체 문서
   * @param options - `pruneLongDoc`: 고아 엔트리 정리 포함 여부
   * @returns 없음
   */
  const commitDocument = React.useCallback((nextDoc: DocumentData, options?: { pruneLongDoc?: boolean }): void => {
    const element = layoutPageRef.current;
    if (!element) return;
    let applied = writeDocumentToElement(element, nextDoc, { reReadFromElement: true });
    if (options?.pruneLongDoc === true) {
      beginMutationBatch();
      try {
        if (editManagerRef.current?.pruneOrphanedLongDocEntries() === true) {
          applied = readMergedDocumentData(element);
        }
      } finally {
        endMutationBatch();
      }
    }
    pushSnapshot(applied);
    onDirtyChange?.();
  }, [writeDocumentToElement, readMergedDocumentData, pushSnapshot, onDirtyChange]);

  /**
   * 호스트가 만든 전체 문서로 현재 문서를 교체한다 (`LayoutEditorHandle.replaceDocument`).
   *
   * 문서 로드(`initialPageData` effect)와 같은 관문({@link prepareHostDocument})으로 id 보장·
   * 역할 적용·사용자 잠금 수집을 수행한 뒤 {@link commitDocument}로 1 Undo 스냅샷에 커밋한다.
   * `resetHistory()`를 호출하지 않으므로 직전 문서가 undo 스택에 남는다. 교체 전 문서의
   * 선택/포커스는 새 문서에 존재하지 않을 수 있어 해제하며, 이전 선택은 이전 스냅샷에 보존되어
   * undo 시 복원된다.
   *
   * @param data - 교체할 전체 문서 (역할 강제 잠금이 없는 호스트 문서)
   * @returns 없음
   */
  const replaceDocument = React.useCallback((data: DocumentData): void => {
    if (!layoutPageRef.current) return;
    flushPendingMutations();
    const { applied, userLockedIds } = prepareHostDocument(data);
    userLockedFrameIdsRef.current = userLockedIds;
    replacedDocumentRef.current = { initial: initialPageData, doc: data };
    const manager = editManagerRef.current;
    manager?.blurTextFrame();
    manager?.blurNote();
    manager?.clearLayoutSelection(false);
    if (applied.colors !== undefined) {
      void ColorRegistry.getInstance().init(applied.colors);
    }
    commitDocument(applied);
    recomputeAllStyles();
    setResourcesVersion((v) => v + 1);
  }, [initialPageData, flushPendingMutations, prepareHostDocument, commitDocument, recomputeAllStyles]);

  /**
   * 북 전체 장문(목차·색인·상호참조) 갱신을 실행한다 (`LayoutEditorHandle.refreshBookDocuments`).
   *
   * 활성 문서는 `documentDataRef`의 라이브 데이터를 사용하고, 비활성 문서는 어댑터로
   * 로드한다. 변경된 활성 문서는 `replaceDocument`로 반영하고 나머지는 어댑터로 저장한다.
   */
  const handleRefreshBookDocuments = React.useCallback(async (): Promise<number> => {
    const adapter = resolvedFeatures.book ? bookAdapter : undefined;
    const book = adapter?.book ?? null;
    if (book === null || adapter === undefined) return 0;
    const activeDocumentId = adapter.activeDocumentId;
    const bookIoCtx = {
      adapter,
      activeDocumentId,
      getActiveDocumentData: (): DocumentData | undefined => documentDataRef.current,
      applyActiveDocument: replaceDocument,
    };
    const { docsById } = await loadBookDocsMap(book, bookIoCtx);
    const result = processBookDocuments({ book, docsById });
    const { savedIds } = await saveBookChangedDocs(
      result.changedDocumentIds,
      result.documents,
      bookIoCtx,
    );
    if (savedIds.length > 0) {
      setBookRevision((r) => r + 1);
      setNumberingRevision((r) => r + 1);
    }
    return savedIds.length;
  }, [resolvedFeatures.book, bookAdapter, replaceDocument]);

  const cancelScheduledDataSync = React.useCallback((): void => {
    if (pendingSyncRafRef.current !== null) {
      cancelAnimationFrame(pendingSyncRafRef.current);
      pendingSyncRafRef.current = null;
    }
    dirtyDataRef.current = false;
  }, []);

  const clearOverridesByType = React.useCallback((targetType: 'paragraph' | 'character'): void => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const cleared = targetType === 'paragraph'
      ? manager.clearParagraphStyleOverrides()
      : manager.clearCharacterStyleOverrides();
    if (cleared) {
      cancelScheduledDataSync();
      syncPageDataFromElement();
      pushSnapshot();
      recomputeAllStyles();
    }
  }, [cancelScheduledDataSync, syncPageDataFromElement, pushSnapshot, recomputeAllStyles]);

  const handleClearParagraphOverrides = React.useCallback((): void => {
    clearOverridesByType('paragraph');
  }, [clearOverridesByType]);

  const handleClearCharacterOverrides = React.useCallback((): void => {
    clearOverridesByType('character');
  }, [clearOverridesByType]);

  const redefineStyleFromSelection = React.useCallback((targetType: 'paragraph' | 'character'): void => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const payload = manager.extractStyleOverrideForRedefine(targetType);
    if (!payload) return;
    flushPendingMutations();
    const currentStyles = pageData.styles ?? [];
    const nextStyles = currentStyles.map((s) => {
      const styleType = s.type ?? 'paragraph';
      if (styleType !== targetType || !styleNamesEqual(s.name, payload.styleName)) {
        return s;
      }
      const mergedText = sanitizePartialStyle({ ...(s.textStyle ?? {}), ...payload.textStylePatch } as Record<string, unknown>) as Partial<TextStyle> | undefined;
      const mergedPara = targetType === 'paragraph'
        ? sanitizePartialStyle({ ...(s.paragraphStyle ?? {}), ...payload.paragraphStylePatch } as Record<string, unknown>) as Partial<ParagraphStyle> | undefined
        : undefined;
      const { textStyle: _prevText, paragraphStyle: _prevPara, ...rest } = s;
      return {
        ...rest,
        ...(mergedText !== undefined && { textStyle: mergedText }),
        ...(mergedPara !== undefined && { paragraphStyle: mergedPara }),
      };
    });
    beginMutationBatch();
    try {
      if (targetType === 'paragraph') {
        manager.clearParagraphStyleOverrides();
      } else {
        manager.clearCharacterStyleOverrides();
      }
    } finally {
      endMutationBatch();
    }
    // clear*Overrides가 예약한 중간 sync를 취소하고, 이미 선두에서 flush했으므로 skipFlush로 단일 Undo 스냅샷을 확정한다.
    cancelScheduledDataSync();
    commitStyleResourcesChange(nextStyles, pageData.colors ?? {}, { skipFlush: true });
  }, [pageData.styles, pageData.colors, flushPendingMutations, cancelScheduledDataSync, commitStyleResourcesChange]);

  const handleRedefineParagraphStyle = React.useCallback((): void => {
    redefineStyleFromSelection('paragraph');
  }, [redefineStyleFromSelection]);

  const handleRedefineCharacterStyle = React.useCallback((): void => {
    redefineStyleFromSelection('character');
  }, [redefineStyleFromSelection]);

  const lockupActions = useLockupActions(editManagerRef, selectedLayouts);

  const [alignRevision, setAlignRevision] = React.useState(0);
  const [dragPreview, setDragPreview] = React.useState<LayoutPreviewDetail | null>(null);
  const alignActions = useAlignActions({ editManagerRef, selectedLayouts, alignRevision });

  /**
   * 외부 ref에게 노출되는 imperative handle.
   * 저장·교정출력·강판·개판 등 필요한 시점에 호출하면 최신 pageData를
   * 동기적으로 추출하여 반환한다. 대기 중인 rAF 동기화나 textChange debounce가
   * 있으면 취소 후 즉시 element.data를 읽어 항상 최종 편집본을 보장한다.
   */
  React.useImperativeHandle(ref, (): LayoutEditorHandle => ({
    getPageData: (): DocumentData | null => {
      const element = layoutPageRef.current;
      if (!element) return null;
      if (pendingSyncRafRef.current !== null) {
        cancelAnimationFrame(pendingSyncRafRef.current);
        pendingSyncRafRef.current = null;
        dirtyDataRef.current = false;
      }
      if (textDebounceTimerRef.current !== null) {
        clearTimeout(textDebounceTimerRef.current);
        textDebounceTimerRef.current = null;
        textDebouncingRef.current = false;
      }
      const currentData = readMergedDocumentData(element);
      syncDocumentStateRefs(currentData);
      // 다중 페이지 문서의 모든 페이지를 그대로 반환한다 — `pages[0]`만 반환하면
      // 2번째 이후 페이지가 유실된다. 역할 강제 잠금은 로드 시 재계산되므로
      // 저장 데이터에서는 제거하고, 사용자 잠금만 문서에 남긴다.
      return stripForcedLocksFromDocument(currentData);
    },
    getEditorMetadata: (): EditorMetadata => {
      const scrollContainer = previewScrollRef.current;
      const sidebarTab = sidebarRef.current?.getActiveTab();
      const selectedIds = selectedLayoutsRef.current
        .map((l) => l.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);

      const metadata: EditorMetadata = {
        toolbarMode: toolbarModeRef.current,
        selectedElementIds: selectedIds,
        zoom: {
          mode: zoomMode,
          customZoom,
        },
        scrollPosition: scrollContainer
          ? { scrollLeft: scrollContainer.scrollLeft, scrollTop: scrollContainer.scrollTop }
          : undefined,
        sidebarOpen,
        sidebarTab,
        panelStates,
        pageFocus: {
          mode: pageFocusMode,
          pageId: activePageId,
          pageNumber: activePageNumber,
        },
        snapEnabled,
        absoluteInsertDefault,
        showPlaceholderBorders,
        showThreadConnectors,
        showRulers,
      };
      return metadata;
    },
    updateStyleResources: (styles, colors): void => {
      const element = layoutPageRef.current;
      if (!element) return;
      // 1. 엔진 + DOM — styles/colors만 교체하고 포커스/커서/undo를 보존한다.
      element.updateStyleResources(styles, colors);
      // 2. React pageData state — initialPageData 무관, resetHistory 없음.
      //    리본 styleOptions 콤보 목록이 즉시 갱신된다.
      setDocumentData((prev) => applyStyleResources(prev, styles, colors));
      // 3. 선택/포커스 유효 스타일 재계산 — 리본 입력란 수치 즉시 반영.
      recomputeAllStyles();
      // 4. 리본 색상/폰트 옵션 재로드 트리거 (신규 색상 이름 등 반영).
      setResourcesVersion((v) => v + 1);
    },
    replaceDocument,
    refreshBookDocuments: handleRefreshBookDocuments,
  }), [readMergedDocumentData, syncDocumentStateRefs, role, zoomMode, customZoom, sidebarOpen, panelStates, snapEnabled, absoluteInsertDefault, showPlaceholderBorders, showThreadConnectors, showRulers, selectedLayoutsRef, pageFocusMode, activePageId, activePageNumber, recomputeAllStyles, replaceDocument, handleRefreshBookDocuments, stripForcedLocksFromDocument]);

  // ── Popover/툴바 change 핸들러 ─────────────────────────────────
  const {
    handlePopoverTextStyleChange,
    handleToolbarTextStyleChange,
    handleStyleNameChange,
    handleApplyStyleThenNext,
    handleCharacterStyleNameChange,
    handlePopoverParagraphStyleChange,
    handlePopoverColumnSettingChange,
    handlePopoverFrameStyleChange,
    handleZIndexOrderChange,
    handlePopoverImageStyleChange,
    handlePopoverTdStyleChange,
  } = useEditorDialogHandlers({
    selectedLayouts,
    editManagerRef,
    syncPageDataFromElement,
    pushSnapshot,
    recomputeSelectionFrameStyle,
    recomputeSelectionImageStyle,
    setSelectionTextStyle,
    setSelectionParagraphStyle,
    recomputeStyleName,
    setSelectionColumnSetting,
    setSelectionEditableWidth,
    selectedTds,
    setSelectionTdStyle,
  });

  /**
   * 툴바 Select 드롭다운이 닫힐 때 텍스트 편집 포커스를 복원한다.
   *
   * 브라우저 blur(Select가 포커스를 가져가는 등)는 `_onBlur`만 발화하고
   * `_releaseFocus`는 호출하지 않아 `_focusedController`가 유지된다 —
   * 따라서 닫힘 시점에 `focusedTextFrame`가 여전히 마지막 텍스트 편집
   * 대상이고, 커서도 컨트롤러에 보존되어 있다. 이를 그대로
   * `focusTextFrame`에 넘겨 textarea 포커스와 커서를 복원한다.
   * `focusedTextFrame`가 null이면(텍스트 편집을 한 적이 없음) 복원하지 않는다.
   *
   * Select 닫힘 후 FloatingFocusManager의 returnFocus가 트리거(버튼)로
   * 포커스를 되돌려 우리 복원을 덮어쓴다 — 그래서 다음 프레임으로 지연한다.
   */
  const handleSelectCloseRestoreFocus = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const ref = manager.captureEditingFocus();
    if (ref === null) return;
    manager.restoreEditingFocusDeferred(ref);
  }, [editManagerRef]);

  const getFootnoteInsertTarget = React.useCallback((): { frameId: string; offset: number } | null => {
    const manager = editManagerRef.current;
    const ref = manager?.captureEditingFocus() ?? null;
    return ref?.kind === "text" ? { frameId: ref.frameId, offset: ref.offset } : null;
  }, []);

  const handleTableThreadChanged = React.useCallback((): void => {
    setThreadRevision((v) => v + 1);
  }, []);

  const {
    cellBlockActive,
    canMerge,
    canUnmerge,
    canEqualize,
    insertRowAbove,
    insertRowBelow,
    insertColLeft,
    insertColRight,
    deleteRow: deleteTableRow,
    deleteCol: deleteTableCol,
    merge: mergeCells,
    unmerge: unmergeCell,
    equalizeColWidth,
    equalizeRowHeight,
    selectedCellCount,
    applyTableBorder,
    applyTableDiagonalAction,
    rowAutoGrow,
    toggleRowAutoGrow,
    headerRowCount,
    setHeaderRowCount,
    rowHeightMm,
    setRowHeightMm,
    rowMaxHeightMm,
    setRowMaxHeightMm,
    footerRowCount,
    setFooterRowCount,
    rowKeepWithNext,
    toggleRowKeepWithNext,
    rowBreakBefore,
    toggleRowBreakBefore,
    splitTableToNextFrame,
  } = useEditorTableActions({
    editManagerRef,
    selectedTds,
    selectedLayouts,
    syncPageDataFromElement,
    pushSnapshot,
    flushPendingMutations,
    onThreadChanged: handleTableThreadChanged,
    documentRevision: threadRevision,
  });

  const handleApplyTableBorder = React.useCallback(
    (side: TableBorderSide, face: TableBorderFaceValue): void => {
      applyTableBorder(side, face);
      recomputeSelectionTdStyle(selectedLayouts);
    },
    [applyTableBorder, recomputeSelectionTdStyle, selectedLayouts],
  );

  const handleApplyTableDiagonal = React.useCallback(
    (side: TableDiagonalSide, width: number, color: string | undefined): void => {
      applyTableDiagonalAction(side, width, color);
      recomputeSelectionTdStyle(selectedLayouts);
    },
    [applyTableDiagonalAction, recomputeSelectionTdStyle, selectedLayouts],
  );

  const handleFrameDimensionChange = React.useCallback(
    (field: 'x' | 'y' | 'w' | 'h', value: number): void => {
      if (lockupActions.hasLockupMember) return;
      const frames = selectedLayouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
      if (frames.length < 1) return;
      for (const frame of frames) {
        switch (field) {
          case 'x': frame.left = value; break;
          case 'y': frame.top = value; break;
          case 'w': {
            // 걸침 정적 프레임의 단수 편집은 총단수 의미다(B-26). 소유 잔여는
            // left가 결정하므로 초과분이 건넌 면(destWidth)에 반영되고, 총단수가
            // 소유 잔여 이하로 줄면 걸침이 해소된다.
            const span = frame.engine?.crossPageSpan;
            const parentModel = frame.parentModel;
            if (span?.totalColumns !== undefined && parentModel && (frame.position ?? 'static') === 'static') {
              const ownerCols = Math.max(1, parentModel.columnCount - frame.left);
              if (value > ownerCols) {
                const cp = frame.crossPage ?? { direction: 'next' as const, destCount: 1, destWidth: 1 };
                frame.crossPage = { ...cp, destWidth: value - ownerCols };
              } else {
                frame.crossPage = undefined;
                frame.width = value;
              }
            } else {
              frame.width = value;
            }
            break;
          }
          case 'h': frame.height = value; break;
        }
      }
      syncPageDataFromElement();
      pushSnapshot();
      recomputeSelectionFrameStyle(selectedLayouts);
    },
    [selectedLayouts, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, lockupActions.hasLockupMember],
  );

  const handlePaddingChange = React.useCallback(
    (field: 'pt' | 'pr' | 'pb' | 'pl', value: number): void => {
      if (lockupActions.hasLockupMember) return;
      const frames = selectedLayouts.filter((l): l is LayoutFrameElement => l instanceof LayoutFrameElement);
      if (frames.length < 1) return;
      for (const frame of frames) {
        switch (field) {
          case 'pt': frame.paddingTop = value; break;
          case 'pr': frame.paddingRight = value; break;
          case 'pb': frame.paddingBottom = value; break;
          case 'pl': frame.paddingLeft = value; break;
        }
      }
      syncPageDataFromElement();
      pushSnapshot();
      recomputeSelectionFrameStyle(selectedLayouts);
    },
    [selectedLayouts, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, lockupActions.hasLockupMember],
  );

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    manager.snapEnabled = snapEnabled;
  }, [snapEnabled]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    manager.showPlaceholderBorders = showPlaceholderBorders;
  }, [showPlaceholderBorders]);

  // "안내선 표시" 토글은 bleed 가이드 라인 표시도 함께 제어한다 (§4.4).
  // off면 가이드 라인만 숨고 bleed 콘텐츠 표시(containment 완화)는 유지된다 (T3).
  React.useEffect(() => {
    const doc = layoutPageRef.current;
    if (!doc) return;
    doc.bleedGuideVisible = showPlaceholderBorders;
  }, [showPlaceholderBorders]);

  React.useEffect(() => {
    if (!editManagerForProvider) return;
    editManagerForProvider.showThreadConnectors = showThreadConnectors;
  }, [editManagerForProvider, showThreadConnectors]);

  React.useEffect(() => {
    if (!editManagerForProvider) return;
    editManagerForProvider.smartGuidesEnabled = resolvedFeatures.rulersAndGuides === true;
  }, [editManagerForProvider, resolvedFeatures.rulersAndGuides]);

  React.useEffect(() => {
    toolbarModeRef.current = toolbarMode;
  }, [toolbarMode]);

  React.useEffect(() => {
    if (!resourcesReady) return;
    resetHistory();
  }, [initialPageData, resourcesReady, resetHistory]);

  React.useEffect(() => {
    const { insertMode, layoutEditMode, textEditMode, imageEditMode } = resolveEditState(
      toolbarMode,
      ctrlPressed,
      absoluteInsertDefault,
      tableRows,
      tableCols,
      tableFillCells,
      resolvedFeatures.tableAutoGrowAndSplit === true ? 'at-least' : undefined,
    );
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    manager.layoutEditMode = layoutEditMode;
    manager.textEditMode = textEditMode;
    manager.imageEditMode = imageEditMode;
    manager.insertMode = insertMode;
  }, [toolbarMode, ctrlPressed, absoluteInsertDefault, tableRows, tableCols, tableFillCells, resolvedFeatures]);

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
      const resolved = resolveToolbarModeFromModeState(next, absoluteInsertDefaultRef.current);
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
   * 텍스트 편집 모드 활성 시 role/id 필터가 비어있으면 모든 textFrame가
   * 비활성화된다 ("모두 허용하지 않음 규칙"). LayoutEditor는 role/id 기반
   * 제한 없이 텍스트 편집을 허용하므로, mount시 `null`로 초기화하여
   * 모든 role의 textFrame를 편집 가능 상태로 둔다.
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
    const rootId = resolveEditableRootId(pageData, role);
    editManagerRef.current.setEditableRootId(rootId);
  }, [pageData, role]);

  const insertContextMenu = useInsertContextMenu({
    syncPageDataFromElement,
    recomputeSelectionFrameStyle,
    role,
  });

  const handleOverrideMasterFrameRef = React.useRef<(pageId: string, masterOriginId: string) => void>(() => { });
  const handleOverrideAllMasterFramesRef = React.useRef<(pageId: string) => void>(() => { });
  const handleDetachMasterFrameRef = React.useRef<(pageId: string, frameId: string) => void>(() => { });
  const handleReapplyMasterLayoutRef = React.useRef<(pageIds: string[]) => void>(() => { });

  const masterPageStatusMaps = React.useMemo(() => {
    const overridable = new Map<string, boolean>();
    const overridden = new Map<string, boolean>();
    const slotPosByPageId = resolvePageSlotPosMap(pageData);
    for (const page of pageData.pages ?? []) {
      if (!page.id) continue;
      if (hasOverridableMasterFramesOnPage(pageData, page.id, slotPosByPageId.get(page.id))) {
        overridable.set(page.id, true);
      }
      if (hasOverriddenMasterFramesOnPage(page)) {
        overridden.set(page.id, true);
      }
    }
    return { overridable, overridden };
  }, [pageData]);

  const editorContextMenu = useEditorContextMenu({
    editManager: editManagerRef,
    rootRef,
    selectedLayoutsRef,
    syncPageDataFromElement,
    pushSnapshot,
    recomputeSelectionFrameStyle,
    role,
    isReady: resourcesReady,
    onDeleteRequest: () => setDeleteConfirmOpen(true),
    onZIndexOrderChange: handleZIndexOrderChange,
    canMerge,
    canUnmerge,
    canEqualize,
    onMerge: mergeCells,
    onUnmerge: unmergeCell,
    onEqualizeColWidth: equalizeColWidth,
    onEqualizeRowHeight: equalizeRowHeight,
    ...(onSavePattern !== undefined && { onSavePattern }),
    pageData,
    ensureSpreadMounted,
    resolveThreadPageId,
    onOverrideMasterFrame: (pageId, masterOriginId) => handleOverrideMasterFrameRef.current(pageId, masterOriginId),
    onOverrideAllMasterFrames: (pageId) => handleOverrideAllMasterFramesRef.current(pageId),
    onDetachMasterFrame: (pageId, frameId) => handleDetachMasterFrameRef.current(pageId, frameId),
    onReapplyMasterLayout: (pageId) => handleReapplyMasterLayoutRef.current([pageId]),
    pageOverridableMap: masterPageStatusMaps.overridable,
    pageOverriddenMap: masterPageStatusMaps.overridden,
    isMasterEditing: editingContext.kind === 'master',
    alignActions,
  });

  const closeAllContextMenus = React.useCallback((): void => {
    insertContextMenu.onClose();
    editorContextMenu.onClose();
  }, [insertContextMenu, editorContextMenu]);

  const handleUndo = React.useCallback((): void => {
    closeAllContextMenus();
    flushPendingMutations();
    undo();
    revisionRef.current += 1;
    layoutSessionClientRef.current?.notifyEditorChanged();
    // restoreSnapshot이 element.data를 동기적으로 갱신하므로,
    // undo 직후 React pageData state를 동기화한다.
    // 이렇게 하지 않으면 저장 시 undo 이전의 stale한 pageData가 저장된다.
    syncPageDataFromElement();
    setThreadRevision((v) => v + 1);
  }, [closeAllContextMenus, flushPendingMutations, undo, syncPageDataFromElement]);

  React.useEffect(() => {
    undoRef.current = handleUndo;
    lastSnapshotRef.current = getLastSnapshot;
  }, [handleUndo, getLastSnapshot]);

  const handleRedo = React.useCallback((): void => {
    closeAllContextMenus();
    flushPendingMutations();
    redo();
    revisionRef.current += 1;
    layoutSessionClientRef.current?.notifyEditorChanged();
    // restoreSnapshot이 element.data를 동기적으로 갱신하므로,
    // redo 직후 React pageData state를 동기화한다.
    // 이렇게 하지 않으면 저장 시 redo 이전의 stale한 pageData가 저장된다.
    syncPageDataFromElement();
    setThreadRevision((v) => v + 1);
  }, [closeAllContextMenus, flushPendingMutations, redo, syncPageDataFromElement]);

  React.useEffect(() => {
    const isUndoShortcut = (e: KeyboardEvent): boolean =>
      (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey;
    const isRedoShortcut = (e: KeyboardEvent): boolean =>
      (e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey));

    const isEditableTarget = (target: EventTarget | null): boolean => {
      const active = target instanceof Element ? target : null;
      return active instanceof HTMLInputElement
        || active instanceof HTMLTextAreaElement
        || active instanceof HTMLSelectElement
        || (active instanceof HTMLElement && active.isContentEditable);
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (!isUndoShortcut(e) && !isRedoShortcut(e)) return;
      const manager = editManagerRef.current;
      // 레이아웃 단락 편집 중(focusedTextFrame)에도 문서 단위 undo를 실행한다(기존 동작).
      // 각주 편집 중(focusedNote)도 문서 단위 undo이지만 세션 textarea를 resync로 재동기한다.
      // 그 외 입력 필드(다이얼로그 등)에서는 브라우저 native undo가 우선한다.
      if (!manager?.focusedTextFrame && !manager?.focusedNote && isEditableTarget(e.target)) return;
      e.preventDefault();
      if (isUndoShortcut(e)) handleUndo();
      else handleRedo();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [handleUndo, handleRedo, editManagerRef]);

  /**
   * 지면 편집 영역(preview) 클릭 시 상단 툴바·좌측 모드 툴바·우측 사이드바의
   * input/button에서 blur하여 포커스를 해제한다.
   *
   * mousedown이 편집 영역 내부에서 발생한 경우에만 blur하고,
   * 툴바·사이드바·모드 툴바 내부에서 발생한 클릭은 무시한다.
   * rootRef 내의 모든 UI 패널에 포커스가 있을 수 있으므로
   * activeElement가 rootRef 내부에 속해 있으면 blur한다.
   */
  React.useEffect(() => {
    const handleMouseDown = (e: MouseEvent): void => {
      const root = rootRef.current;
      const preview = previewRef.current;
      if (!root || !preview) return;
      if (!preview.contains(e.target as Node)) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && root.contains(active) && active !== root) {
        active.blur();
      }
    };
    document.addEventListener('mousedown', handleMouseDown, true);
    return () => document.removeEventListener('mousedown', handleMouseDown, true);
  }, []);

  /**
   * 좌측 툴바 모드 변경을 가로채 필요한 전처리를 수행하는 wrapper.
   *
   * `'draw-table'` 모드 요청 시 즉시 모드를 전환하지 않고 먼저 행/열 입력
   * 다이얼로그를 연다. 사용자가 다이얼로그에서 행/열을 확정하면 그 때
   * `tableRows`/`tableCols` state를 갱신하고 `setToolbarMode('draw-table')`로
   * 실제 삽입 모드로 전환한다. 다이얼로그 취소 시에는 모드 전환을 하지 않는다.
   *
   * 그 외 모드는 그대로 `setToolbarMode`에 위임한다.
   *
   * @param next - 전환하려는 툴바 모드
   */
  const handleToolbarModeChange = React.useCallback((next: ToolbarMode): void => {
    if (next === 'draw-table') {
      setTableInsertDialogOpen(true);
      return;
    }
    setToolbarMode(next);
  }, []);

  // ── 키보드 단축키 ─────────────────────────────────────────────
  const handleToggleThreadConnectors = React.useCallback((): void => {
    const next = !showThreadConnectors;
    setShowThreadConnectors(next);
    if (next) {
      previewSnapshotRef.current = null;
      setIsPreviewMode(false);
    }
    onDirtyChange?.();
  }, [showThreadConnectors, onDirtyChange]);

  const resolveThreadParaId = React.useCallback((): string | null => {
    const layout = selectedLayoutsRef.current[0];
    if (!layout || layout.localName !== 'x-layout-frame') return null;
    const para = layout.querySelector('x-layout-text-frame');
    return para?.id || null;
  }, []);

  const handleThreadUnlink = React.useCallback((): void => {
    const manager = editManagerRef.current;
    const frameId = resolveThreadParaId();
    if (manager && frameId) manager.unlinkTextFrame(frameId);
  }, [resolveThreadParaId]);

  const handleThreadSplit = React.useCallback((): void => {
    const manager = editManagerRef.current;
    const frameId = resolveThreadParaId();
    if (manager && frameId) manager.splitThread(frameId, 'after');
  }, [resolveThreadParaId]);

  const handleThreadLinkSelected = React.useCallback((): void => {
    const manager = editManagerRef.current;
    const frames = selectedLayoutsRef.current.filter((layout) => layout.localName === 'x-layout-frame');
    if (!manager || frames.length < 2) return;
    // 선택 순서(selectedLayouts 배열 순서)를 그대로 사용한다 — DOM 트리 순서로
    // 정렬하면 "선택 순서대로 연결" 라벨과 달리 하단→상단 역방향 연결이 불가능하다.
    for (let i = 1; i < frames.length; i++) {
      const ok = manager.linkTextFrames(
        frames[i - 1] as unknown as LayoutFrameElement,
        frames[i] as unknown as LayoutFrameElement,
      );
      // 거절(target-has-content 등) 시 이후 프레임을 계속 연결하면 엉뚱한
      // 별개 스레드가 만들어지므로 중단한다.
      if (!ok) break;
    }
  }, []);

  const handleThreadConfirm = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (manager && threadConfirm) {
      manager.linkTextFrames(threadConfirm.sourceId, threadConfirm.targetId, { force: true });
    }
    setThreadConfirm(null);
  }, [editManagerRef, threadConfirm]);

  const handleQuickAddPageRef = React.useRef<((afterPageId: string | null) => void) | null>(null);
  const handleQuickAddShortcut = React.useCallback((): void => {
    handleQuickAddPageRef.current?.(null);
  }, []);

  useEditorKeyboard({
    editManagerRef,
    selectedLayoutsRef,
    setToolbarMode: handleToolbarModeChange,
    setCtrlPressed,
    displayZoomPercentRef,
    setCustomZoom,
    setZoomMode,
    handleCopy,
    handleCut,
    handlePaste,
    handleZIndexOrderChange,
    setDeleteConfirmOpen,
    deleteConfirmOpen,
    onToggleThreadConnectors: handleToggleThreadConnectors,
    onToggleRulers: handleToggleRulers,
    ensureSpreadMounted,
    resolveThreadPageId,
    onOverrideAllMasterFrames: () => {
      if (editingContext.kind === 'master') return;
      if (activePageId) handleOverrideAllMasterFramesRef.current(activePageId);
    },
    isViewer,
    onTogglePreviewMode: handleTogglePreviewMode,
    onOpenFindReplace: findReplaceEnabled ? findReplace.openFindReplace : undefined,
    onQuickAddPage: handleQuickAddShortcut,
    onToggleSidebar: handleSidebarToggle,
  });

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleInsert = (event: EditManagerEvent): void => {
      if (event.canceled) return;
      const element = event.element as LayoutFrameElement | undefined;
      if (!element) return;

      const firstColor = documentColorOptionsRef.current[0]?.name;
      if (
        element.shape === 'line' &&
        firstColor &&
        (!element.lineStyle?.strokeColor ||
          (element.lineStyle.strokeColor === 'black' &&
            !documentColorOptionsRef.current.some((c) => c.name === 'black')))
      ) {
        element.lineStyle = { ...element.lineStyle, strokeColor: firstColor };
      }

      if (!persistentDrawModeRef.current) {
        if (element.contentType === 'text-frame') {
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
      // 취소 동작에서는 insert 모드를 유지한다 (handleInsert와 달리 모드 전환하지 않음).
    };
    manager.addEventListener('insert', handleInsert);
    manager.addEventListener('insertCancel', handleInsertCancel);
    return () => {
      manager.removeEventListener('insert', handleInsert);
      manager.removeEventListener('insertCancel', handleInsertCancel);
    };
  }, [role, insertContextMenu]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;

    /**
     * element.data 추출 → setDocumentData → pushSnapshot 파이프라인.
     * onDocumentDataChange는 제거되었다 — 외부에서 데이터가 필요하면
     * ref.current.getPageData()를 호출한다.
     *
     * element.data getter는 engine.extractData에 위임하므로, 엔진이 dirty
     * 상태(textFrame.data setter 후 scheduleRender가 아직 실행되지 않은 경우 등)면
     * createDirtyError가 throw된다. 이를 방지하기 위해 먼저 element.layout()을
     * 호출하여 전체 엔진 트리를 동기적으로 clean 상태로 만든다.
     */
    const scheduleDataSync = (): void => {
      const element = layoutPageRef.current;
      if (!element) return;
      const currentData = readMergedDocumentData(element);
      syncDocumentStateRefs(currentData);
      pushSnapshot(currentData);
      onDirtyChange?.();
    };

    const flushDataSync = (): void => {
      pendingSyncRafRef.current = null;
      if (!dirtyDataRef.current) return;
      dirtyDataRef.current = false;
      scheduleDataSync();
    };

    /**
     * textChange debounce flush: 2초 대기 후 한 번만 실행.
     * 타이핑 중 매 키스트로크마다 element.data를 추출하는 부하를 회피한다.
     */
    const flushTextDebounce = (): void => {
      textDebounceTimerRef.current = null;
      textDebouncingRef.current = false;
      scheduleDataSync();
    };

    /**
     * textChange: 2초 debounce 후 pushSnapshot.
     * debounce 대기 중 비텍스트 mutation이 들어오면 즉시 flush 후 처리.
     *
     * dirty 신호: debounce 대기 즉시 발화한다. flush는 2초 후에 일어나므로,
     * dirty 신호도 debounce에 맞추면 타이핑 직후 탭 이동 시 beforeunload 가드
     * (`enableBeforeUnload: () => isDirty`)가 작동하지 않아 변경사항이 유실된다.
     */
    const handleTextChange = (): void => {
      if (isRestoringRef.current) return;
      if (isMutationBatching()) return;
      // 대기 중인 rAF가 있으면 취소하고 debounce로 전환
      if (pendingSyncRafRef.current !== null) {
        cancelAnimationFrame(pendingSyncRafRef.current);
        pendingSyncRafRef.current = null;
        dirtyDataRef.current = false;
      }
      // 기존 debounce 타이머가 있으면 연장
      if (textDebounceTimerRef.current !== null) {
        clearTimeout(textDebounceTimerRef.current);
      }
      textDebouncingRef.current = true;
      textDebounceTimerRef.current = setTimeout(flushTextDebounce, TEXT_DEBOUNCE_MS);
      onDirtyChange?.();
    };

    /**
     * 비텍스트 mutation: 즉시 실행.
     * textChange debounce가 대기 중이면 먼저 flush하여 타이핑 분량을 보존.
     */
    const handleMutation = (event: EditManagerEvent): void => {
      if (isRestoringRef.current) return;
      if (event.canceled) return;
      if (isMutationBatching()) return;
      // textChange debounce가 대기 중이면 즉시 flush
      if (textDebouncingRef.current) {
        if (textDebounceTimerRef.current !== null) {
          clearTimeout(textDebounceTimerRef.current);
          textDebounceTimerRef.current = null;
        }
        textDebouncingRef.current = false;
        scheduleDataSync();
      }
      if (pendingSyncRafRef.current !== null) {
        dirtyDataRef.current = true;
        return;
      }
      scheduleDataSync();
      pendingSyncRafRef.current = requestAnimationFrame(flushDataSync);
    };

    const handleFramePropertyChange = (event: EditManagerEvent): void => {
      if (isRestoringRef.current) return;
      if (event.canceled) return;
      if (isMutationBatching()) return;
      const prop = event.framePropertyDetail?.property;
      // 잠금은 유닛(lockup) 단위 다중 프레임 변경이 한 틱에 발생한다. 즉시
      // 스냅샷을 만들면 첫 멤버만 잠긴 중간 상태가 undo 스택에 남으므로,
      // dirty만 즉시 올리고 데이터 동기화/스냅샷은 다음 rAF로 모아 1스텝으로 기록한다.
      if (prop === 'lock') {
        dirtyDataRef.current = true;
        if (pendingSyncRafRef.current === null) {
          pendingSyncRafRef.current = requestAnimationFrame(flushDataSync);
        }
        onDirtyChange?.();
        return;
      }
      // textChange debounce가 대기 중이면 즉시 flush
      if (textDebouncingRef.current) {
        if (textDebounceTimerRef.current !== null) {
          clearTimeout(textDebounceTimerRef.current);
          textDebounceTimerRef.current = null;
        }
        textDebouncingRef.current = false;
        scheduleDataSync();
      }

      if (pendingSyncRafRef.current !== null) {
        dirtyDataRef.current = true;
      } else {
        scheduleDataSync();
        pendingSyncRafRef.current = requestAnimationFrame(flushDataSync);
      }

      if (prop === 'zIndex' || prop === 'role' || prop === 'priority') {
        const current = selectedLayoutsRef.current;
        if (current.length > 0) {
          recomputeSelectionFrameStyle(current);
        }
      }
      // 표시/숨김은 스레드 가용 용량·오버셋 상태를 바꾼다 — 칩을 재파생한다.
      if (prop === 'visible') {
        setThreadRevision((v) => v + 1);
      }
    };
    const handleThreadChange = (event: EditManagerEvent): void => {
      if (event.threadChangeDetail?.kind === 'reject') {
        const reason = event.threadChangeDetail.reason;
        if (reason === 'target-has-content' && event.threadChangeDetail.sourceId && event.threadChangeDetail.targetId) {
          setThreadConfirm({
            sourceId: event.threadChangeDetail.sourceId,
            targetId: event.threadChangeDetail.targetId,
          });
          return;
        }
        const messages: Record<string, string> = {
          'target-threaded': '대상 프레임이 이미 다른 스레드에 연결되어 있습니다.',
          'same-story': '이미 같은 스레드에 속한 프레임입니다.',
          self: '같은 프레임끼리는 연결할 수 없습니다.',
          locked: '잠긴 프레임은 연결할 수 없습니다.',
          'not-found': '프레임을 찾을 수 없습니다.',
          invalid: '잘못된 연결 위치입니다.',
        };
        logger.warn(`[스레드 연결 실패] ${messages[reason ?? ''] ?? reason ?? '알 수 없는 사유'}`);
        return;
      }
      handleMutation(event);
      setThreadRevision((v) => v + 1);
    };
    const handleLayoutResize = (event: EditManagerEvent): void => {
      setDragPreview(null);
      handleMutation(event);
      const current = selectedLayoutsRef.current;
      if (current.length > 0) {
        recomputeSelectionFrameStyle(current);
      }
    };
    const handleLayoutMove = (event: EditManagerEvent): void => {
      setDragPreview(null);
      handleMutation(event);
      const current = selectedLayoutsRef.current;
      if (current.length > 0) {
        recomputeSelectionFrameStyle(current);
      }
    };
    const handleLayoutPreview = (event: EditManagerEvent): void => {
      setDragPreview(event.layoutPreviewDetail ?? null);
    };
    const handleZOrderChange = (event: EditManagerEvent): void => {
      handleMutation(event);
      const current = selectedLayoutsRef.current;
      if (current.length > 0) {
        recomputeSelectionFrameStyle(current);
      }
    };

    const handleAlignChange = (event: EditManagerEvent): void => {
      handleMutation(event);
      const current = selectedLayoutsRef.current;
      if (current.length > 0) {
        recomputeSelectionFrameStyle(current);
      }
      setAlignRevision((v) => v + 1);
    };
    const handleAlignKeyObjectChange = (): void => {
      setAlignRevision((v) => v + 1);
    };

    const handleDragPageSpanChange = (event: EditManagerEvent): void => {
      setDragSpanPageIds(event.pageIds ?? []);
    };
    const handlePageGuidesChange = (): void => {
      setGuideRevision((v) => v + 1);
      scheduleDataSync();
    };

    manager.addEventListener('textChange', handleTextChange);
    manager.addEventListener('layoutMove', handleLayoutMove);
    manager.addEventListener('layoutResize', handleLayoutResize);
    manager.addEventListener('layoutPreview', handleLayoutPreview);
    manager.addEventListener('layoutAdd', handleMutation);
    manager.addEventListener('layoutRemove', handleMutation);
    manager.addEventListener('framePropertyChange', handleFramePropertyChange);
    manager.addEventListener('threadChange', handleThreadChange);

    manager.addEventListener('lockupChange', handleMutation);
    manager.addEventListener('zOrderChange', handleZOrderChange);
    manager.addEventListener('alignChange', handleAlignChange);
    manager.addEventListener('alignKeyObjectChange', handleAlignKeyObjectChange);
    manager.addEventListener('dragPageSpanChange', handleDragPageSpanChange);
    manager.addEventListener('pageGuidesChange', handlePageGuidesChange);
    manager.addEventListener('documentMutation', handleMutation);

    return () => {
      manager.removeEventListener('textChange', handleTextChange);
      manager.removeEventListener('layoutMove', handleLayoutMove);
      manager.removeEventListener('layoutResize', handleLayoutResize);
      manager.removeEventListener('layoutPreview', handleLayoutPreview);
      manager.removeEventListener('layoutAdd', handleMutation);
      manager.removeEventListener('layoutRemove', handleMutation);
      manager.removeEventListener('framePropertyChange', handleFramePropertyChange);
      manager.removeEventListener('threadChange', handleThreadChange);
      manager.removeEventListener('lockupChange', handleMutation);
      manager.removeEventListener('zOrderChange', handleZOrderChange);
      manager.removeEventListener('alignChange', handleAlignChange);
      manager.removeEventListener('alignKeyObjectChange', handleAlignKeyObjectChange);
      manager.removeEventListener('dragPageSpanChange', handleDragPageSpanChange);
      manager.removeEventListener('pageGuidesChange', handlePageGuidesChange);
      manager.removeEventListener('documentMutation', handleMutation);
      if (pendingSyncRafRef.current !== null) {
        cancelAnimationFrame(pendingSyncRafRef.current);
        pendingSyncRafRef.current = null;
      }
      if (textDebounceTimerRef.current !== null) {
        clearTimeout(textDebounceTimerRef.current);
        textDebounceTimerRef.current = null;
      }
    };
  }, [onDirtyChange, pushSnapshot, recomputeSelectionFrameStyle, isRestoringRef, selectedLayoutsRef]);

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

  React.useEffect(() => () => { EditorResourceRegistry.releaseImageCache(); }, []);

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
      const manager = editManagerRef.current;
      if (manager) {
        manager.reset();
        manager.reattachControllers();
      }
    };
  }, []);

  const handlePageSettingConfirm = React.useCallback(
    (column: ColumnSetting, text: TextStyleSetting, textFrame: ParagraphStyleSetting, styleName?: string | null): void => {
      setColumnSetting(column);
      setTextStyle(text);
      setParagraphStyle(textFrame);

      const element = layoutPageRef.current;
      if (!element) return;
      ensureSpreadsMounted(pageSettingTargetIds);
      const resolveById = (id: string): LayoutPageElement | null =>
        element.items.find((page) => page.id === id) ?? null;
      const resolved = pageSettingTargetIds
        .map(resolveById)
        .filter((page): page is LayoutPageElement => page !== null);
      const targets = resolved.length > 0
        ? resolved
        : [getActivePageElement()].filter(
          (page): page is LayoutPageElement => page !== null,
        );
      if (targets.length === 0) return;
      for (const page of targets) {
        page.columns = column.columnWidths.length > 0 ? column.columnWidths : column.columnCount;
        page.gap = column.gap;
        page.paragraphStyle = { ...textFrame } as ParagraphStyle;
        page.textStyle = { ...text } as TextStyle;
        if (styleName !== undefined) {
          page.styleName = styleName === null || styleName === '' ? undefined : styleName;
        }
      }

      const currentData = readMergedDocumentData(element);
      syncDocumentStateRefs(currentData);
      pushSnapshot(currentData);
      onDirtyChange?.();
    },
    [getActivePageElement, pageSettingTargetIds, ensureSpreadsMounted, pushSnapshot, onDirtyChange, readMergedDocumentData],
  );

  /**
   * 페이지 배열을 새 배열로 교체해 재주입한다 (ARCHITECTURE.md "Page Management" 공통 절차).
   *
   * flush-then-read 후 `pages`만 교체한 새 `DocumentData`를 구성하고,
   * `applyProgressiveRendering` + `element.data = next`로 id 기반 reconcile과
   * `layout()`을 수행한다. 변경분은 undo 스냅샷에 push되고 dirty 신호를 발화한다.
   * `current`/`current.pages`를 mutate하지 않는다.
   *
   * @param nextPages - 교체할 전체 페이지 배열 (새 배열)
   * @returns 없음
   * @throws 없음
   *
   * 문서 커밋 = 1 Undo 스냅샷. `pruneLongDoc`이면 본문에서 참조가 사라진 긴 문서 고아 엔트리
   * (각주·미주·색인·앵커·상호참조) 정리를 같은 커밋에 포함한다 — 정리 단계의
   * `documentMutation` 스냅샷은 배치로 억제하고 최종 상태를 한 번만 push한다.
   */
  const commitPages = React.useCallback((nextPages: PageData[], options?: { pruneLongDoc?: boolean }): void => {
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readMergedDocumentData(element);
    if (editingContextRef.current.kind === 'master') {
      const targetMasterId = editingContextRef.current.masterId;
      const cleanedNextPages = nextPages.map((slot) => {
        const { masterId: _mid, ...rest } = slot;
        return rest;
      });
      const nextMasters = (current.masters ?? []).map((m) =>
        m.id === targetMasterId ? { ...m, pages: cleanedNextPages } : m,
      );
      commitDocument({ ...current, masters: nextMasters });
      return;
    }
    const syncedDoc = syncDocumentSpreadMargins(current, { ...current, pages: nextPages });
    commitDocument(syncedDoc, options);
  }, [readMergedDocumentData, commitDocument]);

  const handleEnterMasterEdit = React.useCallback((masterId: string): void => {
    const element = layoutPageRef.current;
    if (!element) return;
    const currentDoc = readMergedDocumentData(element);
    if (!buildMasterEditViewData(currentDoc, masterId)) return;
    setPageAddOpen(false);
    editingContextRef.current = { kind: 'master', masterId };
    setEditingContext({ kind: 'master', masterId });
    writeDocumentToElement(element, currentDoc);
  }, [readMergedDocumentData, writeDocumentToElement]);

  const handleExitMasterEdit = React.useCallback((): void => {
    if (editingContextRef.current.kind !== 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const restoredDoc = readMergedDocumentData(element);
    editingContextRef.current = { kind: 'document' };
    setEditingContext({ kind: 'document' });
    commitDocument(restoredDoc);
  }, [readMergedDocumentData, commitDocument]);

  const handleOverrideMasterFrame = React.useCallback((pageId: string, masterOriginId: string): void => {
    if (editingContext.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const slotPos = resolvePageSlotPos(current, pageId);
    const res = overrideMasterFrameOnPage(current, pageId, masterOriginId, slotPos);
    if (!res) return;
    commitDocument(res.doc);
    requestAnimationFrame(() => {
      editManagerRef.current?.selectLayoutExclusive(res.createdFrameId);
    });
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  const handleConnectPrimaryTextFlow = React.useCallback((pageIds: ReadonlyArray<string>): void => {
    if (editingContext.kind === 'master' || pageIds.length < 2) return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const res = connectPrimaryTextFlow(current, pageIds);
    if (!res.storyId) return;
    commitDocument(res.doc);
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  const handleOverrideAllMasterFrames = React.useCallback((pageIdOrIds: string | ReadonlyArray<string>): void => {
    if (editingContext.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const pageIds = typeof pageIdOrIds === 'string' ? [pageIdOrIds] : pageIdOrIds;
    if (pageIds.length === 0) return;
    const current = readElementDataSafe(element);
    const res = overrideAllMasterFramesOnPage(current, pageIds);
    if (res.createdFrameIds.length === 0) return;
    commitDocument(res.doc);
    requestAnimationFrame(() => {
      if (res.createdFrameIds[0]) {
        editManagerRef.current?.selectLayoutExclusive(res.createdFrameIds[0]);
      }
    });
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  const handleDetachMasterFrame = React.useCallback((pageId: string, frameOrOriginId: string): void => {
    if (editingContext.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const res = detachMasterFrameOnPage(current, pageId, frameOrOriginId);
    if (!res) return;
    commitDocument(res.doc);
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  const handleDetachAllMasterFrames = React.useCallback((pageIds: string[]): void => {
    if (editingContext.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const res = detachAllMasterFramesOnPage(current, pageIds);
    if (res.detachedCount === 0) return;
    commitDocument(res.doc);
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  const handleReapplyMasterLayout = React.useCallback((pageIds: string[]): void => {
    if (editingContext.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const res = reapplyMasterPreservingContent(current, pageIds);
    if (res.doc === current) return;
    commitDocument(res.doc);
  }, [editingContext.kind, readElementDataSafe, commitDocument]);

  handleOverrideMasterFrameRef.current = handleOverrideMasterFrame;
  handleOverrideAllMasterFramesRef.current = handleOverrideAllMasterFrames;
  handleDetachMasterFrameRef.current = handleDetachMasterFrame;
  handleReapplyMasterLayoutRef.current = handleReapplyMasterLayout;

  React.useEffect(() => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const onOverrideReq = (event: EditManagerEvent): void => {
      if (!event.masterOverrideDetail) return;
      handleOverrideMasterFrameRef.current(
        event.masterOverrideDetail.pageId,
        event.masterOverrideDetail.masterOriginId,
      );
    };
    const onPrimaryActivateReq = (event: EditManagerEvent): void => {
      const detail = event.masterPrimaryActivateDetail;
      if (!detail || editingContextRef.current.kind === 'master') return;
      const element = layoutPageRef.current;
      if (!element) return;
      const current = readElementDataSafe(element);
      const slotPos = resolvePageSlotPos(current, detail.pageId);
      const res = overrideMasterFrameOnPage(current, detail.pageId, detail.rootMasterOriginId, slotPos);
      if (!res) return;
      const targetCreatedId = res.originToCreatedIdMap.get(detail.targetMasterOriginId) ?? res.createdFrameId;
      commitDocument(res.doc);
      if (detail.kind === 'text') {
        setToolbarMode('text-edit');
      }
      requestAnimationFrame(() => {
        const createdEl = element.querySelector<LayoutFrameElement>(
          `x-layout-frame[id="${targetCreatedId}"]`,
        );
        if (!createdEl) return;
        const mgr = editManagerRef.current;
        if (!mgr) return;
        if (detail.kind === 'text') {
          const tf = createdEl.querySelector<LayoutTextFrameElement>('x-layout-text-frame');
          if (tf) {
            mgr.textEditMode = true;
            mgr.focusTextFrame(tf);
            const controller = mgr.focusedController;
            if (controller) {
              const offset = controller.getOffsetFromPoint(detail.clientX, detail.clientY);
              if (offset !== null) {
                controller.setCursor({ textOffset: offset });
              }
            }
            return;
          }
        }
        mgr.selectLayoutExclusive(targetCreatedId);
      });
    };
    const onPlaceGunBefore = (): void => {
      beginMutationBatch();
    };
    const onPlaceGunAfter = (event: EditManagerEvent): void => {
      endMutationBatch();
      if (!event.placeGunAfterDetail?.success) return;
      syncPageDataFromElement();
      pushSnapshot();
    };
    manager.setMasterAutoOverrideHandler((req) => {
      if (editingContextRef.current.kind === 'master') return null;
      const element = layoutPageRef.current;
      if (!element) return null;
      const current = readElementDataSafe(element);
      const slotPos = resolvePageSlotPos(current, req.pageId);
      const res = overrideMasterFrameOnPage(current, req.pageId, req.rootMasterOriginId, slotPos);
      if (!res) return null;
      // Place Gun 단일 Undo 계약: 여기서는 pushSnapshot 없이 DOM/엔진만 동기화한다.
      // 후속 placeGunAfter(success=true)가 단일 스냅샷을 push한다.
      writeDocumentToElement(element, res.doc, { reReadFromElement: true });
      onDirtyChange?.();
      const targetCreatedId = res.originToCreatedIdMap.get(req.targetMasterOriginId) ?? res.createdFrameId;
      return element.querySelector<LayoutFrameElement>(`x-layout-frame[id="${targetCreatedId}"]`);
    });
    manager.addEventListener('masterOverrideRequest', onOverrideReq);
    manager.addEventListener('masterPrimaryActivateRequest', onPrimaryActivateReq);
    manager.addEventListener('placeGunBefore', onPlaceGunBefore);
    manager.addEventListener('placeGunAfter', onPlaceGunAfter);
    return () => {
      manager.setMasterAutoOverrideHandler(null);
      manager.removeEventListener('masterOverrideRequest', onOverrideReq);
      manager.removeEventListener('masterPrimaryActivateRequest', onPrimaryActivateReq);
      manager.removeEventListener('placeGunBefore', onPlaceGunBefore);
      manager.removeEventListener('placeGunAfter', onPlaceGunAfter);
    };
  }, [resourcesReady, readElementDataSafe, commitDocument, writeDocumentToElement, projectDocumentForElement, readMergedDocumentData, syncPageDataFromElement, pushSnapshot, onDirtyChange, setToolbarMode]);

  /** 페이지 추가 다이얼로그의 항상-마운트 기본값 (닫힘 상태 폴백). */
  const fallbackAddDefaults = React.useMemo<PageAddDefaults>(
    (): PageAddDefaults => buildPageAddDefaults(pageData),
    [pageData],
  );

  /**
   * 페이지 추가 사양 다이얼로그를 연다 — flush한 문서에서 기본값을 채운다.
   *
   * @returns 없음
   * @throws 없음
   */
  const handleAddPageOpen = React.useCallback((): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    setPageAddDefaults(buildPageAddDefaults(current));
    setPageAddOpen(true);
  }, [readElementDataSafe]);

  /**
   * 사양 다이얼로그 확인 — 1..N면을 발급·삽입하고 마지막 면에 포커스를 예약한다.
   *
   * `id`는 `genUUID()`로 호스트가 직접 발급한다(면마다 1개). explicit 면번호는
   * 첫 면에만 적용되고(D-06) 나머지 면은 auto다. 삽입 위치는 `request.position`을
   * 따르며, explicit 면번호가 있으면 `insertPages`가 번호 정렬로 삽입한다(D-05).
   *
   * @param request - 면 수·삽입 위치·첫 면 사양
   * @returns 없음
   * @throws 없음
   */
  const handleAddPageRequest = React.useCallback((request: PageAddRequest): void => {
    if (isViewer || editingContextRef.current.kind === 'master') return;
    if (
      !Number.isSafeInteger(request.count) ||
      request.count < 1 ||
      request.count > PAGE_ADD_MAX_COUNT
    ) {
      return;
    }
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const spec = request.page;
    const newIds = Array.from({ length: request.count }, () => genUUID());
    const newPages = newIds.map((id, index) =>
      buildNewPage(spec, {
        id,
        ...(index === 0 && spec.pageNumber !== undefined && { pageNumber: spec.pageNumber }),
        ...(index === 0 && spec.sectionName !== undefined && { sectionName: spec.sectionName }),
      }),
    );
    commitPages(insertPages(current.pages ?? [], newPages, request.position, activePageIdRef.current));
    pendingFocusPageIdRef.current = newIds[newIds.length - 1] ?? null;
  }, [isViewer, readElementDataSafe, commitPages]);

  /**
   * 퀵 추가(Tier 1) — 다이얼로그 없이 활성(또는 지정) 면 뒤에 1면을 즉시 추가한다.
   *
   * 상속 규칙: 마스터 = 문맥 상속 체인(D-07), 기하 = 마스터 슬롯 또는 문서 기본값+facing
   * 여백, 면번호 = auto, 섹션 = 미지정(엔진 전방 상속). 마스터 상속은
   * `features.masterPages` 게이트를 따른다(D-15).
   *
   * @param afterPageId - 삽입 기준 면 id(null이면 활성 면 뒤 — D-02)
   * @returns 없음
   * @throws 없음
   */
  const handleQuickAddPage = React.useCallback((afterPageId: string | null): void => {
    if (isViewer || editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const anchorId = afterPageId ?? activePageIdRef.current;
    const { masterId, spec } = resolveNewPageContext(current, {
      anchorPageId: anchorId,
      masterPagesEnabled: resolvedFeatures.masterPages === true,
    });
    const id = genUUID();
    const newPage = buildNewPage(spec, {
      id,
      ...(masterId !== null && { masterId }),
    });
    commitPages(insertPages(current.pages ?? [], [newPage], 'after-active', anchorId));
    pendingFocusPageIdRef.current = id;
  }, [isViewer, resolvedFeatures.masterPages, readElementDataSafe, commitPages]);

  /** 단축키(Shift+Ctrl/Cmd+P) 콜백 — 활성 면 뒤 퀵 추가. */
  handleQuickAddPageRef.current = handleQuickAddPage;

  /**
   * 선택 페이지 제거 요청 — 걸침 경고 여부를 계산해 확인 다이얼로그를 연다.
   *
   * @param pageIds - 제거 대상 페이지 id 목록
   * @returns 없음
   * @throws 없음
   */
  const requestRemovePages = React.useCallback((pageIds: string[]): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const pages = current.pages ?? [];
    if (pageIds.length === 0 || pageIds.length >= pages.length) return;
    const idsSet = new Set(pageIds);
    const involved = collectCrossPageInvolvedPageIds(
      pages.map((page) => ({ id: page.id ?? '', ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }), children: page.children })),
      current.spreadPages ?? 1,
    );
    const pageNumbers = toPageListItems(pages)
      .filter((item) => idsSet.has(item.id))
      .map((item) => item.pageNumber);
    setPendingRemove({
      ids: [...pageIds],
      pageNumbers,
      hasCrossPage: pageIds.some((id) => involved.has(id)),
    });
  }, [readElementDataSafe]);

  /**
   * 페이지 제거 확정 — 남은 페이지의 무효 번호를 null 처리해 커밋한다.
   *
   * 커밋 전 스레드 무결성을 검증해, `stories[].textFrameIds`가 제거된
   * 프레임을 잔류 참조하면 경고를 기록한다(자동 수정·스토리 제거는 하지 않는다).
   *
   * @returns 없음
   * @throws 없음
   */
  const handleRemovePagesConfirm = React.useCallback((): void => {
    if (editingContextRef.current.kind === 'master') {
      setPendingRemove(null);
      return;
    }
    if (pendingRemove === null) return;
    const ids = pendingRemove.ids;
    const element = layoutPageRef.current;
    if (!element) {
      setPendingRemove(null);
      return;
    }
    const current = readElementDataSafe(element);
    const pages = current.pages ?? [];
    if (ids.length === 0 || ids.length >= pages.length) {
      setPendingRemove(null);
      return;
    }
    const idsSet = new Set(ids);
    const filtered = pages.filter((page) => !idsSet.has(page.id ?? ''));
    const remaining = collectRemainingFrameIds(filtered);
    const missingStoryIds: string[] = [];
    const missingFrameIds: string[] = [];
    for (const story of current.stories ?? []) {
      let storyMissing = false;
      for (const textFrameId of story.textFrameIds ?? []) {
        if (textFrameId !== undefined && textFrameId !== '' && !remaining.has(textFrameId)) {
          missingFrameIds.push(textFrameId);
          storyMissing = true;
        }
      }
      if (storyMissing && story.id !== undefined) missingStoryIds.push(story.id);
    }
    if (missingFrameIds.length > 0) {
      logger.warn('페이지 제거 후 스레드가 사라진 프레임을 참조합니다', {
        storyIds: missingStoryIds,
        missingFrameIds,
      });
    }
    commitPages(nullInvalidPageNumbers(filtered), { pruneLongDoc: true });
    setPendingRemove(null);
  }, [pendingRemove, readElementDataSafe, commitPages]);

  /**
   * 드래그 드롭 순서 확정 — 단일 이동 검증 후 걸침 경고/적용을 수행한다.
   *
   * 걸침 관여 페이지면 확인 다이얼로그를 띄우고, 아니면 드래그 페이지를 auto로
   * 전환해 재배치한다. 적용 후 드래그 페이지에 포커스·스크롤을 예약한다.
   *
   * @param orderedIds - 드롭 확정된 전체 페이지 id 순서
   * @returns 없음
   * @throws 없음
   */
  const handleReorderPages = React.useCallback((orderedIds: string[], draggedPageId: string): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const pages = current.pages ?? [];
    const currentIds = pages.map((page) => page.id ?? '');
    const orderedSet = new Set(orderedIds);
    const isPermutation = orderedSet.size === currentIds.length
      && currentIds.length === orderedIds.length
      && currentIds.every((id) => orderedSet.has(id));
    if (!isPermutation || !currentIds.includes(draggedPageId)) return;
    const involved = collectCrossPageInvolvedPageIds(
      pages.map((page) => ({ id: page.id ?? '', ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }), children: page.children })),
      current.spreadPages ?? 1,
    );
    if (involved.has(draggedPageId)) {
      setPendingReorder({ orderedIds, draggedPageId });
      return;
    }
    commitPages(reorderPageAsAuto(pages, orderedIds, draggedPageId));
    pendingFocusPageIdRef.current = draggedPageId;
  }, [readElementDataSafe, commitPages]);

  /**
   * 순서변경 걸침 경고 확인 — 드래그 페이지를 auto로 전환해 재배치한다.
   *
   * @returns 없음
   * @throws 없음
   */
  const handleReorderConfirm = React.useCallback((): void => {
    if (editingContextRef.current.kind === 'master') {
      setPendingReorder(null);
      return;
    }
    if (pendingReorder === null) return;
    const { orderedIds, draggedPageId } = pendingReorder;
    const element = layoutPageRef.current;
    setPendingReorder(null);
    if (!element) return;
    const current = readElementDataSafe(element);
    const pages = current.pages ?? [];
    const currentIds = pages.map((page) => page.id ?? '');
    if (!currentIds.includes(draggedPageId) || orderedIds.length !== currentIds.length) return;
    commitPages(reorderPageAsAuto(pages, orderedIds, draggedPageId));
    pendingFocusPageIdRef.current = draggedPageId;
  }, [pendingReorder, readElementDataSafe, commitPages]);

  /**
   * 단일 페이지 번호 수정 다이얼로그 열기 — 대상·현재 번호·최소 허용 번호를 계산한다.
   *
   * @param pageId - 수정할 페이지 id
   * @returns 없음
   * @throws 없음
   */
  const handleEditPageNumber = React.useCallback((pageId: string): void => {
    if (editingContextRef.current.kind === 'master') return;
    const index = focusPages.findIndex((page) => page.id === pageId);
    if (index === -1) return;
    const pageNumber = focusPages[index]?.pageNumber ?? 1;
    const prevEffective = index === 0 ? 0 : (focusPages[index - 1]?.pageNumber ?? 0);
    const sectionName = focusPages[index]?.sectionName;
    setPageNumberTarget({
      id: pageId,
      pageNumber,
      minNumber: prevEffective + 1,
      ...(sectionName !== undefined && { sectionName }),
    });
  }, [focusPages]);

  const handlePageNumberConfirm = React.useCallback((pageId: string, pageNumber: number, sectionName?: string): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    const current = readElementDataSafe(element);
    const result = setPageNumber(current.pages ?? [], pageId, pageNumber);
    if (!result.ok) return;
    const withSection = setPageSectionName(result.pages, pageId, sectionName);
    commitPages(withSection);
  }, [readElementDataSafe, commitPages]);

  const handleEditPageSpec = React.useCallback((pageIds: string[]): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element || pageIds.length === 0) return;
    const current = readElementDataSafe(element);
    const ctx = resolvePageSpecTargetContext(current, pageIds);
    if (!ctx) return;
    const first = ctx.targetPage;
    const targetSet = new Set(pageIds);
    const label = toPageListItems(current.pages ?? [])
      .filter((item) => targetSet.has(item.id))
      .map((item) => `${item.pageNumber}면`)
      .join(', ');
    const cols = Array.isArray(first.columns)
      ? first.columns
      : computeEqualColumnWidths(
          Math.max(0, first.width - (first.paddingLeft ?? 0) - (first.paddingRight ?? 0)),
          Math.max(1, first.columns),
          Array.isArray(first.gap) ? (first.gap[0] ?? 0) : first.gap,
        );
    setPageSpecTarget({
      kind: 'pages',
      pageIds: [...pageIds],
      edgeMode: ctx.edgeMode,
      previewFacingSide: ctx.previewFacingSide,
      initialGeometry: ctx.initialGeometry,
      previewColumns: cols,
      previewGap: Array.isArray(first.gap) ? (first.gap[0] ?? 0) : first.gap,
      previewTextStyle: first.textStyle ?? current.textStyle ?? {},
      previewParagraphStyle: first.paragraphStyle ?? current.paragraphStyle ?? {},
      targetLabel: label,
    });
  }, [readElementDataSafe]);

  const handleEditMasterSpec = React.useCallback((masterId: string, slotIndex?: number): void => {
    const current = layoutPageRef.current ? readMergedDocumentData(layoutPageRef.current) : pageData;
    const ctx = resolveMasterSpecTargetContext(current, masterId, slotIndex);
    if (!ctx) return;
    const { master, resolvedSlotIndex, targetPage: slot } = ctx;
    const cols = Array.isArray(slot.columns)
      ? slot.columns
      : computeEqualColumnWidths(
          Math.max(0, slot.width - (slot.paddingLeft ?? 0) - (slot.paddingRight ?? 0)),
          Math.max(1, slot.columns),
          Array.isArray(slot.gap) ? (slot.gap[0] ?? 0) : slot.gap,
        );
    const isMultiSlot = master.pages.length > 1;
    const slotSideLabel = slotIndex !== undefined ? formatMasterSlotSuffix(master.pages.length, resolvedSlotIndex) : '';
    setPageSpecTarget({
      kind: 'master',
      masterId,
      ...(slotIndex !== undefined && { slotIndex: resolvedSlotIndex }),
      ...(isMultiSlot && {
        applyToAllLabel: '마스터의 모든 면에 동일 적용',
        defaultApplyToAll: slotIndex === undefined,
      }),
      edgeMode: ctx.edgeMode,
      previewFacingSide: ctx.previewFacingSide,
      initialGeometry: ctx.initialGeometry,
      previewColumns: cols,
      previewGap: Array.isArray(slot.gap) ? (slot.gap[0] ?? 0) : slot.gap,
      previewTextStyle: slot.textStyle ?? current.textStyle ?? {},
      previewParagraphStyle: slot.paragraphStyle ?? current.paragraphStyle ?? {},
      targetLabel: `마스터 ${master.prefix}-${master.name}${slotSideLabel}`,
    });
  }, [readMergedDocumentData, pageData]);

  /** 정보 패널의 면 설정 — 표시 중인 면 또는 편집 중인 마스터 슬롯을 연다. */
  const handleEditInfoSpec = React.useCallback((pageId: string): void => {
    const context = editingContextRef.current;
    if (context.kind !== 'master') {
      handleEditPageSpec([pageId]);
      return;
    }
    const slotIndex = activeMasterSlots.findIndex((slot) => slot.id === pageId);
    if (slotIndex < 0) return;
    handleEditMasterSpec(context.masterId, slotIndex);
  }, [activeMasterSlots, handleEditPageSpec, handleEditMasterSpec]);

  const handlePageSpecConfirm = React.useCallback((spec: PageGeometrySpec, applyToAll?: boolean): void => {
    if (!pageSpecTarget) return;
    if (pageSpecTarget.kind === 'pages') {
      const element = layoutPageRef.current;
      if (!element) return;
      const current = readElementDataSafe(element);
      const nextPages = applyPageSpecToPages(current, pageSpecTarget.pageIds, spec, pageSpecTarget.edgeMode);
      commitPages(nextPages);
    } else {
      const current = layoutPageRef.current ? readMergedDocumentData(layoutPageRef.current) : pageData;
      const nextDoc = applyPageSpecToMaster(current, {
        masterId: pageSpecTarget.masterId,
        ...(pageSpecTarget.slotIndex !== undefined && { slotIndex: pageSpecTarget.slotIndex }),
        ...(applyToAll !== undefined && { applyToAll }),
        spec,
        edgeMode: pageSpecTarget.edgeMode,
      });
      commitDocument(nextDoc);
    }
  }, [pageSpecTarget, readElementDataSafe, readMergedDocumentData, pageData, commitPages, commitDocument]);

  const handleOpenDocumentSpec = React.useCallback((): void => {
    const element = layoutPageRef.current;
    const current = element ? readMergedDocumentData(element) : pageData;
    setDocumentSpecDefaults(buildPageAddDefaults(current));
    setDocumentSpecSpreadPages(current.spreadPages ?? 1);
    setDocumentSpecOutputMode(current.outputMode ?? 'pages');
    setDocumentSpecOpen(true);
  }, [readMergedDocumentData, pageData]);

  const handleDocumentSpecConfirm = React.useCallback((spec: DocumentSpec): void => {
    const element = layoutPageRef.current;
    const current = element ? readMergedDocumentData(element) : pageData;
    const { bleedTop: _bt, bleedRight: _br, bleedBottom: _bb, bleedLeft: _bl, styleName: _sn, ...rest } = current;
    const nextDoc: DocumentData = {
      ...rest,
      width: spec.width,
      height: spec.height,
      paddingTop: spec.paddingTop,
      paddingRight: spec.paddingRight,
      paddingBottom: spec.paddingBottom,
      paddingLeft: spec.paddingLeft,
      ...(spec.bleedTop > 0 && { bleedTop: spec.bleedTop }),
      ...(spec.bleedRight > 0 && { bleedRight: spec.bleedRight }),
      ...(spec.bleedBottom > 0 && { bleedBottom: spec.bleedBottom }),
      ...(spec.bleedLeft > 0 && { bleedLeft: spec.bleedLeft }),
      columns: spec.columns,
      gap: spec.gap,
      spreadPages: spec.spreadPages,
      outputMode: spec.outputMode,
      ...(spec.styleName !== undefined && { styleName: spec.styleName }),
      paragraphStyle: spec.paragraphStyle,
      textStyle: spec.textStyle,
    };
    const synced = syncDocumentSpreadMargins(current, nextDoc, { syncDocumentToggleToPages: true });
    commitDocument(synced);
  }, [readMergedDocumentData, pageData, commitDocument]);

  // 페이지 추가·이동 후 focusPages에 반영되면 포커스·스크롤을 1회 수행한다.
  React.useEffect(() => {
    const pendingId = pendingFocusPageIdRef.current;
    if (pendingId === null) return;
    const exists = focusPages.some((page) => page.id === pendingId);
    if (!exists) return;
    ensureSpreadMounted(pendingId);
    focusPage(pendingId);
    revealPage(pendingId);
    pendingFocusPageIdRef.current = null;
  }, [focusPages, ensureSpreadMounted, focusPage, revealPage]);

  const handleFlipLayoutClick = React.useCallback((): void => {
    const current = selectedLayoutsRef.current;
    flipTargetIdRef.current = current.length === 1 ? (current[0]?.id || undefined) : undefined;
    setFlipLayoutConfirmOpen(true);
  }, []);

  const handleFlipLayoutConfirm = React.useCallback((): void => {
    const page = getActivePageElement();
    if (!page) {
      setFlipLayoutConfirmOpen(false);
      return;
    }
    const targetId = flipTargetIdRef.current;
    page.flipLayout({ axis: 'horizontal', ...(targetId !== undefined && { targetId }) });
    flipTargetIdRef.current = undefined;
    setFlipLayoutConfirmOpen(false);
    syncPageDataFromElement();
    pushSnapshot();
  }, [getActivePageElement, syncPageDataFromElement, pushSnapshot]);

  const tableContextActive = React.useMemo((): boolean => {
    if (selectedLayouts.length === 0) return false;
    return selectedLayouts.some(
      (el) =>
        el.closest('x-layout-table') !== null ||
        (el.localName === 'x-layout-frame' && el.querySelector(':scope > x-layout-table') !== null),
    );
  }, [selectedLayouts]);

  /**
   * LayoutDocumentElement ref callback.
   *
   * 안정적인 `useCallback`으로 고정하여 React가 매 렌더마다 ref를 재호출하지
   * 않도록 한다. 과거에는 인라인 arrow function을 사용하여 매 렌더마다
   * ref identity가 변경 → React가 ref를 `null` → element로 재호출 →
   * `setEditManagerForProvider` 실행 → `EditManagerProvider` value 변경 →
   * 모든 consumer 리렌더 루프가 발생했다.
   *
   * `setEditManagerForProvider`는 이전 ref의 editManager와 동일하면
   * setState를 건너뛰어 불필요한 리렌더를 방지한다.
   */
  const lastEditManagerRef = React.useRef<EditManager | null>(null);
  const handleLayoutDocumentRef = React.useCallback((el: LayoutDocumentElement | null): void => {
    layoutPageRef.current = el;
    // 출시 배선: 걸침 프레임 피처를 피처 구성에 따라 활성화한다.
    // 플래그 OFF면 다중 면 걸침 렌더·편집·속성 UI가 전부 비활성화된다.
    if (el) {
      el.crossPageSpan = resolvedFeatures.crossPageSpan === true;
      el.bleedGuideVisible = showPlaceholderBorders;
    }
    const manager = el?.editManager ?? null;
    if (manager) {
      manager.smartGuidesEnabled = resolvedFeatures.rulersAndGuides === true;
    }
    editManagerRef.current = manager;
    if (lastEditManagerRef.current !== manager) {
      lastEditManagerRef.current = manager;
      setEditManagerForProvider(manager);
    }
  }, [resolvedFeatures.crossPageSpan, resolvedFeatures.rulersAndGuides, showPlaceholderBorders]);
  const handlePositionChange = React.useCallback(
    (position: FramePosition): void => {
      handlePopoverFrameStyleChange({ position });
    },
    [handlePopoverFrameStyleChange],
  );
  const handleDeleteClick = React.useCallback((): void => {
    setDeleteConfirmOpen(true);
  }, []);
  const handlePageSettingOpen = React.useCallback((pageId: string): void => {
    if (editingContextRef.current.kind === 'master') return;
    const element = layoutPageRef.current;
    if (!element) return;
    ensureSpreadMounted(pageId);
    const page = element.items.find((item) => item.id === pageId);
    if (!page) return;
    // engine dirty 시 extractData가 throw하므로(DirtyPendingError 계약) 먼저 커밋한다.
    page.engine?.ensureCommitted();
    const pageDoc = page.data;
    const docLike: DocumentData = {
      paragraphStyle: pageDoc.paragraphStyle,
      textStyle: pageDoc.textStyle,
      width: pageDoc.width,
      height: pageDoc.height,
      paddingTop: pageDoc.paddingTop ?? 0,
      paddingRight: pageDoc.paddingRight ?? 0,
      paddingBottom: pageDoc.paddingBottom ?? 0,
      paddingLeft: pageDoc.paddingLeft ?? 0,
      columns: pageDoc.columns,
      gap: pageDoc.gap,
    };
    setPageSettingTargetIds([pageId]);
    setColumnSetting(extractColumnSetting(docLike));
    setTextStyle(extractTextStyleSetting(docLike));
    setParagraphStyle(extractParagraphStyleSetting(docLike));
    setPageSettingTarget({
      pageNumber: focusPages.find((p) => p.id === pageId)?.pageNumber ?? null,
      width: pageDoc.width,
      height: pageDoc.height,
      paddingTop: pageDoc.paddingTop ?? 0,
      paddingRight: pageDoc.paddingRight ?? 0,
      paddingBottom: pageDoc.paddingBottom ?? 0,
      paddingLeft: pageDoc.paddingLeft ?? 0,
      bleedTop: pageDoc.bleedTop ?? 0,
      bleedRight: pageDoc.bleedRight ?? 0,
      bleedBottom: pageDoc.bleedBottom ?? 0,
      bleedLeft: pageDoc.bleedLeft ?? 0,
      ...(pageDoc.styleName !== undefined && { styleName: pageDoc.styleName }),
    });
    setPageSettingOpen(true);
  }, [ensureSpreadMounted, focusPages]);
  const textFrameFrameCount = React.useMemo(
    (): number => selectedLayouts.filter((l) => l.contentType === 'text-frame').length,
    [selectedLayouts],
  );
  const imageFrameCount = React.useMemo(
    (): number => selectedLayouts.filter((l) => l.contentType === 'image').length,
    [selectedLayouts],
  );
  const selectionKey = React.useMemo(
    (): string => buildSelectionKey(selectedLayouts),
    [selectedLayouts],
  );

  const threadActionState = React.useMemo(() => {
    const manager = editManagerRef.current;
    const layout = selectedLayouts[0];
    const para = layout && layout.localName === 'x-layout-frame'
      ? layout.querySelector('x-layout-text-frame')
      : null;
    const frameId = para?.id || null;
    const state = manager && frameId ? manager.getThreadState(frameId) : null;
    return {
      canUnlink: state !== null && state.totalFrames > 1,
      canSplit: state !== null && state.index < state.totalFrames - 1,
      canLinkSelected: selectedLayouts.filter((l) => l.localName === 'x-layout-frame').length >= 2,
    };
  }, [selectionKey, selectedLayouts, threadRevision]);

  const [bookRevision, setBookRevision] = React.useState(0);
  const [numberingRevision, setNumberingRevision] = React.useState(0);
  const bookListSeedsCacheRef = React.useRef<Map<string, ReadonlyMap<string, ListCounterState>>>(new Map());
  const bookNoteSeedsCacheRef = React.useRef<Map<string, BookNoteSeedSession>>(new Map());
  const effectiveBookAdapter = resolvedFeatures.book ? bookAdapter : undefined;
  const activeBookDocumentId = effectiveBookAdapter?.activeDocumentId ?? null;
  const bookAutoUpdateNumbers =
    effectiveBookAdapter?.book?.numberingOptions?.autoUpdatePageAndSectionNumbers !== false;
  const bookDocumentCounts = useBookDocumentPageCounts(
    effectiveBookAdapter?.book ?? null,
    effectiveBookAdapter?.loadDocument,
    {
      activeDocumentId: activeBookDocumentId,
      activePageData: pageData,
      useLiveActive: bookAutoUpdateNumbers,
      revision: bookAutoUpdateNumbers ? bookRevision : numberingRevision,
    },
  );
  React.useEffect(() => {
    if (activeBookDocumentId === null) return;
    const engine = layoutPageRef.current?.engine;
    if (!engine) return;
    if (engine.bookContext?.documentId !== activeBookDocumentId) return;
    const states = engine.getFinalNamedListStates();
    if (states.size > 0) {
      bookListSeedsCacheRef.current.set(activeBookDocumentId, states);
    } else {
      bookListSeedsCacheRef.current.delete(activeBookDocumentId);
    }
    const adapter = effectiveBookAdapter;
    const book = adapter?.book ?? null;
    if (adapter === undefined || book === null) return;
    const incomingNoteSeeds = resolveInitialNoteSeeds(
      book,
      activeBookDocumentId,
      bookNoteSeedsCacheRef.current,
    );
    const activeEntry = book.documents.find((entry) => entry.id === activeBookDocumentId);
    const hasNoteActivity = hasDocumentNoteActivity(
      pageData,
      incomingNoteSeeds ?? engine.bookContext?.initialNoteSeeds,
      activeEntry?.cachedNoteSeeds,
    );
    const noteSeeds = hasNoteActivity ? engine.getFinalNoteSeeds() : undefined;
    if (noteSeeds !== undefined) {
      bookNoteSeedsCacheRef.current.set(activeBookDocumentId, noteSeeds);
    } else {
      bookNoteSeedsCacheRef.current.delete(activeBookDocumentId);
    }
    let synced: BookData | null = withActiveDocumentListSeeds(
      book,
      activeBookDocumentId,
      states,
    );
    const noteSynced = withActiveDocumentNoteSeeds(
      synced ?? book,
      activeBookDocumentId,
      noteSeeds,
    );
    if (noteSynced !== null) synced = noteSynced;
    if (synced === null) return;
    let cancelled = false;
    void adapter
      .saveBook(synced)
      .then(() => {
        if (!cancelled) setBookRevision((r) => r + 1);
      })
      .catch((error: unknown) => {
        logger.warn('Failed to persist book list/note seeds', {
          bookId: book.id,
          documentId: activeBookDocumentId,
          error,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activeBookDocumentId, pageData, effectiveBookAdapter]);
  const bookInitialListSeeds = React.useMemo(
    (): ReadonlyMap<string, ListCounterState> | undefined =>
      resolveInitialNamedListSeeds(
        effectiveBookAdapter?.book ?? null,
        activeBookDocumentId,
        bookListSeedsCacheRef.current,
      ),
    [effectiveBookAdapter?.book, activeBookDocumentId, bookRevision],
  );
  const bookInitialNoteSeeds = React.useMemo(
    (): BookNoteSeedSession | undefined =>
      resolveInitialNoteSeeds(
        effectiveBookAdapter?.book ?? null,
        activeBookDocumentId,
        bookNoteSeedsCacheRef.current,
      ),
    [effectiveBookAdapter?.book, activeBookDocumentId, bookRevision],
  );
  const handleBookChange = React.useCallback((): void => {
    setBookRevision((r) => r + 1);
  }, []);
  const handleNumberingChange = React.useCallback((): void => {
    setNumberingRevision((r) => r + 1);
  }, []);
  const getActiveBookDocumentData = React.useCallback(
    (): DocumentData | undefined => documentDataRef.current,
    [],
  );
  const getActiveBookNamedListStates = React.useCallback(
    (): ReadonlyMap<string, ListCounterState> | undefined => {
      const engine = layoutPageRef.current?.engine;
      return engine === undefined || engine === null ? undefined : engine.getFinalNamedListStates();
    },
    [],
  );
  const getActiveBookNoteSeeds = React.useCallback(
    (): Readonly<{ footnote?: number; endnote?: number }> | undefined => {
      const engine = layoutPageRef.current?.engine;
      return engine === undefined || engine === null ? undefined : engine.getFinalNoteSeeds();
    },
    [],
  );
  const bookRuntimeContext = React.useMemo(
    () =>
      computeBookRuntimeContext(
        effectiveBookAdapter?.book ?? null,
        activeBookDocumentId,
        pageData,
        {
          pageCounts: bookDocumentCounts.pageCounts,
          ...(bookInitialListSeeds !== undefined && { initialNamedListSeeds: bookInitialListSeeds }),
          ...(bookInitialNoteSeeds !== undefined && { initialNoteSeeds: bookInitialNoteSeeds }),
        },
      ),
    [
      effectiveBookAdapter?.book,
      activeBookDocumentId,
      pageData,
      bookDocumentCounts.pageCounts,
      bookInitialListSeeds,
      bookInitialNoteSeeds,
    ],
  );

  bookBridgeRef.current =
    effectiveBookAdapter === undefined
      ? null
      : {
          getBook: () => effectiveBookAdapter.book,
          getBookVersion: () => effectiveBookAdapter.getBookVersion?.() ?? 1,
          saveBook: async (next) => {
            await effectiveBookAdapter.saveBook(next);
            setBookRevision((r) => r + 1);
            setNumberingRevision((r) => r + 1);
          },
          loadDocsMap: async () => {
            const currentBook = effectiveBookAdapter.book;
            if (currentBook === null) return { docsById: new Map(), missingIds: [] };
            return loadBookDocsMap(currentBook, {
              adapter: effectiveBookAdapter,
              activeDocumentId: effectiveBookAdapter.activeDocumentId,
              getActiveDocumentData: () => documentDataRef.current,
            });
          },
          saveBookChangedDocs: async (changedIds, docsById) =>
            saveBookChangedDocs(
              changedIds,
              docsById,
              {
                adapter: effectiveBookAdapter,
                activeDocumentId: effectiveBookAdapter.activeDocumentId,
                applyActiveDocument: replaceDocument,
              },
              { persistActiveDocument: true },
            ),
          notifyChanged: handleBookChange,
          notifyNumberingChanged: handleNumberingChange,
        };

  return (
    <DensityProvider density="compact">
    <FeaturesProvider features={resolvedFeatures}>
      <BookProvider
        adapter={effectiveBookAdapter}
        onBookChange={handleBookChange}
        onNumberingChange={handleNumberingChange}
        pageCounts={bookDocumentCounts.pageCounts}
        missingDocumentIds={bookDocumentCounts.missingDocumentIds}
        getActiveDocumentData={getActiveBookDocumentData}
        getActiveNamedListStates={getActiveBookNamedListStates}
        getActiveNoteSeeds={getActiveBookNoteSeeds}
        applyActiveDocument={replaceDocument}
      >
      <DocumentResourcesProvider value={documentResourcesValue}>
        <PanelsStateProvider panelStates={panelStates} onPanelStateChange={handlePanelStateChange}>
        <EditManagerProvider editManager={editManagerForProvider}>
          <DataMergeProvider>
          <div
            ref={rootRef}
            data-layout-editor-root
            data-density="compact"
            data-role={role}
            data-toolbar-mode={toolbarMode}
            className={cn('w-full h-full flex flex-col overflow-hidden border', className)}
          >
            {!resourcesReady && (
              <div className="absolute inset-0 z-100001 flex items-center justify-center bg-background">
                <Loader2 className="size-8 animate-spin text-muted-foreground" />
              </div>
            )}
            {!isViewer && (
              <EditorRibbon
                ref={toolbarRef}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canCopy={toolbarMode === 'text-edit' || selectedLayouts.some((layout) => layout instanceof LayoutFrameElement)}
                onCopy={handleCopy}
                onPaste={handlePaste}
                onOpenFindReplace={findReplaceEnabled ? findReplace.openFindReplace : undefined}
                positionValue={selectionFrameStyle?.position ?? null}
                onPositionChange={handlePositionChange}
                selectedLayoutCount={selectedLayouts.length}
                onDeleteClick={handleDeleteClick}
                onZIndexOrderChange={handleZIndexOrderChange}
                lockupSelected={lockupActions.lockup !== null}
                lockupMemberSelected={lockupActions.hasLockupMember}
                canCreateLockup={lockupActions.canCreate}
                onCreateLockup={lockupActions.create}
                onDisbandLockup={lockupActions.disband}
                frameStyle={
                  dragPreview && selectedLayouts.length === 1 && selectedLayouts[0] === dragPreview.target && selectionFrameStyle
                    ? { ...selectionFrameStyle, rotation: dragPreview.rotation ?? 0 }
                    : selectionFrameStyle
                }
                onFrameStyleChange={handlePopoverFrameStyleChange}
                onIndentList={(delta) => editManagerRef.current?.indentList(delta) ?? false}
                textStyle={selectionTextStyle}
                onTextStyleChange={handleToolbarTextStyleChange}
                paragraphStyle={selectionParagraphStyle}
                onParagraphStyleChange={handlePopoverParagraphStyleChange}
                noteFocused={noteFocused}
                textFrameFrameCount={textFrameFrameCount}
                styleName={selectionStyleName}
                styleNameMixed={selectionStyleNameMixed}
                styleNameOverride={selectionStyleNameOverride}
                onStyleNameChange={handleStyleNameChange}
                styleOptions={styleOptions}
                characterStyleName={selectionCharacterStyleName}
                characterStyleNameMixed={selectionCharacterStyleNameMixed}
                characterStyleNameOverride={selectionCharacterStyleNameOverride}
                characterStyleDisabled={!hasTextSelection}
                onCharacterStyleNameChange={handleCharacterStyleNameChange}
                characterStyleOptions={characterStyleOptions}
                onClearParagraphOverrides={handleClearParagraphOverrides}
                onRedefineParagraphStyle={handleRedefineParagraphStyle}
                onApplyStyleThenNext={handleApplyStyleThenNext}
                onClearCharacterOverrides={handleClearCharacterOverrides}
                onRedefineCharacterStyle={handleRedefineCharacterStyle}
                resourcesVersion={resourcesVersion}
                showThreadConnectors={showThreadConnectors}
                onToggleThreadConnectors={handleToggleThreadConnectors}
                threadCanUnlink={threadActionState.canUnlink}
                threadCanSplit={threadActionState.canSplit}
                threadCanLinkSelected={threadActionState.canLinkSelected}
                onThreadUnlink={handleThreadUnlink}
                onThreadSplit={handleThreadSplit}
                onThreadLinkSelected={handleThreadLinkSelected}
                imageStyle={selectionImageStyle}
                onImageStyleChange={handlePopoverImageStyleChange}
                onInsertTextVariable={(kind) => { editManagerRef.current?.insertTextVariable(kind); }}
                isTextEditing={toolbarMode === 'text-edit'}
                onOpenTocDialog={() => setTocDialogOpen(true)}
                onOpenTocStyles={() => setTocStylesDialogOpen(true)}
                onSelectDataSource={onSelectDataSource}
                onOpenPlacementOptions={() => setPlacementDialogOpen(true)}
                onUpdateToc={() => {
                  const manager = editManagerRef.current;
                  if (!manager) return;
                  const styleId = findTocInstanceForFrame(pageData, manager.focusedTextFrame?.id)?.tocStyleId;
                  manager.updateToc(styleId);
                }}
                onInsertFootnote={() => {
                  const target = getFootnoteInsertTarget();
                  if (target === null) return;
                  const manager = editManagerRef.current;
                  if (manager === null) return;
                  const inserted = manager.insertFootnote('', target);
                  if (inserted) manager.focusNoteInArea(inserted.id, 0);
                }}
                onInsertEndnote={() => {
                  const target = getFootnoteInsertTarget();
                  if (target === null) return;
                  const manager = editManagerRef.current;
                  if (manager === null) return;
                  const inserted = manager.insertEndnote('', target);
                  if (inserted) manager.focusNoteReferenceInBody(inserted.id);
                }}
                onOpenFootnoteOptions={() => setFootnoteOptionsDialogOpen(true)}
                onOpenEndnoteOptions={() => setEndnoteOptionsDialogOpen(true)}
                onConvertFootnotesToEndnotes={() => { editManagerRef.current?.convertFootnotesToEndnotes(); }}
                onConvertEndnotesToFootnotes={() => { editManagerRef.current?.convertEndnotesToFootnotes(); }}
                onOpenCrossRefInsert={() => setCrossRefInsertDialogOpen(true)}
                onUpdateAllCrossRefs={() => { editManagerRef.current?.updateCrossReferences(); }}
                onInsertTextAnchor={() => {
                  const count = (pageData.textAnchors?.length ?? 0) + 1;
                  editManagerRef.current?.insertTextAnchor(`앵커 ${count}`);
                }}
                onOpenIndexReference={() => setIndexRefDialogOpen(true)}
                onOpenIndexGenerate={() => setIndexGenDialogOpen(true)}
                imageFrameCount={imageFrameCount}
                selectedFrameContentType={selectedLayouts.length === 1 ? (selectedLayouts[0]?.contentType ?? null) : null}
                tdStyle={selectionTdStyle}
                onTdStyleChange={handlePopoverTdStyleChange}
                selectionKey={selectionKey}
                cellBlockActive={cellBlockActive}
                tableContextActive={tableContextActive}
                onInsertRowAbove={insertRowAbove}
                onInsertRowBelow={insertRowBelow}
                onInsertColLeft={insertColLeft}
                onInsertColRight={insertColRight}
                onDeleteRow={deleteTableRow}
                onDeleteCol={deleteTableCol}
                canMerge={canMerge}
                canUnmerge={canUnmerge}
                onMerge={mergeCells}
                onUnmerge={unmergeCell}
                canEqualize={canEqualize}
                onEqualizeColWidth={equalizeColWidth}
                onEqualizeRowHeight={equalizeRowHeight}
                rowAutoGrow={rowAutoGrow}
                onToggleRowAutoGrow={toggleRowAutoGrow}
                headerRowCount={headerRowCount}
                onHeaderRowCountChange={setHeaderRowCount}
                rowHeightMm={rowHeightMm}
                onRowHeightChange={setRowHeightMm}
                rowMaxHeightMm={rowMaxHeightMm}
                onRowMaxHeightChange={setRowMaxHeightMm}
                footerRowCount={footerRowCount}
                onFooterRowCountChange={setFooterRowCount}
                rowKeepWithNext={rowKeepWithNext}
                onToggleRowKeepWithNext={toggleRowKeepWithNext}
                rowBreakBefore={rowBreakBefore}
                onToggleRowBreakBefore={toggleRowBreakBefore}
                onSplitTableToNextFrame={splitTableToNextFrame}
                onFlipLayoutClick={handleFlipLayoutClick}
                selectedCellCount={selectedCellCount}
                onApplyTableBorder={handleApplyTableBorder}
                onApplyTableDiagonal={handleApplyTableDiagonal}
                onSelectClose={handleSelectCloseRestoreFocus}
                frameDimensions={(() => {
                  const baseDims = computeFrameDimensions(selectedLayouts);
                  if (dragPreview && selectedLayouts.length === 1 && selectedLayouts[0] === dragPreview.target && baseDims && !baseDims.mixedPosition) {
                    return {
                      ...baseDims,
                      position: dragPreview.position,
                      x: dragPreview.left,
                      y: dragPreview.top,
                      w: dragPreview.width,
                      h: dragPreview.height,
                    };
                  }
                  return baseDims;
                })()}
                onFrameDimensionChange={handleFrameDimensionChange}
                onPaddingChange={handlePaddingChange}
                isMasterEditing={editingContext.kind === 'master'}
                onEditMasterOptions={() => {
                  if (editingContext.kind === 'master') {
                    setMasterDialogState({ mode: 'edit', masterId: editingContext.masterId });
                  }
                }}
                onEditMasterSpec={() => {
                  if (editingContext.kind !== 'master') return;
                  const slotIdx = activeMasterSlots.findIndex((slot) => slot.id === masterActivePageId);
                  handleEditMasterSpec(editingContext.masterId, slotIdx >= 0 ? slotIdx : 0);
                }}
                onCreateMaster={() => setMasterDialogState({ mode: 'create' })}
                onDuplicateMaster={() => {
                  if (editingContext.kind !== 'master') return;
                  const current = layoutPageRef.current ? readMergedDocumentData(layoutPageRef.current) : pageData;
                  const res = duplicateMasterPage(current, editingContext.masterId);
                  if (res) commitDocument(res.doc);
                }}
                onExitMasterEdit={handleExitMasterEdit}
                alignActions={alignActions}
              />
            )}

            {!isViewer && editingContext.kind === 'master' && (() => {
              const activeMaster = (pageData.masters ?? []).find((m) => m.id === editingContext.masterId);
              if (!activeMaster) return null;
              const slotIdx = activeMaster.pages.findIndex((slot) => slot.id === masterActivePageId);
              const slotSideLabel = formatMasterSlotSuffix(activeMaster.pages.length, slotIdx);
              return (
                <div
                  data-testid="master-edit-banner"
                  className="flex items-center justify-between border-b bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary"
                >
                  <span>마스터 페이지 편집 중: {activeMaster.prefix}-{activeMaster.name}{slotSideLabel}</span>
                  <Button type="button" size="sm" variant="outline" className="h-6 text-xs" onClick={handleExitMasterEdit}>
                    마스터 편집 종료
                  </Button>
                </div>
              );
            })()}
            <div className="flex-1 flex min-h-0">
              {!isViewer && (
                <EditorModeToolbar
                  mode={toolbarMode}
                  onModeChange={handleToolbarModeChange}
                  absoluteInsertDefault={absoluteInsertDefault}
                  onAbsoluteInsertDefaultChange={setAbsoluteInsertDefault}
                  snapEnabled={snapEnabled}
                  onSnapEnabledChange={setSnapEnabled}
                  persistentDrawMode={persistentDrawMode}
                  onPersistentDrawModeChange={setPersistentDrawMode}
                  showPlaceholderBorders={showPlaceholderBorders}
                  onShowPlaceholderBordersChange={handleShowPlaceholderBordersChange}
                  showRulers={showRulers}
                  onShowRulersChange={handleShowRulersChange}
                  isPreviewMode={isPreviewMode}
                  onTogglePreviewMode={handleTogglePreviewMode}
                />
              )}
              <div
                ref={previewRef}
                className="relative flex-1 min-w-0 min-h-0 bg-muted/90"
                style={
                  rulersActive
                    ? {
                        display: 'grid',
                        gridTemplateColumns: `${RULER_THICKNESS_PX}px 1fr`,
                        gridTemplateRows: `${RULER_THICKNESS_PX}px 1fr`,
                      }
                    : undefined
                }
              >
                {rulersActive && (
                  <>
                    <div
                      className="border-r border-b border-border bg-muted"
                      style={{ width: RULER_THICKNESS_PX, height: RULER_THICKNESS_PX }}
                    />
                    <div ref={topRulerRef} className="min-w-0 overflow-hidden">
                      <CanvasRuler
                        axis="x"
                        segments={rulerSegments.x}
                        frameExtents={rulerFrameExtents.x}
                        showGuides={showPlaceholderBorders}
                        pointerTrackRef={previewRef}
                        onPointerDown={handleRulerPointerDown}
                        onContextMenu={handleRulerContextMenu}
                      />
                    </div>
                    <div ref={leftRulerRef} className="min-h-0 overflow-hidden">
                      <CanvasRuler
                        axis="y"
                        segments={rulerSegments.y}
                        frameExtents={rulerFrameExtents.y}
                        showGuides={showPlaceholderBorders}
                        pointerTrackRef={previewRef}
                        onPointerDown={handleRulerPointerDown}
                        onContextMenu={handleRulerContextMenu}
                      />
                    </div>
                  </>
                )}
                <div className={rulersActive ? 'relative min-w-0 min-h-0' : 'contents'}>
                  <div
                    ref={previewScrollRef}
                    className="h-full overflow-auto p-4"
                    style={{
                      cursor: isPanning ? 'grabbing' : (guideCanvasCursor ?? undefined),
                      userSelect: isPanning ? 'none' : undefined,
                    }}
                    onMouseDown={handlePanMouseDown}
                  >
                    {/* 종이 그림자는 문서 요소가 스프레드별 backdrop로 렌더한다 —
                    이 박스는 줌 스케일링 크기 확정만 담당한다. */}
                    <div style={{
                      width: `${contentWidthMm * previewScale}mm`,
                      height: `${contentHeightMm * previewScale}mm`,
                    }}
                    >
                      <div
                        style={{
                          width: `${contentWidthMm}mm`,
                          height: `${contentHeightMm}mm`,
                          transform: `scale(${previewScale})`,
                          transformOrigin: 'top left',
                        }}
                      >
                        <LayoutProvider>
                          <LayoutDocument
                            ref={handleLayoutDocumentRef}
                            {...(bookRuntimeContext !== undefined && { bookContext: bookRuntimeContext })}
                          />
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

                  {!isViewer && (
                    <ThreadStatusChip
                      manager={editManagerForProvider}
                      revision={threadRevision}
                      ensureSpreadMounted={ensureSpreadMounted}
                      resolveThreadPageId={resolveThreadPageId}
                    />
                  )}
                </div>

                {resolvedFeatures.rulersAndGuides && (
                  <>
                    <GuideDragPreviewOverlay
                      preview={guideDragPreview}
                    />
                    <GuideContextMenuPopover
                      state={guideContextMenu}
                      onClose={closeGuideContextMenu}
                      onUpdateOffset={updateGuideOffset}
                      onToggleLock={toggleGuideLock}
                      onDelete={deleteGuide}
                      onClearPage={clearPageGuides}
                    />
                  </>
                )}

                {!isViewer && (
                  <AgentApprovalDialogs
                    attachRequest={layoutSessionAttachRequest}
                    onApproveAttach={handleApproveAttach}
                    onRejectAttach={handleRejectAttach}
                    proposal={layoutSessionProposal}
                    onProposalDecision={handleProposalDecision}
                    pageIds={documentPageIds}
                    frameIds={documentFrameIds}
                  />
                )}

                {!isViewer && <PlaceGunPanel />}

                {!isViewer && resolvedFeatures.dataMerge !== false && (
                  <DataMergePanel
                    isTextEditing={toolbarMode === 'text-edit'}
                    noteFocused={noteFocused}
                    onOpenMergeDialog={() => setMergeDialogOpen(true)}
                    onSelectClose={handleSelectCloseRestoreFocus}
                  />
                )}
              </div>

              {!isViewer && (
                <EditorSidebar
                  ref={sidebarRef}
                  open={sidebarOpen}
                  onOpenChange={setSidebarOpen}
                  panels={panels ?? BUILTIN_PANELS}
                  pageData={pageData}
                  initialActiveTab={initialEditorMetadata?.sidebarTab ?? defaultSidebarTab}
                  infoPane={{
                    activePageId: effectiveActivePageId,
                    editingMasterId: editingContext.kind === 'master' ? editingContext.masterId : null,
                    scrollRef: previewScrollRef,
                    previewScale,
                    guideDrag: guideDragPreview,
                    // 면 규격을 바꿀 수 있는 호스트(페이지 피처)에서만 버튼을 노출한다.
                    ...(resolvedFeatures.pages && { onEditSpec: handleEditInfoSpec }),
                  }}
                  pagePane={{
                    pages: focusPages,
                    spreadPages: pageData.spreadPages ?? 1,
                    ghostAspect: pageData.width > 0 ? pageData.height / pageData.width : 1,
                    activePageId,
                    selectedPageIds,
                    mode: pageFocusMode,
                    onModeChange: setPageFocusMode,
                    onPageClick: handlePageCellClick,
                    onPageDoubleClick: (pageId: string): void => {
                      focusPage(pageId);
                      revealPage(pageId);
                    },
                    onAddPage: handleAddPageOpen,
                    onQuickAddPage: handleQuickAddPage,
                    onRemovePages: requestRemovePages,
                    onReorderPages: handleReorderPages,
                    onEditPageNumber: handleEditPageNumber,
                    onEditPageSetting: handlePageSettingOpen,
                    onEditPageSpec: handleEditPageSpec,
                    onEditDocumentSpec: handleOpenDocumentSpec,
                    masters: pageData.masters ?? [],
                    editingMasterId: editingContext.kind === 'master' ? editingContext.masterId : null,
                    editingMasterActivePageId: editingContext.kind === 'master' ? masterActivePageId : null,
                    onEnterMasterEdit: handleEnterMasterEdit,
                    onCreateMaster: () => setMasterDialogState({ mode: 'create' }),
                    onDuplicateMaster: (masterId) => {
                      const current = layoutPageRef.current ? readMergedDocumentData(layoutPageRef.current) : pageData;
                      const res = duplicateMasterPage(current, masterId);
                      if (res) commitDocument(res.doc);
                    },
                    onDeleteMaster: (masterId) => {
                      const current = layoutPageRef.current ? readMergedDocumentData(layoutPageRef.current) : pageData;
                      if (editingContext.kind === 'master' && editingContext.masterId === masterId) {
                        editingContextRef.current = { kind: 'document' };
                        setEditingContext({ kind: 'document' });
                      }
                      commitDocument(deleteMasterPage(current, masterId));
                    },
                    onApplyMasterToPages: (pageIds, masterId) => {
                      if (editingContext.kind === 'master') return;
                      const current = layoutPageRef.current ? readElementDataSafe(layoutPageRef.current) : pageData;
                      commitDocument(applyMasterToPages(current, pageIds, masterId));
                    },
                    onResetMasterOverrides: (pageIds) => {
                      if (editingContext.kind === 'master') return;
                      const current = layoutPageRef.current ? readElementDataSafe(layoutPageRef.current) : pageData;
                      commitDocument(removeMasterLocalOverrides(current, pageIds));
                    },
                    onOverrideAllMasterFrames: handleOverrideAllMasterFrames,
                    onReapplyMasterLayout: handleReapplyMasterLayout,
                    onDetachAllMasterFrames: handleDetachAllMasterFrames,
                    onConnectPrimaryTextFlow: handleConnectPrimaryTextFlow,
                    pageOverridableMap: masterPageStatusMaps.overridable,
                    pageOverriddenMap: masterPageStatusMaps.overridden,
                  }}
                  frameTreePane={{
                    activePageId: effectiveActivePageId,
                    editorRole: role,
                    isMasterEditing: editingContext.kind === 'master',
                    onOverrideMasterFrame: handleOverrideMasterFrame,
                    onDetachMasterFrame: handleDetachMasterFrame,
                    onDeleteRequest: handleDeleteClick,
                  }}
                  frameInspectorPane={{
                    frameStyle:
                      dragPreview && selectedLayouts.length === 1 && selectedLayouts[0] === dragPreview.target && selectionFrameStyle
                        ? { ...selectionFrameStyle, rotation: dragPreview.rotation ?? 0 }
                        : selectionFrameStyle,
                    onFrameStyleChange: handlePopoverFrameStyleChange,
                    frameDimensions: (() => {
                      const baseDims = computeFrameDimensions(selectedLayouts);
                      if (dragPreview && selectedLayouts.length === 1 && selectedLayouts[0] === dragPreview.target && baseDims && !baseDims.mixedPosition) {
                        return {
                          ...baseDims,
                          position: dragPreview.position,
                          x: dragPreview.left,
                          y: dragPreview.top,
                          w: dragPreview.width,
                          h: dragPreview.height,
                        };
                      }
                      return baseDims;
                    })(),
                    onFrameDimensionChange: handleFrameDimensionChange,
                    contentType: (() => {
                      if (selectedLayouts.length !== 1) return null;
                      const ct = selectedLayouts[0]?.contentType;
                      return ct === 'image' || ct === 'text-frame' || ct === 'table' ? ct : null;
                    })(),
                    editorRole: role,
                    frameCount: selectedLayouts.filter((l) => l instanceof LayoutFrameElement).length,
                    lockupSelected: lockupActions.hasLockupMember,
                    isMasterEditing: editingContext.kind === 'master',
                    resourcesVersion,
                  }}
                  preflightPane={{
                    activePageId: effectiveActivePageId,
                    editorRole: role,
                    onSelectIssue: handlePreflightSelectIssue,
                  } satisfies PreflightHostProps}
                  styleInspectorPane={{
                    textStyle: selectionTextStyle,
                    paragraphStyle: selectionParagraphStyle,
                    onTextStyleChange: handleToolbarTextStyleChange,
                    onParagraphStyleChange: handlePopoverParagraphStyleChange,
                    textFrameFrameCount,
                    styleOptions,
                    styleName: selectionStyleName,
                    styleNameMixed: selectionStyleNameMixed,
                    styleNameOverride: selectionStyleNameOverride,
                    onStyleNameChange: handleStyleNameChange,
                    characterStyleOptions,
                    characterStyleName: selectionCharacterStyleName,
                    characterStyleNameMixed: selectionCharacterStyleNameMixed,
                    characterStyleNameOverride: selectionCharacterStyleNameOverride,
                    characterStyleDisabled: !hasTextSelection,
                    onCharacterStyleNameChange: handleCharacterStyleNameChange,
                    onClearParagraphOverrides: handleClearParagraphOverrides,
                    onRedefineParagraphStyle: handleRedefineParagraphStyle,
                    onApplyStyleThenNext: handleApplyStyleThenNext,
                    onClearCharacterOverrides: handleClearCharacterOverrides,
                    onRedefineCharacterStyle: handleRedefineCharacterStyle,
                    resourcesVersion,
                    noteFocused,
                  }}
                />
              )}
            </div>

            {!isViewer && (
              <PageSettingDialog
                open={pageSettingOpen}
                onOpenChange={setPageSettingOpen}
                columnSetting={columnSetting}
                textStyle={textStyle}
                paragraphStyle={paragraphStyle}
                styleName={pageSettingTarget?.styleName}
                onConfirm={handlePageSettingConfirm}
                targetLabel={(() => {
                  if (editingContext.kind !== 'master') return undefined;
                  const activeMaster = (pageData.masters ?? []).find((m) => m.id === editingContext.masterId);
                  if (!activeMaster) return undefined;
                  const slotIdx = activeMaster.pages.findIndex((slot) => slot.id === masterActivePageId);
                  const side = formatMasterSlotSuffix(activeMaster.pages.length, slotIdx);
                  return `마스터 ${activeMaster.prefix}-${activeMaster.name}${side}`;
                })()}
                targetPageNumbers={(() => {
                  if (editingContext.kind === 'master') return [];
                  if (pageSettingTargetIds.length === 0) {
                    return activePageNumber !== null ? [activePageNumber] : [];
                  }
                  return pageSettingTargetIds
                    .map((id) => focusPages.find((page) => page.id === id)?.pageNumber)
                    .filter((n): n is number => n !== undefined && n !== null);
                })()}
                pageWidth={pageSettingTarget?.width ?? width}
                pageHeight={pageSettingTarget?.height ?? height}
                paddingTop={pageSettingTarget?.paddingTop ?? paddingTop}
                paddingBottom={pageSettingTarget?.paddingBottom ?? paddingBottom}
                paddingLeft={pageSettingTarget?.paddingLeft ?? paddingLeft}
                paddingRight={pageSettingTarget?.paddingRight ?? paddingRight}
              />
            )}

            {!isViewer && (
              <PageAddDialog
                open={pageAddOpen}
                onOpenChange={setPageAddOpen}
                defaults={pageAddDefaults ?? fallbackAddDefaults}
                masters={pageData.masters ?? []}
                {...(pageData.defaultMasterId !== undefined && { defaultMasterId: pageData.defaultMasterId })}
                spreadPages={pageData.spreadPages ?? 1}
                existingPages={pageData.pages ?? []}
                activePageId={activePageId}
                onSubmit={handleAddPageRequest}
              />
            )}

            {!isViewer && (
              <DocumentSpecDialog
                open={documentSpecOpen}
                onOpenChange={setDocumentSpecOpen}
                defaults={documentSpecDefaults ?? fallbackAddDefaults}
                spreadPages={documentSpecSpreadPages}
                outputMode={documentSpecOutputMode}
                onSubmit={handleDocumentSpecConfirm}
              />
            )}

            {!isViewer && pageSpecTarget !== null && (
              <PageSpecDialog
                open={true}
                onOpenChange={(open) => {
                  if (!open) setPageSpecTarget(null);
                }}
                initialGeometry={pageSpecTarget.initialGeometry}
                targetLabel={pageSpecTarget.targetLabel}
                edgeMode={pageSpecTarget.edgeMode}
                previewFacingSide={pageSpecTarget.previewFacingSide}
                {...(pageSpecTarget.kind === 'master' && pageSpecTarget.applyToAllLabel !== undefined && {
                  applyToAllLabel: pageSpecTarget.applyToAllLabel,
                  defaultApplyToAll: pageSpecTarget.defaultApplyToAll,
                })}
                onSubmit={handlePageSpecConfirm}
              />
            )}

            {!isViewer && masterDialogState !== null && (() => {
              const masters = pageData.masters ?? [];
              const editingMaster: MasterPageData | undefined =
                masterDialogState.mode === 'edit'
                  ? masters.find((m) => m.id === masterDialogState.masterId)
                  : undefined;
              const focusedSlot = editingContext.kind === 'master' && editingContext.masterId === editingMaster?.id
                ? (editingMaster?.pages.find((s) => s.id === masterActivePageId) ?? editingMaster?.pages[0])
                : editingMaster?.pages[0];
              return (
                <MasterPageDialog
                  open={true}
                  onOpenChange={(open) => {
                    if (!open) setMasterDialogState(null);
                  }}
                  mode={masterDialogState.mode}
                  masters={masters}
                  initialPrefix={editingMaster?.prefix ?? suggestNextMasterPrefix(masters)}
                  initialName={editingMaster?.name ?? '마스터'}
                  {...(editingMaster?.basedOnMasterId !== undefined && { initialBasedOnMasterId: editingMaster.basedOnMasterId })}
                  initialPageCount={editingMaster ? Math.max(1, editingMaster.pages.length) : Math.max(1, pageData.spreadPages ?? 1)}
                  initialGeometry={{
                    width: focusedSlot?.width ?? pageData.width,
                    height: focusedSlot?.height ?? pageData.height,
                    paddingTop: focusedSlot?.paddingTop ?? pageData.paddingTop ?? 0,
                    paddingRight: focusedSlot?.paddingRight ?? pageData.paddingRight ?? 0,
                    paddingBottom: focusedSlot?.paddingBottom ?? pageData.paddingBottom ?? 0,
                    paddingLeft: focusedSlot?.paddingLeft ?? pageData.paddingLeft ?? 0,
                    bleedTop: focusedSlot?.bleedTop ?? pageData.bleedTop ?? 0,
                    bleedRight: focusedSlot?.bleedRight ?? pageData.bleedRight ?? 0,
                    bleedBottom: focusedSlot?.bleedBottom ?? pageData.bleedBottom ?? 0,
                    bleedLeft: focusedSlot?.bleedLeft ?? pageData.bleedLeft ?? 0,
                    columns: focusedSlot?.columns ?? pageData.columns,
                    gap: focusedSlot?.gap ?? pageData.gap,
                  }}
                  {...((focusedSlot?.styleName ?? pageData.styleName) !== undefined && {
                    initialStyleName: focusedSlot?.styleName ?? pageData.styleName,
                  })}
                  initialTextStyle={focusedSlot?.textStyle ?? pageData.textStyle}
                  initialParagraphStyle={focusedSlot?.paragraphStyle ?? pageData.paragraphStyle}
                  {...(editingMaster !== undefined && { editingMasterId: editingMaster.id })}
                  onSubmit={(result: MasterPageDialogResult) => {
                    const current = layoutPageRef.current
                      ? readMergedDocumentData(layoutPageRef.current)
                      : pageData;
                    if (masterDialogState.mode === 'create') {
                      const created = createMasterPage(current, {
                        prefix: result.prefix,
                        name: result.name,
                        ...(result.basedOnMasterId !== null && { basedOnMasterId: result.basedOnMasterId }),
                        pageCount: result.pageCount,
                        ...result.geometry,
                        ...(result.styleName !== undefined && result.styleName !== null && { styleName: result.styleName }),
                        ...(result.textStyle !== undefined && { textStyle: result.textStyle }),
                        ...(result.paragraphStyle !== undefined && { paragraphStyle: result.paragraphStyle }),
                      });
                      commitDocument(created.doc);
                    } else {
                      const updated = updateMasterPage(current, masterDialogState.masterId, {
                        prefix: result.prefix,
                        name: result.name,
                        basedOnMasterId: result.basedOnMasterId,
                        pageCount: result.pageCount,
                        geometry: {
                          columns: result.geometry.columns,
                          gap: result.geometry.gap,
                        },
                        ...(result.styleName !== undefined && { styleName: result.styleName }),
                        ...(result.textStyle !== undefined && { textStyle: result.textStyle }),
                        ...(result.paragraphStyle !== undefined && { paragraphStyle: result.paragraphStyle }),
                        syncConnectedPages: result.syncConnectedPages,
                      });
                      commitDocument(updated);
                    }
                  }}
                />
              );
            })()}

            {!isViewer && (
              <PageNumberSingleDialog
                open={pageNumberTarget !== null}
                onOpenChange={(open): void => {
                  if (!open) setPageNumberTarget(null);
                }}
                target={pageNumberTarget}
                onSubmit={handlePageNumberConfirm}
              />
            )}

            {!isViewer && (
              <PageRemoveConfirm
                open={pendingRemove !== null}
                onOpenChange={(open): void => {
                  if (!open) setPendingRemove(null);
                }}
                pageNumbers={pendingRemove?.pageNumbers ?? []}
                hasCrossPage={pendingRemove?.hasCrossPage ?? false}
                onConfirm={handleRemovePagesConfirm}
              />
            )}

            {!isViewer && (
              <AlertDialog
                open={pendingReorder !== null}
                onOpenChange={(open): void => {
                  if (!open) setPendingReorder(null);
                }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>다중 면 걸침 경고</AlertDialogTitle>
                    <AlertDialogDescription>
                      이동할 면은 다중 면 걸침 프레임을 포함하거나 걸침 대상입니다.
                      이동하면 걸침 구성이 해제될 수 있습니다. 계속하시겠습니까?
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>취소</AlertDialogCancel>
                    <AlertDialogAction onClick={handleReorderConfirm}>
                      이동
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}

            {!isViewer && (
              <TableInsertDialog
                open={tableInsertDialogOpen}
                onOpenChange={setTableInsertDialogOpen}
                onConfirm={(rows, cols, fillCells): void => {
                  setTableRows(rows);
                  setTableCols(cols);
                  setTableFillCells(fillCells);
                  setToolbarMode('draw-table');
                }}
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

            <AlertDialog open={threadConfirm !== null} onOpenChange={(open) => { if (!open) setThreadConfirm(null); }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>대상 프레임에 텍스트가 있습니다</AlertDialogTitle>
                  <AlertDialogDescription>
                    연결하면 대상 프레임의 기존 텍스트가 삭제되고, 넘친 텍스트가 이어집니다. 계속할까요?
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>취소</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={handleThreadConfirm}>
                    연결
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            {!isViewer && (
              <AlertDialog open={flipLayoutConfirmOpen} onOpenChange={setFlipLayoutConfirmOpen}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>좌우 반전</AlertDialogTitle>
                  </AlertDialogHeader>
                  <AlertDialogDescription>
                    {selectedLayouts.length === 1 && selectedLayouts[0]?.id
                      ? '선택된 요소를 좌우 반전하시겠습니까?'
                      : '문서 전체를 좌우 반전하시겠습니까?'}
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>취소</AlertDialogCancel>
                    <AlertDialogAction onClick={handleFlipLayoutConfirm}>
                      반전
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}

            {!isViewer && (
              <AlertDialog
                open={editorContextMenu.tableDeleteConfirm !== null}
                onOpenChange={(open) => { if (!open) editorContextMenu.onTableDeleteCancel(); }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{editorContextMenu.tableDeleteConfirm?.type === 'row' ? '행 삭제' : '열 삭제'}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {editorContextMenu.tableDeleteConfirm?.type === 'row' ? '해당 행을 삭제하시겠습니까?' : '해당 열을 삭제하시겠습니까?'}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>취소</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={editorContextMenu.onTableDeleteConfirm}>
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
                frameData={editorContextMenu.patternDialog.frameData}
                position={editorContextMenu.patternDialog.position}
                pageData={editorContextMenu.patternDialog.pageData}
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

            {!isViewer && (
              <TextStyleDialog
                textStyle={editorContextMenu.dialogSnapshot.textStyle}
                onTextStyleChange={handlePopoverTextStyleChange}
                paragraphStyle={editorContextMenu.dialogSnapshot.paragraphStyle}
                onParagraphStyleChange={handlePopoverParagraphStyleChange}
                textFrameFrameCount={editorContextMenu.dialogSnapshot.textFrameFrameCount}
                open={editorContextMenu.textStyleDialogOpen}
                onOpenChange={editorContextMenu.onTextStyleDialogOpenChange}
                selectionKey={editorContextMenu.dialogSnapshot.selectionKey}
                styleName={editorContextMenu.dialogSnapshot.styleName}
                styleNameMixed={editorContextMenu.dialogSnapshot.styleNameMixed}
                styleNameOverride={editorContextMenu.dialogSnapshot.styleNameOverride}
                styleOptions={styleOptions}
                onStyleNameChange={handleStyleNameChange}
                onClearParagraphOverrides={handleClearParagraphOverrides}
                onRedefineParagraphStyle={handleRedefineParagraphStyle}
                characterStyleName={editorContextMenu.dialogSnapshot.characterStyleName}
                characterStyleNameMixed={editorContextMenu.dialogSnapshot.characterStyleNameMixed}
                characterStyleNameOverride={editorContextMenu.dialogSnapshot.characterStyleNameOverride}
                characterStyleDisabled={editorContextMenu.dialogSnapshot.characterStyleDisabled}
                characterStyleOptions={characterStyleOptions}
                onCharacterStyleNameChange={handleCharacterStyleNameChange}
                onClearCharacterOverrides={handleClearCharacterOverrides}
                onRedefineCharacterStyle={handleRedefineCharacterStyle}
              />
            )}

            {!isViewer && (
              <ColumnSettingDialog
                columnSetting={editorContextMenu.dialogSnapshot.columnSetting}
                onColumnSettingChange={handlePopoverColumnSettingChange}
                editableWidth={editorContextMenu.dialogSnapshot.editableWidth}
                open={editorContextMenu.columnSettingDialogOpen}
                onOpenChange={editorContextMenu.onColumnSettingDialogOpenChange}
                selectionKey={editorContextMenu.dialogSnapshot.selectionKey}
                colorOptions={documentColorOptions}
                framePadding={editorContextMenu.dialogSnapshot.frameStyle}
                onOpenFrameStyle={() => {
                  editorContextMenu.onFrameStyleDialogOpenChange(true);
                }}
              />
            )}

            {!isViewer && (
              <FrameStyleDialog
                frameStyle={editorContextMenu.dialogSnapshot.frameStyle}
                onFrameStyleChange={handlePopoverFrameStyleChange}
                frameDimensions={editorContextMenu.dialogSnapshot.frameDimensions}
                onFrameDimensionChange={handleFrameDimensionChange}
                contentType={editorContextMenu.dialogSnapshot.frameContentType}
                editorRole={role}
                frameCount={editorContextMenu.dialogSnapshot.frameCount}
                open={editorContextMenu.frameStyleDialogOpen}
                onOpenChange={editorContextMenu.onFrameStyleDialogOpenChange}
                selectionKey={editorContextMenu.dialogSnapshot.selectionKey}
                lockupSelected={lockupActions.hasLockupMember}
                isMasterEditing={editingContext.kind === 'master'}
              />
            )}

            {!isViewer && (
              <ImageStyleDialog
                imageStyle={editorContextMenu.dialogSnapshot.imageStyle}
                onImageStyleChange={handlePopoverImageStyleChange}
                imageFrameCount={editorContextMenu.dialogSnapshot.imageFrameCount}
                open={editorContextMenu.imageStyleDialogOpen}
                onOpenChange={editorContextMenu.onImageStyleDialogOpenChange}
                selectionKey={editorContextMenu.dialogSnapshot.selectionKey}
              />
            )}

            {!isViewer && (
              <TdStyleDialog
                tdStyle={editorContextMenu.dialogSnapshot.tdStyle}
                onTdStyleChange={handlePopoverTdStyleChange}
                tdCount={editorContextMenu.dialogSnapshot.selectedTds.length}
                open={editorContextMenu.tdStyleDialogOpen}
                onOpenChange={editorContextMenu.onTdStyleDialogOpenChange}
                selectionKey={editorContextMenu.dialogSnapshot.selectionKey}
              />
            )}
            {!isViewer && resolvedFeatures.findReplace && (
              <FindReplaceDialog
                open={findReplace.open}
                onOpenChange={(nextOpen) => {
                  if (nextOpen) findReplace.openFindReplace();
                  else findReplace.close();
                }}
                result={findReplace}
              />
            )}

            {!isViewer && resolvedFeatures.styleAndColorEditing && (
              <NamedStyleDialog
                open={namedStyleDialogState.open}
                onOpenChange={(open) => setNamedStyleDialogState((prev) => ({ ...prev, open }))}
                styles={pageData.styles ?? []}
                onStylesChange={(nextStyles) => commitStyleResourcesChange(nextStyles, pageData.colors ?? {})}
                initialTab={namedStyleDialogState.initialTab}
                initialStyleName={namedStyleDialogState.initialStyleName}
              />
            )}

            {!isViewer && resolvedFeatures.styleAndColorEditing && (
              <CmykSwatchDialog
                open={cmykSwatchDialogOpen}
                onOpenChange={setCmykSwatchDialogOpen}
                colors={pageData.colors ?? {}}
                onColorsChange={(nextColors, renames) =>
                  commitStyleResourcesChange(pageData.styles ?? [], nextColors, {
                    ...(renames !== undefined && renames.length > 0 && { renamedColors: renames }),
                  })
                }
              />
            )}

            {!isViewer && resolvedFeatures.toc !== false && (
              <>
                <TocDialog
                  open={tocDialogOpen}
                  onOpenChange={setTocDialogOpen}
                  pageData={pageData}
                />
                <TocStyleManagerDialog
                  open={tocStylesDialogOpen}
                  onOpenChange={setTocStylesDialogOpen}
                  pageData={pageData}
                />
              </>
            )}

            {!isViewer && resolvedFeatures.dataMerge !== false && (
              <>
                <MergeDialog
                  open={mergeDialogOpen}
                  onOpenChange={setMergeDialogOpen}
                  canReportOverset={onReportOverset !== undefined}
                  onSubmit={handleMergeSubmit}
                />
                <DataMergeOptionsDialog
                  open={placementDialogOpen}
                  onOpenChange={setPlacementDialogOpen}
                  showDelimiter={onSelectDataSource === undefined}
                />
                <OversetReportDialog open={oversetDialogOpen} onOpenChange={setOversetDialogOpen} report={oversetReport} />
              </>
            )}

            {!isViewer && resolvedFeatures.footnotes !== false && (
              <>
                <FootnoteOptionsDialog
                  open={footnoteOptionsDialogOpen}
                  onOpenChange={setFootnoteOptionsDialogOpen}
                  pageData={pageData}
                />
                <EndnoteOptionsDialog
                  open={endnoteOptionsDialogOpen}
                  onOpenChange={setEndnoteOptionsDialogOpen}
                  pageData={pageData}
                  onEditEndnote={(endnoteId) => {
                    setEndnoteOptionsDialogOpen(false);
                    editManagerRef.current?.focusNoteReferenceInBody(endnoteId);
                  }}
                />
              </>
            )}

            {!isViewer && resolvedFeatures.crossReferences !== false && (
              <CrossRefInsertDialog
                open={crossRefInsertDialogOpen}
                onOpenChange={setCrossRefInsertDialogOpen}
                pageData={pageData}
              />
            )}

            {!isViewer && resolvedFeatures.index !== false && (
              <>
                <IndexReferenceDialog
                  open={indexRefDialogOpen}
                  onOpenChange={setIndexRefDialogOpen}
                  pageData={pageData}
                />
                <IndexGenerateDialog
                  open={indexGenDialogOpen}
                  onOpenChange={setIndexGenDialogOpen}
                  pageData={pageData}
                />
              </>
            )}

            {!isViewer && resolvedFeatures.lists !== false && (
              <DefineListsDialog
                open={defineListsDialogOpen}
                onOpenChange={setDefineListsDialogOpen}
                lists={pageData.lists ?? []}
                onListsChange={(
                  nextLists: ListDefinition[],
                  renamedLists?: readonly { from: string; to: string }[],
                ) => {
                  const element = layoutPageRef.current;
                  if (!element) return;
                  flushPendingMutations();
                  let currentData = readMergedDocumentData(element);
                  const hasRenames = renamedLists !== undefined && renamedLists.length > 0;
                  if (hasRenames) {
                    for (const { from, to } of renamedLists) {
                      currentData = renameListInDocumentData(currentData, from, to);
                    }
                  }
                  const { lists: _omitLists, ...restData } = currentData;
                  const updatedData: DocumentData = nextLists.length > 0
                    ? { ...restData, lists: nextLists }
                    : restData;
                  if (hasRenames) {
                    writeDocumentToElement(element, updatedData, { progressive: false });
                  } else {
                    element.updateListDefinitions(nextLists);
                    syncDocumentStateRefs(updatedData);
                  }
                  pushSnapshot(updatedData);
                  recomputeAllStyles();
                  setResourcesVersion((v) => v + 1);
                  onDirtyChange?.();
                }}
              />
            )}
          </div>
          </DataMergeProvider>
        </EditManagerProvider>
      </PanelsStateProvider>
      </DocumentResourcesProvider>
      </BookProvider>
    </FeaturesProvider>
    </DensityProvider>
  );
});

LayoutEditor.displayName = 'LayoutEditor';