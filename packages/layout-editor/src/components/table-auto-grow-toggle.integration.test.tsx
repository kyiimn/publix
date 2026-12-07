import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { LayoutEditor } from './layout-editor';
import {
  ColorRegistry,
  FontLoader,
  LayoutDocumentElement,
  LayoutTableElement,
  LayoutTableCellElement,
} from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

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

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, 400, 600),
  );
  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

const makeTableDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 4,
  gap: 10,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  pages: [
    {
      id: 'p1',
      width: 210,
      height: 297,
      paddingLeft: 10,
      paddingRight: 10,
      paddingTop: 10,
      paddingBottom: 10,
      columns: 4,
      gap: 10,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [
        {
          id: 'outer-frame',
          type: 'frame',
          left: 10,
          top: 10,
          width: 100,
          height: 80,
          position: 'absolute',
          children: {
            type: 'table',
            colWidths: [50, 50],
            children: [
              {
                type: 'tr',
                height: 20,
                children: [
                  {
                    type: 'td',
                    children: [
                      {
                        id: 'cell-a-frame',
                        type: 'frame',
                        left: 0,
                        top: 0,
                        width: 1,
                        height: 1,
                        position: 'static',
                        children: { type: 'text-frame', content: 'A1' },
                      },
                    ],
                  },
                  {
                    type: 'td',
                    children: [
                      {
                        id: 'cell-b-frame',
                        type: 'frame',
                        left: 0,
                        top: 0,
                        width: 1,
                        height: 1,
                        position: 'static',
                        children: { type: 'text-frame', content: 'A2' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
});

describe('LayoutEditor table auto-grow toggle integration', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('toggles 행 자동 확장 on, off, and back on when a cell is selected', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeTableDoc()} />
      </UnitProvider>,
    );

    const docEl = await waitFor(() => {
      const el = container.querySelector('x-layout-document') as LayoutDocumentElement | null;
      if (!el?.editManager) throw new Error('not ready');
      return el;
    });

    const tableEl = await waitFor(() => {
      const t = docEl.querySelector('x-layout-table') as LayoutTableElement | null;
      if (!t?.keyboardController) throw new Error('table not ready');
      return t;
    });

    const firstTd = tableEl.querySelector('x-layout-td') as LayoutTableCellElement;
    act(() => {
      tableEl.keyboardController!.selectCell(firstTd);
    });

    // 표 리본 탭으로 전환
    const tableTab = screen.getByRole('tab', { name: '표' });
    fireEvent.click(tableTab);

    const autoGrowBtn = await waitFor(() => screen.getByRole('button', { name: '행 자동 확장' }));
    expect(autoGrowBtn.getAttribute('aria-pressed')).toBe('false');

    // 1. 켜기
    fireEvent.click(autoGrowBtn);
    await waitFor(() => {
      expect(autoGrowBtn.getAttribute('aria-pressed')).toBe('true');
    });
    expect(tableEl.data.children?.[0]?.heightMode).toBe('at-least');

    // 2. 끄기
    fireEvent.click(autoGrowBtn);
    await waitFor(() => {
      expect(autoGrowBtn.getAttribute('aria-pressed')).toBe('false');
    });
    expect(tableEl.data.children?.[0]?.heightMode).toBeUndefined();

    // 3. 다시 켜기
    fireEvent.click(autoGrowBtn);
    await waitFor(() => {
      expect(autoGrowBtn.getAttribute('aria-pressed')).toBe('true');
    });
    expect(tableEl.data.children?.[0]?.heightMode).toBe('at-least');
  });
});
