import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PanelRegistration } from '../panel/panel-registry';
import { EditorSidebar } from './editor-sidebar';

const STORAGE_KEY = 'publix.layout-editor.sidebar-width';

const PANELS: readonly PanelRegistration[] = [
  { key: 'alpha', label: '알파', component: () => <p>알파 본문</p> },
  { key: 'beta', label: '베타', component: () => <p>베타 본문</p> },
];

const Harness = ({ initialOpen = true }: { initialOpen?: boolean }): React.ReactElement => {
  const [open, setOpen] = React.useState(initialOpen);
  return <EditorSidebar panels={PANELS} open={open} onOpenChange={setOpen} />;
};

const content = (): HTMLElement => {
  const id = screen.getByRole('separator').getAttribute('aria-controls');
  const element = id === null ? null : document.getElementById(id);
  if (!element) throw new Error('aria-controls 대상이 없다');
  return element;
};

/** 테스트 환경의 Node는 `localStorage`를 제공하지 않으므로 메모리 저장소를 주입한다. */
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string): string | null => store.get(key) ?? null,
    setItem: (key: string, value: string): void => { store.set(key, value); },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('EditorSidebar', () => {
  it('replaces the content with the icon rail when collapsed, moving focus', () => {
    render(<Harness />);
    expect(screen.queryByRole('navigation', { name: '사이드바 패널' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '사이드바 접기' }));
    expect(content().style.width).toBe('0px');
    expect(content().hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('button', { name: '알파 패널 열기' }).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('button', { name: '베타 패널 열기' }).hasAttribute('aria-current')).toBe(false);
    const expand = screen.getByRole('button', { name: '사이드바 펼치기' });
    expect(document.activeElement).toBe(expand);
    fireEvent.click(expand);
    expect(content().style.width).toBe('400px');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '사이드바 접기' }));
  });

  it('opens the chosen panel from the rail', () => {
    render(<Harness initialOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: '베타 패널 열기' }));
    expect(content().hasAttribute('inert')).toBe(false);
    expect(screen.getByText('베타 본문')).toBeTruthy();
    expect(screen.queryByText('알파 본문')).toBeNull();
  });

  it('stores the committed width and restores it on the next mount', () => {
    const { unmount } = render(<Harness />);
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('408');
    unmount();
    render(<Harness />);
    expect(content().style.width).toBe('408px');
  });

  it.each([['9999', '560px'], ['1', '320px'], ['abc', '400px'], ['400abc', '400px']])('sanitizes stored width %s to %s', (stored, expected) => {
    window.localStorage.setItem(STORAGE_KEY, stored);
    render(<Harness />);
    expect(content().style.width).toBe(expected);
  });

  it('still renders when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: (): never => { throw new Error('blocked'); },
      setItem: (): never => { throw new Error('blocked'); },
    });
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
    expect(content().style.width).toBe('408px');
  });
});
