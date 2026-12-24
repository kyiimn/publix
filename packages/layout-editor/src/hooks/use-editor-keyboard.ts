import * as React from 'react';
import { LayoutFrameElement, type EditManager, type LayoutElement } from 'layout-element/react';
import { ZOOM_SLIDER_MIN, ZOOM_SLIDER_MAX, ZOOM_WHEEL_STEP, type ToolbarMode } from '../components/index';
import type { ZIndexOrder } from 'layout-element';
import { deriveLockupActionState } from '../lib/lockup-actions';
import { useEditorFeatures } from '../components/features/features-context';

const ZOOM_DEFAULT_PERCENT = 100;

type UseEditorKeyboardOptions = {
  /** EditManager ref — 포커스/모드/단축키 동작 제어용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** 현재 선택된 레이아웃 ref (최신값을 읽기 위한 ref). */
  selectedLayoutsRef: React.RefObject<readonly LayoutElement[]>;
  /** 툴바 모드 setter. `draw-table` 요청 시 다이얼로그를 여는 wrapper일 수도 있다. */
  setToolbarMode: (mode: ToolbarMode) => void;
  /** Ctrl 키 누름 여부 setter. */
  setCtrlPressed: React.Dispatch<React.SetStateAction<boolean>>;
  /** 표시 배율(%). 키보드 줌 단축키에서 참조. */
  displayZoomPercentRef: React.RefObject<number>;
  /** customZoom setter. */
  setCustomZoom: React.Dispatch<React.SetStateAction<number>>;
  /** zoomMode setter. */
  setZoomMode: React.Dispatch<React.SetStateAction<import('../components/toolbar/zoom-bar').ZoomMode>>;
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
  /** 스레드 연결선 표시 토글 핸들러 (Ctrl/Cmd+Alt+Y). */
  onToggleThreadConnectors?: () => void;
  /** 눈금자 표시 토글 핸들러 (Ctrl/Cmd+Alt+R). */
  onToggleRulers?: () => void;
  /** 스레드 체인 이동 시 가상화(parked)된 면을 마운트하는 함수. */
  ensureSpreadMounted?: (pageId: string) => void;
  /** 문단 id → 소속 페이지 id 해석 함수 (스레드 체인 이동 시). */
  resolveThreadPageId?: (frameId: string) => string | null;
  /** 활성 페이지의 모든 마스터 항목 잠금 해제 (Ctrl/Cmd+Alt+Shift+L). */
  onOverrideAllMasterFrames?: () => void;
  /** 뷰어 전용 모드 여부 (true면 미리보기 단축키 등 편집 뷰 토글 비활성). */
  isViewer?: boolean;
  /** 통합 미리보기 모드 토글 핸들러 (W). */
  onTogglePreviewMode?: () => void;
  /** 찾기/바꾸기 다이얼로그 열기 (Ctrl/Cmd+F). 미지정 시 단축키 비활성. */
  onOpenFindReplace?: () => void;
  /** 퀵 페이지 추가 핸들러 (Shift+Ctrl/Cmd+P). 미지정 시 단축키 비활성. */
  onQuickAddPage?: () => void;
  /** 우측 사이드바 접기/펼치기 토글 핸들러 (Ctrl/Cmd+\\). 뷰어에서는 비활성. */
  onToggleSidebar?: () => void;
};

/**
 * LayoutEditor의 키보드 단축키를 관리하는 훅.
 *
 * 단축키 목록:
 * - Ctrl+C/X/V: copy/cut/paste (텍스트 편집/입력 필드 제외)
 * - Ctrl+[ / ]: z-index 순서 변경 (Shift: 끝으로)
 * - Ctrl+= / - / 0 / 1: 줌 확대/축소/auto/100%
 * - Escape: 모드 해제
 * - V/M/T/Shift+I/B/Shift+B/P/I/Shift+T: 도구 단축키
 * - 방향키: 선택 요소 nudge (Shift: 10배)
 * - Delete/Backspace: 삭제 확인 다이얼로그
 *
 * undo/redo(Ctrl+Z/Y)는 여기서 처리하지 않는다 —
 * layout-editor.tsx의 window capture 리스너가 단일 경로로 처리한다.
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
  handleCopy,
  handleCut,
  handlePaste,
  handleZIndexOrderChange,
  setDeleteConfirmOpen,
  deleteConfirmOpen,
  onToggleThreadConnectors,
  onToggleRulers,
  ensureSpreadMounted,
  resolveThreadPageId,
  onOverrideAllMasterFrames,
  isViewer = false,
  onTogglePreviewMode,
  onOpenFindReplace,
  onQuickAddPage,
  onToggleSidebar,
}: UseEditorKeyboardOptions): void => {
  const features = useEditorFeatures();
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Control') {
        setCtrlPressed(true);
      }
      // 찾기/바꾸기 — 입력 필드 가드 이전에 처리해 다이얼로그 입력 중에도 재포커스한다.
      // 브라우저 네이티브 찾기 차단을 위해 preventDefault가 필수다 (D-14).
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        if (onOpenFindReplace) {
          e.preventDefault();
          onOpenFindReplace();
          return;
        }
      }
      // 사이드바 토글 — 패널 입력 필드에 포커스가 있어도 동작해야 하므로 입력 가드 이전에 처리한다.
      // 한글 자판은 같은 물리 키가 '₩'로 들어올 수 있어 code도 함께 본다.
      if (
        (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
        (e.key === '\\' || e.code === 'Backslash') &&
        !isViewer && onToggleSidebar
      ) {
        e.preventDefault();
        if (!e.repeat) onToggleSidebar();
        return;
      }
      // 퀵 페이지 추가(Shift+Ctrl/Cmd+P) — 뷰어·입력 포커스·본문/각주 편집·pages 게이트 OFF에서 무시한다.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        const manager = editManagerRef.current;
        const active = document.activeElement;
        const inInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (
          !isViewer &&
          features.pages &&
          !inInput &&
          !manager?.focusedTextFrame &&
          !manager?.focusedNote &&
          onQuickAddPage
        ) {
          e.preventDefault();
          onQuickAddPage();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        const manager = editManagerRef.current;
        const active = document.activeElement;
        const inInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!inInput && !manager?.focusedTextFrame && !manager?.focusedNote && onOverrideAllMasterFrames) {
          e.preventDefault();
          onOverrideAllMasterFrames();
          return;
        }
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
      // undo/redo 단축키는 layout-editor.tsx의 window capture 리스너가
      // 유일하게 처리한다 (입력 필드 가드 포함). 여기서 중복 처리하면
      // 한 번의 Ctrl+Z에 undo가 두 단계씩 실행되므로 제거했다.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const manager = editManagerRef.current;
        if (manager && !manager.focusedTextFrame && !manager.focusedNote) {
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
        if (manager && !manager.focusedTextFrame && !manager.focusedNote && selectedLayoutsRef.current.length > 0) {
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
      if ((e.ctrlKey || e.metaKey) && (e.key === 'g' || e.key === 'G')) {
        const state = deriveLockupActionState(editManagerRef, selectedLayoutsRef.current);
        const manager = state.manager;
        if (manager && !manager.focusedTextFrame && !manager.focusedNote && selectedLayoutsRef.current.length > 0) {
          const active = document.activeElement;
          const inInput =
            active instanceof HTMLInputElement ||
            active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement ||
            (active instanceof HTMLElement && active.isContentEditable);
          if (!inInput) {
            e.preventDefault();
            if (e.shiftKey) {
              if (state.lockup) manager.disbandLockup?.(state.lockup.uid);
            } else if (state.canCreate) {
              manager.createLockup?.(state.memberIds);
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
          setCustomZoom(ZOOM_DEFAULT_PERCENT);
          setZoomMode('custom');
        }
      }
      if (e.key === 'Escape') {
        const manager = editManagerRef.current;
        if (manager) {
          if ((manager.focusedTextFrame && manager.selection) || (manager.focusedNote && manager.focusedNote.selection)) {
            return;
          }
          if (manager.textEditMode) {
            e.preventDefault();
            setToolbarMode('select');
            return;
          }
          if (manager.imageEditMode) {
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
      // 스레드/눈금자 단축키: Ctrl/Cmd+Alt+Y 연결선 토글, Ctrl/Cmd+Alt+R 눈금자 토글, Ctrl/Cmd+Alt+PageUp/Down 체인 이동.
      if ((e.ctrlKey || e.metaKey) && e.altKey) {
        const manager = editManagerRef.current;
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          onToggleRulers?.();
          return;
        }
        if (manager && (e.key === 'y' || e.key === 'Y')) {
          e.preventDefault();
          onToggleThreadConnectors?.();
          return;
        }
        if (manager && (e.key === 'PageDown' || e.key === 'PageUp')) {
          const layout = selectedLayoutsRef.current[0];
          const para = layout && layout.localName === 'x-layout-frame'
            ? (layout.querySelector('x-layout-text-frame') as HTMLElement | null)
            : null;
          const frameId = para?.id ?? null;
          const state = frameId ? manager.getThreadState(frameId) : null;
          if (state && frameId) {
            const story = manager.getStories().find((s) => (s.textFrameIds ?? []).includes(frameId));
            const ids = story?.textFrameIds ?? [];
            const targetId = e.shiftKey
              ? (e.key === 'PageDown' ? (ids[ids.length - 1] ?? null) : (ids[0] ?? null))
              : (e.key === 'PageDown' ? state.nextId : state.prevId);
            if (targetId) {
              e.preventDefault();
              const pageId = resolveThreadPageId?.(targetId);
              if (pageId) ensureSpreadMounted?.(pageId);
              const frameEl = document.getElementById(targetId)?.parentElement as LayoutFrameElement | null;
              if (frameEl) {
                manager.selectLayout(frameEl);
                frameEl.scrollIntoView({ block: 'center' });
              }
              return;
            }
          }
        }
      }
      // 도구 단축키: V/M/T/B/Shift+B/P/I — 텍스트 편집/입력 필드에서는 무시
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const manager = editManagerRef.current;
        const inTextEdit =
          (manager?.focusedTextFrame !== undefined && manager.focusedTextFrame !== null) ||
          (manager?.focusedNote !== undefined && manager.focusedNote !== null);
        const active = document.activeElement;
        const inInput =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!inTextEdit && !inInput) {
          if (!e.defaultPrevented && !e.shiftKey && !isViewer && e.key.toUpperCase() === 'W' && onTogglePreviewMode) {
            e.preventDefault();
            onTogglePreviewMode();
            return;
          }
          const key = e.shiftKey ? `SHIFT+${e.key.toUpperCase()}` : e.key.toUpperCase();
          const modeMap: Record<string, ToolbarMode> = {
            V: 'select',
            M: 'layout-edit',
            T: 'text-edit',
            I: 'image-edit',
            B: 'draw-frame',
            'SHIFT+B': 'draw-title',
            P: 'draw-body',
            'SHIFT+I': 'draw-image',
            'SHIFT+T': 'draw-table',
            ...(features.lineTool ? { L: 'draw-line' as const } : {}),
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
        if (manager.focusedTextFrame || manager.focusedNote) return;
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
    handleCopy,
    handleCut,
    handlePaste,
    handleZIndexOrderChange,
    setDeleteConfirmOpen,
    deleteConfirmOpen,
    onToggleRulers,
    onOverrideAllMasterFrames,
    isViewer,
    onTogglePreviewMode,
    onOpenFindReplace,
    onQuickAddPage,
    onToggleSidebar,
    features.pages,
  ]);
};
