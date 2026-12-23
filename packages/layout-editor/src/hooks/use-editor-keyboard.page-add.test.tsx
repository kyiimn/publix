import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEditorKeyboard } from './use-editor-keyboard';
import { FeaturesProvider } from '../components/features/features-context';
import { resolveFeatures } from '../components/features/features';

const makeBaseOptions = (
  overrides: Partial<Parameters<typeof useEditorKeyboard>[0]> = {},
): Parameters<typeof useEditorKeyboard>[0] => ({
  editManagerRef: { current: null },
  selectedLayoutsRef: { current: [] },
  setToolbarMode: vi.fn(),
  setCtrlPressed: vi.fn(),
  displayZoomPercentRef: { current: 100 },
  setCustomZoom: vi.fn(),
  setZoomMode: vi.fn(),
  handleCopy: vi.fn(),
  handleCut: vi.fn(),
  handlePaste: vi.fn(),
  handleZIndexOrderChange: vi.fn(),
  setDeleteConfirmOpen: vi.fn(),
  deleteConfirmOpen: false,
  ...overrides,
});

describe('useEditorKeyboard — 퀵 페이지 추가 (Shift+Ctrl/Cmd+P)', () => {
  it('Shift+Ctrl+P에서 onQuickAddPage를 호출하고 preventDefault한다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })));

    const event = new KeyboardEvent('keydown', {
      key: 'P',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(onQuickAddPage).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Shift+Cmd+P(metaKey)에서도 동작한다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })));

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onQuickAddPage).toHaveBeenCalledTimes(1);
  });

  it('뷰어 모드에서는 무시한다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() =>
      useEditorKeyboard(makeBaseOptions({ onQuickAddPage, isViewer: true })),
    );

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('입력 포커스 상태에서는 무시한다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })));

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    document.body.removeChild(input);
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('Alt 조합에서는 발동하지 않는다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })));

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('features.pages가 false면 무시한다', () => {
    const onQuickAddPage = vi.fn();
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <FeaturesProvider features={resolveFeatures({ pages: false })}>
        {children}
      </FeaturesProvider>
    );
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })), { wrapper });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('textarea/select/contentEditable 포커스 상태에서는 무시한다', () => {
    const onQuickAddPage = vi.fn();
    renderHook(() => useEditorKeyboard(makeBaseOptions({ onQuickAddPage })));

    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    editable.tabIndex = 0;
    // jsdom은 contentEditable 속성에서 isContentEditable을 계산하지 않으므로 명시 정의한다.
    Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
    for (const el of [textarea, select, editable]) {
      document.body.appendChild(el);
      el.focus();
      act(() => {
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'P',
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      document.body.removeChild(el);
    }
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('텍스트 프레임 또는 각주 편집 중(focusedTextFrame/focusedNote)에는 무시한다', () => {
    const onQuickAddPage = vi.fn();
    const { rerender } = renderHook(
      ({ focusedTextFrame, focusedNote }: { focusedTextFrame: object | null; focusedNote: object | null }) =>
        useEditorKeyboard(
          makeBaseOptions({
            onQuickAddPage,
            editManagerRef: {
              current: { focusedTextFrame, focusedNote } as unknown as Parameters<
                typeof useEditorKeyboard
              >[0]['editManagerRef']['current'],
            },
          }),
        ),
      { initialProps: { focusedTextFrame: {} as object | null, focusedNote: null as object | null } },
    );

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(onQuickAddPage).not.toHaveBeenCalled();

    rerender({ focusedTextFrame: null, focusedNote: {} });
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });
});
