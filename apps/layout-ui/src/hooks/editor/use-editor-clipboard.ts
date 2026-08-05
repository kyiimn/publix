import * as React from 'react';
import { genUUID, type BoxData, type PlaceGunItem } from 'layout-element/react';
import type { EditManager } from 'layout-element/react';

type UseEditorClipboardOptions = {
  /** EditManager ref — selection/clipboard/place gun 제어용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncDocumentDataFromElement: () => void;
  /** undo/redo 히스토리에 스냅샷을 push하는 콜백. */
  pushSnapshot: () => void;
};

export type UseEditorClipboardResult = {
  /** 선택된 박스를 클립보드에 복사한다. */
  handleCopy: () => void;
  /** 선택된 박스를 잘라내기한다 (복사 후 삭제). */
  handleCut: () => void;
  /** 클립보드의 박스 데이터를 Place Gun에 장전한다. */
  handlePaste: () => void;
  /** 선택된 모든 레이아웃 요소를 삭제 (confirm 다이얼로그에서 호출). */
  handleDeleteSelectedLayouts: () => void;
  /** 삭제 확인 다이얼로그 열림 여부. */
  deleteConfirmOpen: boolean;
  /** 삭제 확인 다이얼로그 open setter. */
  setDeleteConfirmOpen: React.Dispatch<React.SetStateAction<boolean>>;
};

/**
 * LayoutEditor의 클립보드(copy/cut/paste)와 삭제 동작을 관리하는 훅.
 *
 * - copy: 선택된 박스의 BoxData를 `clipboardRef`에 저장한다.
 * - cut: copy 후 DOM에서 제거하고 selection을 비운다.
 * - paste: `clipboardRef`의 BoxData를 Place Gun에 장전한다. id 제거·left/top=0 정규화.
 * - delete: `getTopLevelDragTargets()`로 최상위 요소만 추출해 `.remove()`로 제거.
 *
 * @param options - {@link UseEditorClipboardOptions}
 * @returns 클립보드/삭제 제어 인터페이스
 *
 * @example
 * ```tsx
 * const clipboard = useEditorClipboard({
 *   editManagerRef,
 *   syncDocumentDataFromElement,
 *   pushSnapshot,
 * });
 * // Ctrl+C → clipboard.handleCopy()
 * ```
 */
export const useEditorClipboard = ({
  editManagerRef,
  syncDocumentDataFromElement,
  pushSnapshot,
}: UseEditorClipboardOptions): UseEditorClipboardResult => {
  const clipboardRef = React.useRef<BoxData[]>([]);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);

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
  }, [editManagerRef]);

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
  }, [editManagerRef, syncDocumentDataFromElement, pushSnapshot]);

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
  }, [editManagerRef]);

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
  }, [editManagerRef, syncDocumentDataFromElement, pushSnapshot]);

  return {
    handleCopy,
    handleCut,
    handlePaste,
    handleDeleteSelectedLayouts,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
  };
};