import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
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

const makeEndnoteDoc = (): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  endnotes: [{ id: 'en-1', content: '첫 미주' }],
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
            content: '본문 문단',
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

const renderShell = (doc: DocumentData = makeDoc()): { container: HTMLElement } => {
  return render(
    <UnitProvider companyUid="test-company">
      <LayoutEditor
        initialPageData={doc}
        initialEditorMetadata={{ toolbarMode: 'text-edit' }}
        webMcpEnabled={false}
      />
    </UnitProvider>,
  );
};

const waitForManager = async (
  container: HTMLElement,
): Promise<{ docEl: LayoutDocumentElement; manager: NonNullable<LayoutDocumentElement['editManager']> }> => {
  const docEl = await waitFor(() => {
    const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
    expect(el?.editManager).toBeTruthy();
    return el!;
  }, { timeout: 15000 });
  return { docEl, manager: docEl.editManager! };
};

describe('LayoutEditor — 미주·각주 편집 다이얼로그 개시 wiring', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it("미주 삽입 버튼이 insertEndnote로 커밋하고 편집 다이얼로그를 kind 'endnote'로 개시한다", async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    // 텍스트 편집 모드 표면에서 삽입이 성공해 `created` 경로가 열린다 (미포커스는 null → 개시 없음)
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    // LongDoc(참조) 그룹은 텍스트 탭에 있다 — 실제 리본 탐색 경로로 전환
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '미주' }));

    expect(await screen.findByText('미주 본문 편집')).toBeDefined();
    expect(screen.queryByText('각주 본문 편집')).toBeNull();
    await waitFor(() => {
      expect((docEl.data as DocumentData).endnotes?.length).toBe(1);
    });
  });

  it("각주 삽입 버튼이 insertFootnote로 커밋하고 편집 다이얼로그를 kind 'footnote'로 개시하며 취소로 닫힌다", async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '각주' }));

    expect(await screen.findByText('각주 본문 편집')).toBeDefined();
    expect(screen.queryByText('미주 본문 편집')).toBeNull();
    await waitFor(() => {
      expect((docEl.data as DocumentData).footnotes?.length).toBe(2);
    });

    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => {
      expect(screen.queryByText('각주 본문 편집')).toBeNull();
    });
  });

  it('footnote-click(비편집 모드 폴백)이 편집 다이얼로그를 각주 레지스트리 조회로 개시한다', async () => {
    const { container } = renderShell();
    const { docEl } = await waitForManager(container);

    // 셸은 x-layout-document(호스트 요소)에서 footnote-click을 구독한다 — 실제 발행 경로와 동일
    docEl.dispatchEvent(
      new CustomEvent('footnote-click', { detail: { footnoteId: 'fn-1' }, bubbles: true }),
    );

    expect(await screen.findByText('각주 본문 편집')).toBeDefined();
    await waitFor(() => {
      const textarea = screen.getByDisplayValue('기존 각주') as HTMLTextAreaElement;
      expect(textarea.value).toBe('기존 각주');
    });
  });

  it('미주 목록 클릭은 옵션 다이얼로그를 닫고 편집 다이얼로그만 개시한다', async () => {
    const { container } = renderShell(makeEndnoteDoc());
    await waitForManager(container);

    // 실제 리본 경로 — 텍스트 탭의 '주석 설정' 드롭다운 → '문서 미주 옵션…'
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));
    fireEvent.click(screen.getByRole('button', { name: '주석 설정' }));
    fireEvent.click(await screen.findByText('문서 미주 옵션…'));

    expect(await screen.findByText('미주 목록')).toBeDefined();

    fireEvent.click(screen.getByText('첫 미주'));

    expect(await screen.findByText('미주 본문 편집')).toBeDefined();
    expect(screen.getByDisplayValue('첫 미주')).toBeDefined();
    // 옵션 다이얼로그는 닫힌다 — 모달 중첩(옵션 위 편집) 없음
    expect(screen.queryByText('문서 미주 옵션')).toBeNull();
  });
});
