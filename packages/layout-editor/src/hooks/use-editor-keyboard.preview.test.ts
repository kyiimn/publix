import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderHook, act } from '@testing-library/react';
import { useEditorKeyboard } from './use-editor-keyboard';
import type { EditManager } from 'layout-element/react';

const makeBaseOptions = (overrides: Partial<Parameters<typeof useEditorKeyboard>[0]> = {}): Parameters<typeof useEditorKeyboard>[0] => ({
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

describe('useEditorKeyboard — preview mode (W)', () => {
  it('invokes onTogglePreviewMode when W is pressed in normal editing context', () => {
    const onTogglePreviewMode = vi.fn();
    renderHook(
      () => useEditorKeyboard(makeBaseOptions({ onTogglePreviewMode })),
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
    });
    expect(onTogglePreviewMode).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', bubbles: true, cancelable: true }));
    });
    expect(onTogglePreviewMode).toHaveBeenCalledTimes(2);
  });

  it('ignores W when focused in text editing, input element, viewer mode, Shift+W, or defaultPrevented', () => {
    const onTogglePreviewMode = vi.fn();
    const editManagerRef = { current: { focusedTextFrame: {} } as unknown as EditManager };

    const { rerender } = renderHook(
      (props: { inText: boolean; isViewer: boolean }) =>
        useEditorKeyboard(
          makeBaseOptions({
            editManagerRef: props.inText ? editManagerRef : { current: null },
            isViewer: props.isViewer,
            onTogglePreviewMode,
          }),
        ),
      {
        initialProps: { inText: true, isViewer: false },
      },
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
    });
    expect(onTogglePreviewMode).not.toHaveBeenCalled();

    rerender({ inText: false, isViewer: true });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
    });
    expect(onTogglePreviewMode).not.toHaveBeenCalled();

    rerender({ inText: false, isViewer: false });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(onTogglePreviewMode).not.toHaveBeenCalled();

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
    });
    document.body.removeChild(input);
    expect(onTogglePreviewMode).not.toHaveBeenCalled();

    act(() => {
      const prevented = new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true });
      prevented.preventDefault();
      window.dispatchEvent(prevented);
    });
    expect(onTogglePreviewMode).not.toHaveBeenCalled();
  });
});
