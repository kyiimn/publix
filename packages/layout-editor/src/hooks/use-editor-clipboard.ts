import * as React from 'react';
import {
  genUUID,
  remapNoteReferences,
  type FrameData,
  type PlaceGunItem,
  type EditManager,
  type LayoutTextFrameElement,
  type NoteItemData,
} from 'layout-element/react';
import { beginMutationBatch, endMutationBatch } from '../components/util/mutation-batch';

/** 프레임 직렬화 데이터를 일반 텍스트 클립보드와 구분하는 접두사. */
const FRAME_CLIPBOARD_PREFIX = 'publix-layout-frames:v2\n';

type FrameClipboardNotes = { footnotes: NoteItemData[]; endnotes: NoteItemData[] };

type FrameClipboardData = { frames: FrameData[]; notes: FrameClipboardNotes };

type UseEditorClipboardOptions = {
  /** EditManager ref — selection/clipboard/place gun 제어용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncPageDataFromElement: () => void;
  /** undo/redo 히스토리에 스냅샷을 push하는 콜백. */
  pushSnapshot: () => void;
};

export type UseEditorClipboardResult = {
  /** 선택된 프레임 또는 텍스트 편집 중인 선택 텍스트를 시스템 클립보드에 복사한다. */
  handleCopy: () => void;
  /** 선택된 프레임를 잘라내기한다 (복사 후 삭제). */
  handleCut: () => void;
  /** 시스템 클립보드(또는 내부 클립보드)의 프레임을 Place Gun에 장전하거나 텍스트를 붙여넣는다. */
  handlePaste: () => void;
  /** 선택된 모든 레이아웃 요소를 삭제 (confirm 다이얼로그에서 호출). */
  handleDeleteSelectedLayouts: () => void;
  /** 삭제 확인 다이얼로그 열림 여부. */
  deleteConfirmOpen: boolean;
  /** 삭제 확인 다이얼로그 open setter. */
  setDeleteConfirmOpen: React.Dispatch<React.SetStateAction<boolean>>;
};

/**
 * 선택 프레임 제거 + 락업 정리 + 장문 고아 레지스트리 정리를 하나의 Undo 단위로 실행한다.
 * 배치 구간에서는 `layoutRemove`/`documentMutation` 중간 스냅샷을 억제하고, 호출부가 최종 상태를
 * 한 번만 push한다 (플랜 WU-0.3 — 1 커밋 = 1 Undo 스냅샷).
 */
const removeFramesAndPruneLongDoc = (manager: EditManager, targets: readonly { remove: () => void }[]): void => {
  beginMutationBatch();
  try {
    for (const target of targets) {
      target.remove();
    }
    (manager as EditManager & { pruneLockups?: () => boolean }).pruneLockups?.();
    manager.pruneOrphanedLongDocEntries();
  } finally {
    endMutationBatch();
  }
};

/**
 * 프레임 서브트리에서 `lockupId`를 재귀적으로 제거한다.
 *
 * 붙여넣은 프레임은 새 id로 배치되므로 원본 lockup 레지스트리와 alias되면 안 된다
 * (v1 정책: 붙여넣기는 미묶음).
 *
 * @param frame - 원본 프레임 데이터
 * @returns lockupId가 제거된 복제본
 * @throws 없음
 */
const stripLockupIds = (frame: FrameData): FrameData => {
  const next = { ...frame } as FrameData & { lockupId?: string };
  delete next.lockupId;
  if (Array.isArray(next.children)) {
    next.children = next.children.map(stripLockupIds);
  }
  return next;
};

/**
 * 클립보드 텍스트가 프레임 직렬화 데이터인지 판별한다.
 *
 * @param value - 검사할 값
 * @returns 프레임 데이터이면 true
 * @throws 없음 — 예외를 던지지 않는다.
 */
const isFrameData = (value: unknown): value is FrameData => {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Partial<FrameData>;
  return (
    frame.type === 'frame' &&
    typeof frame.left === 'number' &&
    typeof frame.top === 'number' &&
    typeof frame.width === 'number' &&
    typeof frame.height === 'number'
  );
};

/**
 * 프레임 배열과 참조 각주/미주 본문을 시스템 클립보드에 저장할 문자열로 직렬화한다.
 *
 * @param data - 직렬화할 프레임·노트 데이터
 * @returns 접두사가 포함된 JSON 문자열
 * @throws 없음 — 예외를 던지지 않는다.
 */
const serializeFrames = (data: FrameClipboardData): string =>
  `${FRAME_CLIPBOARD_PREFIX}${JSON.stringify(data)}`;

/**
 * 시스템 클립보드 문자열에서 프레임 배열과 노트 본문을 복원한다.
 *
 * @param text - 클립보드 문자열
 * @returns 복원된 프레임·노트 데이터, 프레임 데이터가 아니면 null
 * @throws 없음 — JSON 파싱에 실패하면 null을 반환한다.
 */
const parseFrameClipboard = (text: string): FrameClipboardData | null => {
  if (!text.startsWith(FRAME_CLIPBOARD_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(FRAME_CLIPBOARD_PREFIX.length));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const data = parsed as Partial<FrameClipboardData>;
    const frames = data.frames;
    if (!Array.isArray(frames) || frames.length === 0 || !frames.every(isFrameData)) return null;
    const notes = data.notes;
    return {
      frames,
      notes: {
        footnotes: Array.isArray(notes?.footnotes) ? notes.footnotes : [],
        endnotes: Array.isArray(notes?.endnotes) ? notes.endnotes : [],
      },
    };
  } catch {
    return null;
  }
};

/**
 * 텍스트를 시스템 클립보드에 기록한다.
 *
 * Clipboard API가 없는 환경에서는 임시 textarea로 폴백한다. `allowDomFallback`이
 * false면 포커스를 보존해야 하는 텍스트 편집 경로에서 임시 textarea를 만들지 않는다.
 *
 * @param text - 기록할 문자열
 * @param allowDomFallback - Clipboard API 실패 시 임시 textarea 폴백 허용 여부
 * @returns 완료 Promise
 * @throws 없음 — 클립보드 기록 실패는 무시한다.
 */
const writeClipboardText = async (text: string, allowDomFallback: boolean = true): Promise<void> => {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    if (!allowDomFallback) return;
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '-1000px';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    document.execCommand('copy');
    document.body.removeChild(helper);
  }
};

/**
 * 시스템 클립보드의 텍스트를 읽는다.
 *
 * @returns 클립보드 문자열, 권한이 없거나 읽기에 실패하면 null
 * @throws 없음 — 읽기 실패는 null로 처리한다.
 */
const readClipboardText = async (): Promise<string | null> => {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
};

/**
 * 텍스트 편집 중인 프레임의 textarea에 텍스트를 붙여넣는다.
 *
 * 엔진의 기존 paste 이벤트 핸들러를 재사용해 렌더·undo 파이프라인을 그대로 유지한다.
 * 합성 ClipboardEvent가 처리되지 않은 브라우저에서는 insertText로 폴백한다.
 *
 * @param textFrame - 현재 텍스트 편집 중인 프레임
 * @param text - 붙여넣을 텍스트
 * @returns 없음
 * @throws 없음 — textarea를 찾지 못하면 아무 동작도 하지 않는다.
 */
const pasteTextIntoTextFrame = (textFrame: LayoutTextFrameElement, text: string): void => {
  const textarea = textFrame.shadowRoot?.querySelector('textarea');
  if (!textarea) return;

  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/plain', text);
  const pasteEvent = new ClipboardEvent('paste', {
    clipboardData: dataTransfer,
    bubbles: true,
    cancelable: true,
  });
  textarea.dispatchEvent(pasteEvent);

  if (!pasteEvent.defaultPrevented) {
    textarea.focus({ preventScroll: true });
    document.execCommand('insertText', false, text);
  }
};

/**
 * LayoutEditor의 클립보드(copy/cut/paste)와 삭제 동작을 관리하는 훅.
 *
 * - copy: 텍스트 편집 중이면 선택 텍스트를, 아니면 선택 프레임을 시스템 클립보드와 내부 클립보드에 저장한다.
 * - cut: copy 후 DOM에서 제거하고 selection을 비운다.
 * - paste: 시스템 클립보드의 프레임 데이터를 우선 사용하고, 없으면 내부 클립보드로 폴백한다.
 *   텍스트 편집 중이면 시스템 클립보드의 텍스트를 커서 위치에 붙여넣는다.
 * - delete: `getTopLevelDragTargets()`로 최상위 요소만 추출해 `.remove()`로 제거.
 *
 * @param options - {@link UseEditorClipboardOptions}
 * @returns 클립보드/삭제 제어 인터페이스
 *
 * @example
 * ```tsx
 * const clipboard = useEditorClipboard({
 *   editManagerRef,
 *   syncPageDataFromElement,
 *   pushSnapshot,
 * });
 * clipboard.handleCopy(); // 선택 프레임 또는 편집 중 텍스트 복사
 * clipboard.handlePaste(); // 시스템/내부 클립보드에서 붙여넣기
 * ```
 */
export const useEditorClipboard = ({
  editManagerRef,
  syncPageDataFromElement,
  pushSnapshot,
}: UseEditorClipboardOptions): UseEditorClipboardResult => {
  const clipboardRef = React.useRef<FrameClipboardData | null>(null);
  const frameWriteRef = React.useRef<Promise<void> | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);

  const copyFramesToClipboard = React.useCallback(
    (manager: EditManager, targets: ReturnType<EditManager['getTopLevelDragTargets']>): void => {
      const frames = targets.map((frame) => frame.data);
      const notes = manager.collectReferencedNotes(frames);
      const data: FrameClipboardData = { frames, notes };
      clipboardRef.current = data;
      frameWriteRef.current = writeClipboardText(serializeFrames(data));
    },
    [],
  );

  /**
   * 선택된 프레임 또는 텍스트 편집 중인 선택 텍스트를 시스템 클립보드에 복사한다.
   *
   * @example
   * handleCopy(); // 프레임 3개 선택 → clipboardRef + 시스템 클립보드 저장
   * @returns {void}
   */
  const handleCopy = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager || manager.focusedNote) return;

    const textFrame = manager.focusedTextFrame;
    if (textFrame) {
      const controller = textFrame.editController;
      const selection = controller?.selection?.normalized();
      if (controller && selection) {
        const start = selection.start.textOffset;
        const end = selection.end.textOffset;
        if (start >= end) return;
        const selected = controller.getPlainText(start, end);
        if (selected.length > 0) void writeClipboardText(selected, false);
        return;
      }
      const textarea = textFrame.shadowRoot?.querySelector('textarea');
      if (!textarea || textarea.selectionStart === textarea.selectionEnd) return;
      const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
      if (textFrame.shadowRoot?.activeElement === textarea && document.execCommand('copy')) return;
      void writeClipboardText(selected, false);
      return;
    }

    const targets = manager.getTopLevelDragTargets();
    if (targets.length === 0) return;
    copyFramesToClipboard(manager, targets);
  }, [editManagerRef, copyFramesToClipboard]);

  /**
   * 선택된 프레임 또는 텍스트를 잘라내기한다 (복사 후 삭제).
   *
   * @example
   * handleCut(); // 3개 프레임 선택 → 클립보드 저장 후 DOM에서 제거
   * @returns {void}
   */
  const handleCut = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager || manager.focusedNote) return;

    const textFrame = manager.focusedTextFrame;
    if (textFrame) {
      const controller = textFrame.editController;
      const selection = controller?.selection?.normalized();
      if (!controller || !selection) return;
      const start = selection.start.textOffset;
      const end = selection.end.textOffset;
      if (start >= end) return;
      const cutText = controller.cutRange(start, end);
      if (cutText.length > 0) void writeClipboardText(cutText, false);
      return;
    }

    const targets = manager.getTopLevelDragTargets();
    if (targets.length === 0) return;
    copyFramesToClipboard(manager, targets);
    removeFramesAndPruneLongDoc(manager, targets);
    manager.clearLayoutSelection(false);
    syncPageDataFromElement();
    pushSnapshot();
  }, [editManagerRef, copyFramesToClipboard, syncPageDataFromElement, pushSnapshot]);

  /**
   * 시스템 클립보드의 프레임 데이터를 Place Gun에 장전하거나, 텍스트 편집 중이면 텍스트를 붙여넣는다.
   * 시스템 클립보드를 읽을 수 없으면 내부 클립보드로 폴백한다.
   *
   * @example
   * handlePaste(); // 다른 탭에서 복사한 프레임 JSON → Place Gun 장전
   * @returns {void}
   */
  const handlePaste = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager || manager.focusedNote) return;

    void (async (): Promise<void> => {
      if (frameWriteRef.current) await frameWriteRef.current;
      const clipboardText = await readClipboardText();
      if (manager.focusedNote) return;
      const textFrame = manager.focusedTextFrame;

      if (textFrame) {
        if (!clipboardText || parseFrameClipboard(clipboardText) !== null) return;
        pasteTextIntoTextFrame(textFrame, clipboardText);
        return;
      }

      const data = clipboardText === null
        ? clipboardRef.current
        : parseFrameClipboard(clipboardText);
      if (data === null || data.frames.length === 0) return;

      const remapped = remapNoteReferences(data.frames, data.notes.footnotes, data.notes.endnotes);

      const items: PlaceGunItem[] = remapped.frames.map((frameData) => {
        const normalized: FrameData = {
          ...stripLockupIds(frameData),
          id: undefined,
          left: 0,
          top: 0,
        };
        return {
          contentType: 'element',
          subType: 'element',
          title: '복사된 프레임',
          sourceId: 'clipboard',
          content: {
            uid: genUUID(),
            frameData: normalized,
            position: frameData.position ?? 'static',
          },
        };
      });

      manager.loadPlaceGun(items);
      manager.setPendingNoteEntries(remapped.footnotes, remapped.endnotes);
    })();
  }, [editManagerRef]);

  /**
   * 선택된 모든 레이아웃 요소를 삭제한다. 중첩 선택을 고려해
   * `getTopLevelDragTargets()`로 최상위 요소만 추출해 `.remove()`로 제거하고
   * `syncPageDataFromElement()`로 state를 동기화한다.
   *
   * @example
   * handleDeleteSelectedLayouts(); // 3개 프레임 선택 → confirm → 3개 프레임 DOM에서 제거
   * @returns {void}
   * @throws {never} layoutPageRef가 연결되지 않은 경우 에러를 던지지 않고 조기 반환
   */
  const handleDeleteSelectedLayouts = React.useCallback((): void => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const targets = manager.getTopLevelDragTargets();
    if (targets.length === 0) {
      setDeleteConfirmOpen(false);
      return;
    }
    // 프레임 제거로 참조 토큰이 유실된 고아 장문 레지스트리(footnotes/endnotes/
    // indexMarkers/textAnchors/crossReferences)를 같은 사용자 액션에서 정리한다.
    removeFramesAndPruneLongDoc(manager, targets);
    syncPageDataFromElement();
    pushSnapshot();
    setDeleteConfirmOpen(false);
  }, [editManagerRef, syncPageDataFromElement, pushSnapshot]);

  return {
    handleCopy,
    handleCut,
    handlePaste,
    handleDeleteSelectedLayouts,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
  };
};
