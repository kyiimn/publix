import * as React from 'react';
import { vi, expect } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { LayoutEditor } from './layout-editor';
import { ColorRegistry, FontLoader, LayoutDocumentElement } from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

export const makeFootnoteDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  footnotes: [{ id: 'fn-1', content: '기존 각주' }],
  pages: [
    {
      id: 'p1',
      pageNumber: 1,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [
        {
          type: 'frame',
          id: 'f1',
          position: 'absolute',
          left: 15,
          top: 15,
          width: 120,
          height: 60,
          children: {
            type: 'text-frame',
            id: 'tf1',
            content: ['본문 문단', { content: '1', footnoteId: 'fn-1' }],
          },
        },
      ],
    },
  ],
});

export const stubNoteIntegrationResources = (): void => {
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

export const renderNoteEditorShell = (doc: DocumentData = makeFootnoteDoc()): ReturnType<typeof render> =>
  render(
    <UnitProvider companyUid="test-company">
      <LayoutEditor
        initialPageData={doc}
        initialEditorMetadata={{ toolbarMode: 'text-edit' }}
        webMcpEnabled={false}
      />
    </UnitProvider>,
  );

export const waitForEditorManager = async (
  container: HTMLElement,
): Promise<{ docEl: LayoutDocumentElement; manager: NonNullable<LayoutDocumentElement['editManager']> }> => {
  const docEl = await waitFor(() => {
    const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
    expect(el?.editManager).toBeTruthy();
    if (el === null) throw new Error('x-layout-document not found');
    return el;
  }, { timeout: 15000 });
  const manager = docEl.editManager;
  if (!manager) throw new Error('editManager not found');
  return { docEl, manager };
};
