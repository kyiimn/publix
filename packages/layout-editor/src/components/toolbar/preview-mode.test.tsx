import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LayoutEditor } from '../layout-editor';
import { ColorRegistry, FontLoader, LayoutDocumentElement } from 'layout-element';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { UnitProvider } from '../../contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

const makeDoc = (): DocumentData => ({
  width: 200,
  height: 300,
  columns: 2,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  pages: [
    {
      id: 'p1',
      pageNumber: 1,
      width: 200,
      height: 300,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    },
  ],
});

const stubResources = (): void => {
  const fl = FontLoader.getInstance();
  vi.spyOn(fl, 'ready', 'get').mockReturnValue(true);
  vi.spyOn(fl, 'init').mockResolvedValue([]);
  vi.spyOn(fl, 'getParsedFont').mockReturnValue(null);
  vi.spyOn(fl, 'getFontFamily').mockReturnValue('sans-serif');
  const cr = ColorRegistry.getInstance();
  vi.spyOn(cr, 'ready', 'get').mockReturnValue(true);
  vi.spyOn(cr, 'init').mockResolvedValue([]);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  globalThis.IntersectionObserver = class {
    readonly root = null;
    readonly rootMargin = '';
    readonly thresholds: ReadonlyArray<number> = [];
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
    takeRecords = (): IntersectionObserverEntry[] => [];
  } as unknown as typeof IntersectionObserver;

  globalThis.ResizeObserver = class {
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
  } as unknown as typeof ResizeObserver;

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600));
  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

describe('LayoutEditor — preview mode (W) snapshot, restore & auto-exit', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('snapshots and restores (true, false, true) under React.StrictMode and exits on manual ruler toggle', async () => {
    const { container } = render(
      <React.StrictMode>
        <UnitProvider companyUid="test-company">
          <LayoutEditor
            initialPageData={makeDoc()}
            initialEditorMetadata={{
              showPlaceholderBorders: true,
              showRulers: false,
              showThreadConnectors: true,
            }}
            webMcpEnabled={false}
          />
        </UnitProvider>
      </React.StrictMode>,
    );

    const docEl = await waitFor(() => {
      const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
      expect(el?.editManager).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    const manager = docEl.editManager!;

    const previewBtn = screen.getByLabelText('미리보기 모드');
    expect(previewBtn.getAttribute('aria-pressed')).toBe('false');
    expect(manager.showPlaceholderBorders).toBe(true);
    expect(manager.showThreadConnectors).toBe(true);
    expect(screen.getByLabelText('눈금자 표시').getAttribute('aria-pressed')).toBe('false');

    // Enter preview mode via W key
    fireEvent.keyDown(window, { key: 'w' });
    await waitFor(() => {
      expect(previewBtn.getAttribute('aria-pressed')).toBe('true');
      expect(manager.showPlaceholderBorders).toBe(false);
      expect(manager.showThreadConnectors).toBe(false);
      expect(screen.getByLabelText('눈금자 표시').getAttribute('aria-pressed')).toBe('false');
    });

    // Exit preview mode via W key -> must restore exact snapshot (true, false, true), NOT (true, true, true)!
    fireEvent.keyDown(window, { key: 'W' });
    await waitFor(() => {
      expect(previewBtn.getAttribute('aria-pressed')).toBe('false');
      expect(manager.showPlaceholderBorders).toBe(true);
      expect(manager.showThreadConnectors).toBe(true);
      expect(screen.getByLabelText('눈금자 표시').getAttribute('aria-pressed')).toBe('false');
    });

    // Re-enter preview mode via toolbar button, then manually enable rulers -> preview mode auto-exits
    fireEvent.click(previewBtn);
    await waitFor(() => {
      expect(previewBtn.getAttribute('aria-pressed')).toBe('true');
    });
    fireEvent.click(screen.getByLabelText('눈금자 표시'));
    await waitFor(() => {
      expect(screen.getByLabelText('눈금자 표시').getAttribute('aria-pressed')).toBe('true');
      expect(previewBtn.getAttribute('aria-pressed')).toBe('false');
    });
  });
});
