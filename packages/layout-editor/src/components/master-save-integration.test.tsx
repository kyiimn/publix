import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { LayoutEditor, type LayoutEditorHandle } from './layout-editor';
import {
  ColorRegistry,
  FontLoader,
  LayoutDocumentElement,
} from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import type { DocumentData } from 'layout-element/react';

const absFrame = (id: string, left: number, top: number, width: number, height: number) => ({
  type: 'frame' as const,
  id,
  left,
  top,
  width,
  height,
  position: 'absolute' as const,
});

const makeDocWithMaster = (): DocumentData => ({
  width: 200,
  height: 300,
  columns: 4,
  gap: 10,
  pageStart: 'left',
  spreadPages: 1,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  masters: [{
    id: 'm1',
    prefix: 'A',
    name: '기본 마스터',
    pages: [{
      id: 'm1-slot-0',
      width: 200,
      height: 300,
      paddingLeft: 10,
      paddingRight: 10,
      paddingTop: 10,
      paddingBottom: 10,
      columns: 4,
      gap: 10,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [absFrame('master-frame-1', 20, 20, 40, 20)],
    }],
  }],
  pages: [{
    id: 'p1',
    masterId: 'm1',
    width: 200,
    height: 300,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 10,
    paddingBottom: 10,
    columns: 4,
    gap: 10,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
    children: [absFrame('doc-frame-1', 50, 80, 60, 30)],
  }],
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

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style?.width === '100mm') {
      return new DOMRect(0, 0, 200, 10);
    }
    return new DOMRect(0, 0, 400, 600);
  });

  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

const waitForEl = async <T extends Element>(root: ParentNode, selector: string): Promise<T> =>
  waitFor(() => {
    const el = root.querySelector<T>(selector);
    expect(el).toBeTruthy();
    return el!;
  }, { timeout: 15000 });

describe('LayoutEditor master editing & save integration', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('preserves master editing view and prevents document pages from overwriting master when initialPageData updates on save', async () => {
    const editorRef = React.createRef<LayoutEditorHandle>();
    const initialDoc = makeDocWithMaster();

    const { container, rerender } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor
          ref={editorRef}
          initialPageData={initialDoc}
          webMcpEnabled={false}
          defaultSidebarTab="pages"
        />
      </UnitProvider>,
    );

    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    await waitForEl(docEl, '#doc-frame-1');

    // 페이지 패널에서 마스터 항목을 더블클릭하여 마스터 편집 모드 진입
    const masterItem = await waitFor(
      () => screen.getByTitle('더블클릭: 마스터 편집, 드래그: 페이지에 적용'),
      { timeout: 10000 },
    );
    await act(async () => {
      fireEvent.doubleClick(masterItem);
    });

    // 마스터 편집 뷰: 마스터 프레임만 캔버스에 존재하고, 일반 문서 프레임은 없어야 함
    await waitForEl(docEl, '#master-frame-1');
    expect(docEl.querySelector('#doc-frame-1')).toBeNull();

    // 1차 저장 시뮬레이션 (호스트가 getPageData() 호출 후 서버 응답으로 initialPageData를 새 객체로 갱신)
    let firstSaved: DocumentData | null = null;
    await act(async () => {
      firstSaved = editorRef.current?.getPageData() ?? null;
    });
    expect(firstSaved).not.toBeNull();
    const serverResponseDoc = structuredClone(firstSaved!);

    await act(async () => {
      rerender(
        <UnitProvider companyUid="test-company">
          <LayoutEditor
            ref={editorRef}
            initialPageData={serverResponseDoc}
            webMcpEnabled={false}
            defaultSidebarTab="pages"
          />
        </UnitProvider>,
      );
    });

    // 저장 응답으로 initialPageData가 재주입되어도 마스터 편집 뷰가 유지되어야 함
    await waitForEl(docEl, '#master-frame-1');
    expect(docEl.querySelector('#doc-frame-1')).toBeNull();
    expect(screen.getByText('마스터 편집 종료')).toBeTruthy();

    // 2차 저장 시뮬레이션 및 마스터 편집 종료 후에도 마스터와 실제 페이지 내용이 각각 보존되어야 함
    let secondSaved: DocumentData | null = null;
    await act(async () => {
      secondSaved = editorRef.current?.getPageData() ?? null;
    });
    expect(secondSaved).not.toBeNull();
    expect(secondSaved!.masters?.[0]?.pages?.[0]?.children?.map((c) => c.id)).toEqual(['master-frame-1']);
    expect(secondSaved!.pages?.[0]?.children?.map((c) => c.id)).toEqual(['doc-frame-1']);

    await act(async () => {
      fireEvent.click(screen.getByText('마스터 편집 종료'));
    });

    await waitForEl(docEl, '#doc-frame-1');
    const afterExit = editorRef.current?.getPageData();
    expect(afterExit?.masters?.[0]?.pages?.[0]?.children?.map((c) => c.id)).toEqual(['master-frame-1']);
    expect(afterExit?.pages?.[0]?.children?.map((c) => c.id)).toEqual(['doc-frame-1']);
  });

  it('falls back to document editing mode when updated initialPageData no longer contains the active master', async () => {
    const editorRef = React.createRef<LayoutEditorHandle>();
    const initialDoc = makeDocWithMaster();

    const { container, rerender } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor
          ref={editorRef}
          initialPageData={initialDoc}
          webMcpEnabled={false}
          defaultSidebarTab="pages"
        />
      </UnitProvider>,
    );

    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    await waitForEl(docEl, '#doc-frame-1');

    const masterItem = await waitFor(
      () => screen.getByTitle('더블클릭: 마스터 편집, 드래그: 페이지에 적용'),
      { timeout: 10000 },
    );
    await act(async () => {
      fireEvent.doubleClick(masterItem);
    });
    await waitForEl(docEl, '#master-frame-1');

    // 편집 중이던 마스터가 제거된 새 문서로 initialPageData가 교체된 경우
    const docWithoutMaster: DocumentData = {
      ...structuredClone(initialDoc),
      masters: [],
      pages: (initialDoc.pages ?? []).map(({ masterId: _mid, ...rest }) => rest),
    };

    await act(async () => {
      rerender(
        <UnitProvider companyUid="test-company">
          <LayoutEditor
            ref={editorRef}
            initialPageData={docWithoutMaster}
            webMcpEnabled={false}
            defaultSidebarTab="pages"
          />
        </UnitProvider>,
      );
    });

    await waitForEl(docEl, '#doc-frame-1');
    expect(screen.queryByText('마스터 편집 종료')).toBeNull();
  });
});
