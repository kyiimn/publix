import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useEditorKeyboard } from './use-editor-keyboard';

type Options = Parameters<typeof useEditorKeyboard>[0];

const makeOptions = (overrides: Partial<Options>): Options => ({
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

const press = (init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

afterEach(cleanup);

describe('useEditorKeyboard — sidebar toggle (Ctrl+\\)', () => {
  it('toggles on Ctrl or Cmd, and on the Korean layout key', () => {
    const onToggleSidebar = vi.fn();
    renderHook(() => useEditorKeyboard(makeOptions({ onToggleSidebar })));
    expect(press({ key: '\\', ctrlKey: true }).defaultPrevented).toBe(true);
    press({ key: '\\', metaKey: true });
    press({ key: '₩', code: 'Backslash', ctrlKey: true });
    expect(onToggleSidebar).toHaveBeenCalledTimes(3);
  });

  it('works while a panel input has focus', () => {
    const onToggleSidebar = vi.fn();
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    renderHook(() => useEditorKeyboard(makeOptions({ onToggleSidebar })));
    press({ key: '\\', ctrlKey: true }, input);
    input.remove();
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it('ignores other modifiers, key repeat, and viewer mode', () => {
    const onToggleSidebar = vi.fn();
    const { rerender } = renderHook(
      ({ isViewer }) => useEditorKeyboard(makeOptions({ onToggleSidebar, isViewer })),
      { initialProps: { isViewer: false } },
    );
    press({ key: '\\' });
    press({ key: '\\', ctrlKey: true, altKey: true });
    press({ key: '|', code: 'Backslash', ctrlKey: true, shiftKey: true });
    press({ key: '\\', ctrlKey: true, repeat: true });
    rerender({ isViewer: true });
    press({ key: '\\', ctrlKey: true });
    expect(onToggleSidebar).not.toHaveBeenCalled();
  });
});
