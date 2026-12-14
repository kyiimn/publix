import * as React from 'react';
import type { DocumentData, EditManager } from 'layout-element/react';
import { SelectionRange, type LayoutDocumentElement } from 'layout-element';
import { readPageDataFlushed } from '../lib/read-page-data';
import { applyProgressiveRendering } from '../components/util/layout-editor-utils';
import type { ToolbarMode } from '../components/index';

/** Actor marker for a history entry — human edits or a specific agent key. */
export type SnapshotActor = 'user' | 'find-replace' | `agent:${string}`;

/** Optional metadata attached to a snapshot push. */
export type SnapshotMeta = {
  actor: SnapshotActor;
  label?: string;
};

/**
 * 편집기 스냅샷 — undo/redo 한 단위를 구성하는 직렬화 가능한 상태.
 *
 * `pageData` 외에 선택/포커스/커서/스크롤 상태를 함께 저장하여
 * undo 복원 시 사용자가 편집 위치로 자연스럽게 돌아가도록 한다.
 * zoom은 의도적으로 제외 — 하이브리드 방식으로 현재 zoom을 유지한다.
 */
export type EditorSnapshot = {
  /** 스냅샷 고유 id — 에이전트 undo 소유권 판정에 사용 (D-17). */
  readonly id: string;
  /** 편집 주체 구분자 (D-16). */
  readonly actor: SnapshotActor;
  /** undo 라벨 (예: `AI: <intent>`). */
  readonly label?: string;
  /** 문서 트리 전체. ID를 포함하므로 복원 후 요소 재탐색 가능. */
  readonly pageData: DocumentData;
  /** 선택된 레이아웃 요소 ID 목록. */
  readonly selectedLayoutIds: readonly string[];
  /** 툴바 모드. */
  readonly toolbarMode: ToolbarMode;
  /** 포커스된 단락 ID. 없으면 null. */
  readonly focusedTextFrameId: string | null;
  /** 커서 문자 오프셋. 포커스 없으면 null. */
  readonly cursorOffset: number | null;
  /** 본문 커서 bias ('start' | 'end'). 포커스 없으면 생략. */
  readonly cursorBias?: "start" | "end";
  /** 텍스트 선택 영역 (anchor/focus 오프셋). 없으면 null. */
  readonly selectionOffsets: { readonly anchor: number; readonly focus: number } | null;
  /** 포커스된 각주 상태. 없으면 null. */
  readonly focusedNote?: {
    readonly footnoteId: string;
    readonly noteOffset: number;
    readonly selection: { readonly start: number; readonly end: number } | null;
    readonly bias: "start" | "end";
  } | null;
  /** 프리뷰 컨테이너의 스크롤 위치 (top/left). */
  readonly scrollTop: number;
  readonly scrollLeft: number;
}

/**
 * 직렬화된 선택 영역을 SelectionRange 객체로 복원한다.
 *
 * @param offsets - anchor/focus 오프셋 객체
 * @returns 복원된 SelectionRange 인스턴스
 *
 * @example
 * const range = deserializeSelection({ anchor: 5, focus: 10 });
 * manager.focusTextFrame(id, { selection: range });
 */
const deserializeSelection = (offsets: { readonly anchor: number; readonly focus: number }): SelectionRange => {
  return SelectionRange.fromOffsets(offsets.anchor, offsets.focus);
};

/**
 * EditManager에서 현재 편집 상태를 읽어 스냅샷을 생성한다.
 *
 * @param pageData - LayoutDocumentElement.data getter 결과
 * @param manager - EditManager 인스턴스
 * @param toolbarMode - 현재 툴바 모드
 * @param scrollContainer - 스크롤 위치를 읽을 컨테이너 요소
 * @returns 현재 상태를 나타내는 EditorSnapshot
 *
 * @example
 * const snapshot = captureSnapshot(element.data, manager, 'text-edit', scrollEl);
 */
const captureSnapshot = (
  pageData: DocumentData,
  manager: EditManager,
  toolbarMode: ToolbarMode,
  scrollContainer: HTMLElement | null,
  meta: SnapshotMeta,
): EditorSnapshot => {
  const focusedTextFrame = manager.focusedTextFrame;
  const selection = manager.selection;
  const focusedNote = manager.focusedNote;
  const editingFocus = manager.captureEditingFocus();
  const cursorBias = editingFocus?.kind === "text" ? (editingFocus as { bias?: "start" | "end" }).bias : undefined;
  return {
    id: crypto.randomUUID(),
    actor: meta.actor,
    ...(meta.label !== undefined && { label: meta.label }),
    pageData,
    selectedLayoutIds: manager.selectedLayoutIds,
    toolbarMode,
    focusedTextFrameId: focusedTextFrame?.id ?? null,
    cursorOffset: manager.cursorOffset,
    ...(cursorBias !== undefined && { cursorBias }),
    selectionOffsets: selection
      ? { anchor: selection.anchor.textOffset, focus: selection.focus.textOffset }
      : null,
    focusedNote: focusedNote
      ? {
          footnoteId: focusedNote.footnoteId,
          noteOffset: focusedNote.noteOffset,
          selection: focusedNote.selection ? { ...focusedNote.selection } : null,
          bias: focusedNote.bias,
        }
      : null,
    scrollTop: scrollContainer?.scrollTop ?? 0,
    scrollLeft: scrollContainer?.scrollLeft ?? 0,
  };
};

/**
 * 스냅샷을 EditManager + LayoutDocumentElement에 복원한다.
 *
 * zoom은 유지(hybrid)하고 스크롤은 편집 위치가 보이도록 보정한다.
 * 복원 중 발생하는 EditManager 이벤트가 다시 히스토리에 push되지 않도록
 * caller에서 isRestoringRef 플래그로 가드해야 한다.
 *
 * @param snapshot - 복원할 스냅샷
 * @param element - LayoutDocumentElement (data setter 트리거)
 * @param manager - EditManager 인스턴스
 * @param setToolbarMode - 툴바 모드 setState
 * @param scrollContainer - 스크롤 보정 대상 컨테이너
 * @returns 복원 성공 여부
 *
 * @example
 * isRestoringRef.current = true;
 * restoreSnapshot(snapshot, element, manager, setToolbarMode, scrollEl);
 * requestAnimationFrame(() => { isRestoringRef.current = false; });
 */
const restoreSnapshot = (
  snapshot: EditorSnapshot,
  element: LayoutDocumentElement,
  manager: EditManager,
  setToolbarMode: (mode: ToolbarMode) => void,
  scrollContainer: HTMLElement | null,
  projectForElement?: (doc: DocumentData) => DocumentData,
): boolean => {
  // 0. 텍스트 포커스 해제 — textFrame.data setter의 isEditingThis 가드를 해제한다.
  // 포커스 유지 상태에서 data 복원 시 _model.textContent(런 배열 포함) 반영이
  // 스킵되어 undo 내용이 반영되지 않는다 (docs/EDITING_TEXT.md § 6A.5.1).
  manager.blurTextFrame();
  const activeNoteId = manager.focusedNote?.footnoteId;
  if (
    activeNoteId !== undefined &&
    (snapshot.focusedNote ||
      !(snapshot.pageData.footnotes ?? []).some((fn) => fn.id === activeNoteId) ||
      (!snapshot.focusedTextFrameId && snapshot.toolbarMode === 'layout-edit'))
  ) {
    manager.blurNote();
  }

  // 1. pageData 복원 — data setter가 전체 트리 재구축 (런 배열 포함).
  //    주입 직전에 대형 문서 표시 패스 시분할을 토글한다.
  const targetData = projectForElement ? projectForElement(snapshot.pageData) : snapshot.pageData;
  applyProgressiveRendering(element, targetData);
  element.data = targetData;

  // 2. 툴바 모드 복원
  setToolbarMode(snapshot.toolbarMode);

  // 3. DOM 재구축 완료 후 selection/포커스/스크롤 복원 (다음 프레임)
  requestAnimationFrame(() => {
    // 3-1. 레이아웃 선택 복원
    if (snapshot.selectedLayoutIds.length > 0) {
      manager.selectLayout([...snapshot.selectedLayoutIds]);
    } else {
      manager.clearLayoutSelection(false);
    }

    // 3-2. 텍스트/각주 포커스 + 커서/선택 복원
    if (snapshot.focusedNote) {
      const fnExists = (snapshot.pageData.footnotes ?? []).some(
        (fn) => fn.id === snapshot.focusedNote?.footnoteId,
      );
      if (fnExists) {
        manager.restoreEditingFocus({
          kind: "note",
          footnoteId: snapshot.focusedNote.footnoteId,
          noteOffset: snapshot.focusedNote.noteOffset,
          selection: snapshot.focusedNote.selection ? { ...snapshot.focusedNote.selection } : null,
          bias: snapshot.focusedNote.bias,
        });
      }
    } else if (snapshot.focusedTextFrameId) {
      const selection = snapshot.selectionOffsets
        ? deserializeSelection(snapshot.selectionOffsets)
        : undefined;
      manager.focusTextFrame(snapshot.focusedTextFrameId, {
        ...(snapshot.cursorOffset !== null && { cursorOffset: snapshot.cursorOffset }),
        ...(snapshot.cursorBias !== undefined && { cursorBias: snapshot.cursorBias }),
        ...(selection !== undefined && { selection }),
      });
    }
  });

  return true;
}

/**
 * 두 PageData가 동등한지 판별한다.
 *
 * ESC 취소된 드래그/리사이즈 등 실제 데이터 변경이 없는 경우
 * 불필요한 undo 항목 push를 막기 위해 사용한다.
 *
 * 과거에는 `JSON.stringify` 전체 직렬화 비교를 사용했으나, 문서 규모가 커지면
 * 매 편집 이벤트마다 O(n) 직렬화 비용이 발생하여 렌더링 병목의 원인이 되었다.
 * 현재는 shallow 단계(스칼라 필드 + children 길이 + 자식 id 순서) 비교로
 * 대부분의 동일 케이스를 빠르게 걸러내고, shallow가 동일하면 최종적으로
 * `JSON.stringify`로 확정한다. shallow가 다르면 즉시 다르다고 판단하여
 * 직렬화 비용을 회피한다.
 *
 * `dataVersion` 기반 O(1) 가드는 `LayoutDocumentElement.data` setter를
 * 거치지 않는 변경(textFrame 스타일 직접 수정, frame 프로퍼티 직접 setter 등)을
 * 감지하지 못하여 모든 `pushSnapshot`이 skip되는 치명적 결함이 있으므로
 * 제거하고 본 함수로 되돌린다.
 *
 * @param a - 첫 번째 DocumentData
 * @param b - 두 번째 DocumentData
 * @returns 두 문서가 동등하면 true
 *
 * @example
 * if (pageDataEqual(lastPushed, current)) return; // 가드 통과
 */
const arePlainValuesEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!arePlainValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    if (!arePlainValuesEqual(recA[key], recB[key])) return false;
  }
  return true;
};

const pageDataEqual = (a: DocumentData, b: DocumentData): boolean => {
  // 1단계 — 스칼라 필드 비교 (빠른 거르기)
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.paddingTop !== b.paddingTop ||
    a.paddingBottom !== b.paddingBottom ||
    a.paddingLeft !== b.paddingLeft ||
    a.paddingRight !== b.paddingRight ||
    a.columns !== b.columns ||
    a.gap !== b.gap
  ) {
    return false;
  }

  // 2단계 — 전체 페이지 children 길이 비교 (다중 페이지 문서의 모든 페이지 대상)
  const ap = a.pages ?? [];
  const bp = b.pages ?? [];
  if (ap.length !== bp.length) return false;
  for (let p = 0; p < ap.length; p++) {
    const ac = ap[p]?.children ?? [];
    const bc = bp[p]?.children ?? [];
    if (ac.length !== bc.length) return false;

    // 3단계 — 자식 id 순서 비교 (추가/삭제/순서 변경 즉시 감지)
    for (let i = 0; i < ac.length; i++) {
      const aChild = ac[i];
      const bChild = bc[i];
      if (aChild === undefined || bChild === undefined) return false;
      if (aChild.id !== bChild.id) return false;
    }
  }

  // 4단계 — shallow가 동일하면 키 순서 무관 구조적 깊은 비교
  return arePlainValuesEqual(a, b);
};

type UseEditorHistoryOptions = {
  /** LayoutDocumentElement ref — data getter/setter 접근용. */
  elementRef: React.RefObject<LayoutDocumentElement | null>;
  /** EditManager ref — selection/focus/cursor 읽기 및 복원용. */
  managerRef: React.RefObject<EditManager | null>;
  /** 프리뷰 스크롤 컨테이너 ref (overflow-auto div). */
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  /** 툴바 모드 setter. */
  setToolbarMode: (mode: ToolbarMode) => void;
  /** 현재 툴바 모드 ref — pushSnapshot 시점에 읽어 스냅샷에 저장. */
  toolbarModeRef: React.RefObject<ToolbarMode>;
  /** 최대 히스토리 항목 수. 기본값 50. */
  maxHistory?: number;
  /** 새 스냅샷이 실제로 push된 직후 호출된다 (baseline 포함). */
  onSnapshotPushed?: (snapshot: { id: string; actor: SnapshotActor; label?: string }) => void;
  /** 마스터 편집 등 컨텍스트에 맞게 element.data를 전체 DocumentData로 병합해 읽는 선택적 리더. */
  readDocumentData?: () => DocumentData;
  /** undo/redo 복원 시 스냅샷의 전체 DocumentData를 현재 편집 컨텍스트의 element 뷰로 투영한다. */
  projectForElement?: (doc: DocumentData) => DocumentData;
};

type UseEditorHistoryResult = {
  /** undo 스택에 항목이 있으면 true. */
  canUndo: boolean;
  /** redo 스택에 항목이 있으면 true. */
  canRedo: boolean;
  /**
   * 현재 문서 상태를 undo 스택에 push한다.
   *
   * `preloadedData`를 전달하면 `element.data` getter를 다시 호출하지 않고
   * 전달된 객체를 사용한다. `syncPageDataFromElement`가 이미 읽은
   * `element.data`를 재사용하여 중복 직렬화 비용을 회피하기 위함이다.
   *
   * @param preloadedData - caller가 이미 읽은 element.data. 생략 시 내부에서 getter 호출.
   * @param meta - 편집 주체/라벨. 생략 시 `user`로 기록.
   * @returns 생성된 스냅샷 id, 또는 동일 데이터로 push가 생략되면 null.
   */
  pushSnapshot: (preloadedData?: DocumentData, meta?: SnapshotMeta) => string | null;
  /** 가장 최근(최상단) 스냅샷 id. 없으면 null. */
  getLastHistoryId: () => string | null;
  /** 최상단 스냅샷의 메타. 에이전트 undo 소유권 판정용. */
  getLastSnapshot: () => { id: string; actor: SnapshotActor; label?: string } | null;
  /** undo 실행. 복원 중 이벤트가 push되지 않도록 가드한다. */
  undo: () => void;
  /** redo 실행. 복원 중 이벤트가 push되지 않도록 가드한다. */
  redo: () => void;
  /** 히스토리 전체 초기화 (문서 로드 시). */
  resetHistory: () => void;
  /** 복원 중인지 여부를 나타내는 ref. LayoutEditor에서 이벤트 가드용으로 사용. */
  isRestoringRef: React.RefObject<boolean>;
};

/**
 * LayoutEditor undo/redo 히스토리 관리 훅.
 *
 * 스냅샷 단위: pageData + selectedLayoutIds + toolbarMode +
 * focusedTextFrameId + cursorOffset + selectionOffsets + scrollPosition.
 * zoom은 의도적으로 제외 (하이브리드 방식).
 *
 * coalescing: 연속된 텍스트 편집(같은 포커스 유지)은 한 undo 단위로 합친다.
 * no-re-push: undo/redo 실행 중 발생하는 이벤트가 히스토리에 push되지 않는다.
 *
 * @param options - {@link UseEditorHistoryOptions}
 * @returns undo/redo 제어 인터페이스
 *
 * @example
 * ```tsx
 * const { canUndo, canRedo, undo, redo, pushSnapshot, isRestoringRef } = useEditorHistory({
 *   elementRef: layoutPageRef,
 *   managerRef: editManagerRef,
 *   scrollContainerRef: previewScrollRef,
 *   setToolbarMode,
 *   toolbarModeRef,
 * });
 *
 * // EditManager mutation 이벤트 리스너에서
 * if (isRestoringRef.current) return; // 복원 중 push 차단
 * if (event.canceled) return; // ESC 취소 가드
 * pushSnapshot();
 * ```
 */
export const useEditorHistory = ({
  elementRef,
  managerRef,
  scrollContainerRef,
  setToolbarMode,
  toolbarModeRef,
  maxHistory = 50,
  onSnapshotPushed,
  readDocumentData,
  projectForElement,
}: UseEditorHistoryOptions): UseEditorHistoryResult => {
  const undoStackRef = React.useRef<EditorSnapshot[]>([]);
  const redoStackRef = React.useRef<EditorSnapshot[]>([]);
  const isRestoringRef = React.useRef(false);
  const lastPushedDataRef = React.useRef<DocumentData | null>(null);
  const [canUndo, setCanUndo] = React.useState(false);
  const [canRedo, setCanRedo] = React.useState(false);

  const updateFlags = React.useCallback((): void => {
    setCanUndo(undoStackRef.current.length >= 2);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  const pushSnapshot = React.useCallback((preloadedData?: DocumentData, meta?: SnapshotMeta): string | null => {
    if (isRestoringRef.current) return null;
    const element = elementRef.current;
    const manager = managerRef.current;
    if (!element || !manager) return null;

    let currentData: DocumentData;
    if (preloadedData) {
      currentData = preloadedData;
    } else if (readDocumentData) {
      currentData = readDocumentData();
    } else {
      currentData = readPageDataFlushed(element);
    }
    // 2-stage 가드: 직전 push와 동일한 pageData면 push 생략
    if (lastPushedDataRef.current && pageDataEqual(lastPushedDataRef.current, currentData)) {
      return null;
    }

    const snapshot = captureSnapshot(
      currentData,
      manager,
      toolbarModeRef.current,
      scrollContainerRef.current,
      meta ?? { actor: 'user' },
    );

    undoStackRef.current.push(snapshot);
    if (undoStackRef.current.length > maxHistory) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    lastPushedDataRef.current = currentData;
    updateFlags();
    onSnapshotPushed?.({
      id: snapshot.id,
      actor: snapshot.actor,
      ...(snapshot.label !== undefined && { label: snapshot.label }),
    });
    return snapshot.id;
  }, [elementRef, managerRef, scrollContainerRef, toolbarModeRef, maxHistory, updateFlags, onSnapshotPushed, readDocumentData]);

  const getLastHistoryId = React.useCallback((): string | null => {
    const stack = undoStackRef.current;
    const top = stack[stack.length - 1];
    return top !== undefined ? top.id : null;
  }, []);

  const getLastSnapshot = React.useCallback((): { id: string; actor: SnapshotActor; label?: string } | null => {
    const stack = undoStackRef.current;
    const top = stack[stack.length - 1];
    if (top === undefined) return null;
    return {
      id: top.id,
      actor: top.actor,
      ...(top.label !== undefined && { label: top.label }),
    };
  }, []);

  const undo = React.useCallback((): void => {
    // undo 스택의 마지막 항목은 항상 "현재 상태"이므로, undo하려면
    // 그것을 redo로 옮기고 그 이전 항목을 복원해야 한다.
    if (undoStackRef.current.length < 2) return;
    const element = elementRef.current;
    const manager = managerRef.current;
    if (!element || !manager) return;

    // 현재 상태(스택 top)를 redo로 이동
    const currentSnapshot = undoStackRef.current.pop();
    if (currentSnapshot === undefined) return;
    redoStackRef.current.push(currentSnapshot);

    // 그 이전 상태를 복원
    const snapshot = undoStackRef.current[undoStackRef.current.length - 1];
    if (snapshot === undefined) return;

    isRestoringRef.current = true;
    restoreSnapshot(snapshot, element, manager, setToolbarMode, scrollContainerRef.current, projectForElement);

    lastPushedDataRef.current = snapshot.pageData;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        isRestoringRef.current = false;
      });
    });
    updateFlags();
  }, [elementRef, managerRef, scrollContainerRef, toolbarModeRef, setToolbarMode, updateFlags, projectForElement]);

  const redo = React.useCallback((): void => {
    if (redoStackRef.current.length === 0) return;
    const element = elementRef.current;
    const manager = managerRef.current;
    if (!element || !manager) return;

    const snapshot = redoStackRef.current.pop();
    if (snapshot === undefined) return;

    isRestoringRef.current = true;
    restoreSnapshot(snapshot, element, manager, setToolbarMode, scrollContainerRef.current, projectForElement);
    lastPushedDataRef.current = snapshot.pageData;

    undoStackRef.current.push(snapshot);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        isRestoringRef.current = false;
      });
    });
    updateFlags();
  }, [elementRef, managerRef, scrollContainerRef, toolbarModeRef, setToolbarMode, updateFlags, projectForElement]);

  const resetHistory = React.useCallback((): void => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    lastPushedDataRef.current = null;
    const element = elementRef.current;
    const manager = managerRef.current;
    if (element && manager) {
      const currentData = readDocumentData ? readDocumentData() : readPageDataFlushed(element);
      const snapshot = captureSnapshot(
        currentData,
        manager,
        toolbarModeRef.current,
        scrollContainerRef.current,
        { actor: 'user' },
      );
      undoStackRef.current.push(snapshot);
      lastPushedDataRef.current = currentData;
      onSnapshotPushed?.({ id: snapshot.id, actor: snapshot.actor });
    }
    updateFlags();
  }, [elementRef, managerRef, scrollContainerRef, toolbarModeRef, updateFlags, onSnapshotPushed, readDocumentData]);

  return {
    canUndo,
    canRedo,
    pushSnapshot,
    getLastHistoryId,
    getLastSnapshot,
    undo,
    redo,
    resetHistory,
    isRestoringRef,
  };
}