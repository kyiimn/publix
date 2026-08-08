import * as React from 'react';
import type { EditManager } from 'layout-element/react';
import type { LayoutBoxElement } from 'layout-element';
import type { ToolbarMode } from '@/components/editor/editor-mode-toolbar';
import type { ZIndexOrder } from '@/components/editor/editor-toolbar';
import { ZOOM_SLIDER_MIN, ZOOM_SLIDER_MAX, ZOOM_WHEEL_STEP } from '@/components/editor/zoom-bar';

type UseEditorKeyboardOptions = {
  /** EditManager ref — 포커스/모드/단축키 동작 제어용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** 현재 선택된 레이아웃 ref (최신값을 읽기 위한 ref). */
  selectedLayoutsRef: React.RefObject<readonly LayoutBoxElement[]>;
  /** 툴바 모드 setter. `draw-table` 요청 시 다이얼로그를 여는 wrapper일 수도 있다. */
  setToolbarMode: (mode: ToolbarMode) => void;
  /** Ctrl 키 누름 여부 setter. */
  setCtrlPressed: React.Dispatch<React.SetStateAction<boolean>>;
  /** 표시 배율(%). 키보드 줌 단축키에서 참조. */
  displayZoomPercentRef: React.RefObject<number>;
  /** customZoom setter. */
  setCustomZoom: React.Dispatch<React.SetStateAction<number>>;
  /** zoomMode setter. */
  setZoomMode: React.Dispatch<React.SetStateAction<import('@/components/editor/zoom-bar').ZoomMode>>;
  /** undo 가능 여부. */
  canUndo: boolean;
  /** redo 가능 여부. */
  canRedo: boolean;
  /** undo 핸들러. */
  handleUndo: () => void;
  /** redo 핸들러. */
  handleRedo: () => void;
  /** copy 핸들러. */
  handleCopy: () => void;
  /** cut 핸들러. */
  handleCut: () => void;
  /** paste 핸들러. */
  handlePaste: () => void;
  /** z-index 순서 변경 핸들러. */
  handleZIndexOrderChange: (order: ZIndexOrder) => void;
  /** 삭제 확인 다이얼로그 열기 setter. */
  setDeleteConfirmOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** 삭제 확인 다이얼로그 현재 열림 여부. */
  deleteConfirmOpen: boolean;
};

/**
 * LayoutEditor의 키보드 단축키를 관리하는 훅.
 *
 * 단축키 목록:
 * - Ctrl+Z / Cmd+Z: undo
 * - Ctrl+Shift+Z / Cmd+Shift+Z / Ctrl+Y: redo
 * - Ctrl+C/X/V: copy/cut/paste (텍스트 편집/입력 필드 제외)
 * - Ctrl+[ / ]: z-index 순서 변경 (Shift: 끝으로)
 * - Ctrl+= / - / 0 / 1: 줌 확대/축소/auto/100%
 * - Escape: 모드 해제
 * - V/M/T/B/Shift+B/P/I/Shift+T: 도구 단축키
 * - 방향키: 선택 요소 nudge (Shift: 10배)
 * - Delete/Backspace: 삭제 확인 다이얼로그
 *
 * @param options - {@link UseEditorKeyboardOptions}
 * @returns void (side-effect only)
 *
 * @example
 * ```tsx
 * useEditorKeyboard({
 *   editManagerRef,
 *   selectedLayoutsRef,
 *   setToolbarMode,
 *   setCtrlPressed,
 *   displayZoomPercentRef,
 *   setCustomZoom,
 *   setZoomMode,
 *   canUndo,
 *   canRedo,
 *   handleUndo,
 *   handleRedo,
 *   handleCopy,
 *   handleCut,
 *   handlePaste,
 *   handleZIndexOrderChange,
 *   setDeleteConfirmOpen,
 *   deleteConfirmOpen,
 * });
 * ```
 */
export const useEditorKeyboard = ({
  editManagerRef,
  selectedLayoutsRef,
  setToolbarMode,
  setCtrlPressed,
  displayZoomPercentRef,
  setCustomZoom,
  setZoomMode,
  canUndo,
  canRedo,
  handleUndo,
  handleRedo,
  handleCopy,
  handleCut,
  handlePaste,
  handleZIndexOrderChange,
  setDeleteConfirmOpen,
  deleteConfirmOpen,
}: UseEditorKeyboardOptions): void => {
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Control') {
        setCtrlPressed(true);
      }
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
            'SHIFT+T': 'draw-table',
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
  }, [
    setToolbarMode,
    setCtrlPressed,
    displayZoomPercentRef,
    setCustomZoom,
    setZoomMode,
    editManagerRef,
    selectedLayoutsRef,
    canUndo,
    canRedo,
    handleUndo,
    handleRedo,
    handleCopy,
    handleCut,
    handlePaste,
    handleZIndexOrderChange,
    setDeleteConfirmOpen,
    deleteConfirmOpen,
  ]);
};