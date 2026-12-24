import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PaneSash } from '@publix/ui';

/**
 * PaneSash 상호작용 테스트. `packages/ui`에는 DOM 테스트 의존성이 없어 소비 패키지에서 검증한다.
 *
 * @file src/components/pane/pane-sash.test.tsx
 */

beforeAll(() => {
  // jsdom에는 포인터 캡처가 없다.
  Element.prototype.setPointerCapture = (): void => undefined;
});
afterEach(cleanup);

type HarnessProps = {
  paneSide?: 'left' | 'right';
  initialOpen?: boolean;
  onCommit?: (width: number) => void;
  onOpen?: (open: boolean) => void;
  onDraggingChange?: (dragging: boolean) => void;
  collapsedValueText?: string;
};

const Harness = ({
  paneSide = 'right',
  initialOpen = true,
  onCommit,
  onOpen,
  onDraggingChange,
  collapsedValueText,
}: HarnessProps): React.ReactElement => {
  const [width, setWidth] = React.useState(400);
  const [open, setOpen] = React.useState(initialOpen);
  return (
    <PaneSash
      paneSide={paneSide}
      width={width}
      minWidth={320}
      maxWidth={560}
      defaultWidth={400}
      collapseWidth={200}
      open={open}
      onWidthChange={setWidth}
      {...(onCommit && { onWidthCommit: onCommit })}
      {...(onDraggingChange && { onDraggingChange })}
      {...(collapsedValueText !== undefined && { collapsedValueText })}
      onOpenChange={(next) => { onOpen?.(next); setOpen(next); }}
      aria-label="너비 조절"
    />
  );
};

const sash = (): HTMLElement => screen.getByRole('separator');
const text = (): string | null => sash().getAttribute('aria-valuetext');
const down = (x: number): void => { fireEvent.pointerDown(sash(), { button: 0, pointerId: 1, clientX: x }); };
const move = (x: number): void => { fireEvent.pointerMove(sash(), { pointerId: 1, clientX: x }); };
const up = (): void => { fireEvent.pointerUp(sash(), { pointerId: 1 }); };

describe('PaneSash', () => {
  it('moves by the pointer delta, regardless of where the sash was grabbed', () => {
    render(<Harness />);
    down(1003); move(983);
    expect(text()).toBe('420px');
    move(1053);
    expect(text()).toBe('350px');
  });

  it('inverts the direction for a left pane', () => {
    render(<Harness paneSide="left" />);
    down(400); move(440);
    expect(text()).toBe('440px');
  });

  it('clamps to the limits and commits once on release', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(700); move(500);
    expect(onCommit).not.toHaveBeenCalled();
    up();
    expect(onCommit.mock.calls).toEqual([[560]]);
  });

  it('ignores movement below the drag threshold', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(998); up();
    expect(text()).toBe('400px');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('collapses past the threshold, reopens in the same drag, and requests each change once', () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    down(1000); move(1150);
    expect(text()).toBe('320px');
    move(1201); move(1250);
    expect(text()).toBe('접힘');
    move(1100);
    expect(text()).toBe('320px');
    expect(onOpen.mock.calls).toEqual([[false], [true]]);
  });

  it('keeps the pre-drag width when released collapsed', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(1150); move(1300); up();
    expect(text()).toBe('접힘');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(sash(), { key: 'Enter' });
    expect(text()).toBe('400px');
  });

  it.each([
    ['Escape', (): void => { fireEvent.keyDown(document.body, { key: 'Escape' }); }],
    ['pointercancel', (): void => { fireEvent.pointerCancel(sash(), { pointerId: 1 }); }],
  ])('restores width and open state on %s', (_name, cancel) => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(1300);
    expect(text()).toBe('접힘');
    cancel();
    expect(text()).toBe('400px');
    move(900); up();
    expect(text()).toBe('400px');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('does not leak Escape or arrow keys to the editor window shortcuts', () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    render(<Harness />);
    fireEvent.keyDown(sash(), { key: 'ArrowLeft' });
    down(1000);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    window.removeEventListener('keydown', onWindowKey);
    expect(onWindowKey).not.toHaveBeenCalled();
  });

  it('resets to the default width on double click', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    fireEvent.keyDown(sash(), { key: 'End' });
    fireEvent.doubleClick(sash());
    expect(text()).toBe('400px');
    expect(onCommit).toHaveBeenLastCalledWith(400);
  });

  it('supports arrow, Shift+arrow, Home, End and Enter', () => {
    render(<Harness />);
    fireEvent.keyDown(sash(), { key: 'ArrowLeft' });
    expect(text()).toBe('408px');
    fireEvent.keyDown(sash(), { key: 'ArrowRight', shiftKey: true });
    expect(text()).toBe('376px');
    fireEvent.keyDown(sash(), { key: 'Home' });
    expect(text()).toBe('320px');
    fireEvent.keyDown(sash(), { key: 'End' });
    expect(text()).toBe('560px');
    fireEvent.keyDown(sash(), { key: 'Enter' });
    expect(text()).toBe('접힘');
  });

  it('is a button so the engine Tab capture lets focus leave it', () => {
    render(<Harness />);
    expect(sash()).toBeInstanceOf(HTMLButtonElement);
  });

  it('activates data-dragging and onDraggingChange only past the drag threshold', () => {
    const onDraggingChange = vi.fn();
    render(<Harness onDraggingChange={onDraggingChange} />);
    down(1000);
    expect(sash().hasAttribute('data-dragging')).toBe(false);
    expect(onDraggingChange).not.toHaveBeenCalled();
    move(998);
    expect(sash().hasAttribute('data-dragging')).toBe(false);
    expect(onDraggingChange).not.toHaveBeenCalled();
    move(997);
    expect(sash().hasAttribute('data-dragging')).toBe(true);
    expect(onDraggingChange.mock.calls).toEqual([[true]]);
    up();
    expect(sash().hasAttribute('data-dragging')).toBe(false);
    expect(onDraggingChange.mock.calls).toEqual([[true], [false]]);
  });

  it('ignores pointerup and pointercancel from a different pointerId', () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    down(1000); move(950);
    fireEvent.pointerUp(sash(), { pointerId: 99 });
    fireEvent.pointerCancel(sash(), { pointerId: 99 });
    expect(onCommit).not.toHaveBeenCalled();
    move(920);
    expect(text()).toBe('480px');
    up();
    expect(onCommit.mock.calls).toEqual([[480]]);
  });

  it('drags open from a collapsed state and commits the new width on release', () => {
    const onCommit = vi.fn();
    render(<Harness initialOpen={false} onCommit={onCommit} />);
    expect(sash().getAttribute('aria-valuenow')).toBe('0');
    down(1000); move(750);
    expect(text()).toBe('320px');
    expect(sash().getAttribute('aria-valuenow')).toBe('320');
    up();
    expect(onCommit.mock.calls).toEqual([[320]]);
  });

  it('opens and resets to default width on double click while collapsed', () => {
    const onCommit = vi.fn();
    const onOpen = vi.fn();
    render(<Harness initialOpen={false} onCommit={onCommit} onOpen={onOpen} />);
    fireEvent.doubleClick(sash());
    expect(text()).toBe('400px');
    expect(onOpen).toHaveBeenCalledWith(true);
    expect(onCommit).toHaveBeenLastCalledWith(400);
  });

  it('exposes ARIA range values, custom collapsedValueText, and pane-side highlight alignment', () => {
    const { rerender } = render(<Harness paneSide="right" initialOpen={false} collapsedValueText="Collapsed" />);
    expect(sash().getAttribute('aria-valuemin')).toBe('0');
    expect(sash().getAttribute('aria-valuemax')).toBe('560');
    expect(sash().getAttribute('aria-valuenow')).toBe('0');
    expect(text()).toBe('Collapsed');
    expect(sash().className).toContain('after:left-0');
    rerender(<Harness paneSide="left" initialOpen={false} collapsedValueText="Collapsed" />);
    expect(sash().className).toContain('after:right-0');
  });
});
