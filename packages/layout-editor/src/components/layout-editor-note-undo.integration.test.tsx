import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LayoutEditor } from './layout-editor';
import { ColorRegistry, FontLoader, LayoutDocumentElement, LayoutTextFrameElement } from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

const makeDoc = (): DocumentData => ({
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

const renderShell = (): ReturnType<typeof render> =>
  render(
    <UnitProvider companyUid="test-company">
      <LayoutEditor
        initialPageData={makeDoc()}
        initialEditorMetadata={{ toolbarMode: 'text-edit' }}
        webMcpEnabled={false}
      />
    </UnitProvider>,
  );

const waitForManager = async (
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

const noteContent = (docEl: LayoutDocumentElement): string => {
  const note = (docEl.data as DocumentData).footnotes?.[0];
  if (note === undefined) return '';
  return Array.isArray(note.content) ? note.content.map((item) => (typeof item === 'string' ? item : item.content)).join('') : note.content;
};

describe('LayoutEditor — 각주 편집 중 문서 Undo (7127ce1e 회귀)', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('각주 textarea에서 Ctrl+Z가 native undo 대신 문서 undo를 실행한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    const tfEl = docEl.querySelector('#tf1') as LayoutTextFrameElement;
    manager.textEditMode = true;
    tfEl.renderMode = 'dom';
    tfEl.flushRender?.();
    manager.focusNote('fn-1', 0, tfEl);
    const session = manager.noteEditSession;
    expect(session).not.toBeNull();
    const textarea = tfEl.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea[data-footnote-edit]');
    expect(textarea).toBeTruthy();

    if (!textarea) throw new Error('note textarea not found');
    textarea.value = `X${textarea.value}`;
    textarea.setSelectionRange(1, 1);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => {
      expect(noteContent(docEl)).toContain('X');
    });

    // 각주 textarea는 editable target이지만 focusedNote가 있으면 문서 undo가 우선한다.
    fireEvent.keyDown(textarea, { key: 'z', ctrlKey: true });

    await waitFor(() => {
      expect(noteContent(docEl)).not.toContain('X');
    });
    // 세션은 유지되고 undo된 본문으로 재동기된다.
    expect(manager.focusedNote?.footnoteId).toBe('fn-1');
    expect(noteContent(docEl)).toContain('기존 각주');

    // Ctrl+Y redo도 각주 textarea에서 문서 redo로 동작하며 세션을 유지한다.
    fireEvent.keyDown(textarea, { key: 'y', ctrlKey: true });
    await waitFor(() => {
      expect(noteContent(docEl)).toContain('X');
    });
    expect(manager.focusedNote?.footnoteId).toBe('fn-1');
  }, 30000);
});
