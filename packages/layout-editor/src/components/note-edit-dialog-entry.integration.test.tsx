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
    if (el === null) throw new Error('x-layout-document not found');
    return el;
  }, { timeout: 15000 });
  if (!docEl.editManager) throw new Error('editManager not initialized');
  return { docEl, manager: docEl.editManager };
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

  it("미주 삽입 버튼은 다이얼로그만 개시하고, 적용 시에만 미주를 생성한다", async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    // LongDoc(참조) 그룹은 텍스트 탭에 있다 — 실제 리본 탐색 경로로 전환
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '미주' }));

    expect(await screen.findByText('미주 본문 편집')).toBeDefined();
    expect(screen.queryByText('각주 본문 편집')).toBeNull();
    // 열기만으로는 생성되지 않는다
    expect((docEl.data as DocumentData).endnotes?.length ?? 0).toBe(0);

    const restoreSpy = vi.spyOn(manager, 'focusTextFrame');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '새 미주' } });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));

    await waitFor(() => {
      expect((docEl.data as DocumentData).endnotes?.length).toBe(1);
    });
    await waitFor(() => {
      expect(screen.queryByText('미주 본문 편집')).toBeNull();
    });
    // 적용 후 원래 편집 포커스가 참조 토큰 뒤로 복원된다 (offset 1 + 토큰 1자)
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith('tf1', { cursorOffset: 2, cursorBias: 'start' });
    });
    await waitFor(() => {
      expect(manager.focusedTextFrame?.id).toBe('tf1');
      expect(manager.cursorOffset).toBe(2);
    });
  });

  it("각주 삽입 버튼은 열기만으로 생성하지 않고, 취소 시 생성 없이 원래 포커스를 복원한다", async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 1 });
    fireEvent.click(screen.getByRole('tab', { name: '텍스트' }));

    fireEvent.click(screen.getByRole('button', { name: '각주' }));

    expect(await screen.findByText('각주 본문 편집')).toBeDefined();
    expect(screen.queryByText('미주 본문 편집')).toBeNull();
    // 열기만으로는 생성되지 않는다 — 기존 fn-1만 유지
    expect((docEl.data as DocumentData).footnotes?.length).toBe(1);

    const restoreSpy = vi.spyOn(manager, 'focusTextFrame');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => {
      expect(screen.queryByText('각주 본문 편집')).toBeNull();
    });
    expect((docEl.data as DocumentData).footnotes?.length).toBe(1);
    // 취소는 문서를 바꾸지 않고 편집 포커스만 원래 위치로 되돌린다
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith('tf1', { cursorOffset: 1, cursorBias: 'start' });
    });
    await waitFor(() => {
      expect(manager.focusedTextFrame?.id).toBe('tf1');
      expect(manager.cursorOffset).toBe(1);
    });
  });

  it('footnote-click(비편집 모드 폴백)이 편집 다이얼로그를 각주 레지스트리 조회로 개시하고, 취소 시 포커스를 복원한다', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.focusTextFrame(docEl.querySelector('#tf1') as LayoutTextFrameElement, { cursorOffset: 2 });

    // 셸은 x-layout-document(호스트 요소)에서 footnote-click을 구독한다 — 실제 발행 경로와 동일
    docEl.dispatchEvent(
      new CustomEvent('footnote-click', { detail: { footnoteId: 'fn-1' }, bubbles: true }),
    );

    expect(await screen.findByText('각주 본문 편집')).toBeDefined();
    await waitFor(() => {
      const textarea = screen.getByDisplayValue('기존 각주') as HTMLTextAreaElement;
      expect(textarea.value).toBe('기존 각주');
    });

    const restoreSpy = vi.spyOn(manager, 'focusTextFrame');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith('tf1', { cursorOffset: 2, cursorBias: 'start' });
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

  it('인컨텍스트 각주 편집 포커스는 다이얼로그 닫힘 후 각주 표면(세션 포함)으로 복귀한다 (B-5)', async () => {
    const { container } = renderShell();
    const { docEl, manager } = await waitForManager(container);
    manager.textEditMode = true;
    const tfEl = docEl.querySelector('#tf1') as LayoutTextFrameElement;
    manager.focusNote('fn-1', 2, tfEl);
    const hostBefore = manager.noteEditSession?.hostFrame ?? null;
    expect(hostBefore).not.toBeNull();

    // 다이얼로그 개시 — 실제 개시 wiring(captureNoteFocus)이 note 참조 스냅샷을 잡는다
    docEl.dispatchEvent(
      new CustomEvent('footnote-click', { detail: { footnoteId: 'fn-1' }, bubbles: true }),
    );
    expect(await screen.findByText('각주 본문 편집')).toBeDefined();

    const focusNoteSpy = vi.spyOn(manager, 'focusNote');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    await waitFor(() => {
      // 상태 복원 — 머터리얼라이즈 판정이 포커스 상태를 읽으므로 상태 우선, 세션은 그 후
      expect(focusNoteSpy).toHaveBeenCalledWith('fn-1', 2);
    });
    // 상태만이 아니라 커밋 DOM(세션)까지 같은 표면으로 복원된다
    await waitFor(() => {
      expect(manager.focusedNote?.footnoteId).toBe('fn-1');
      expect(manager.focusedNote?.noteOffset).toBe(2);
      expect(manager.noteEditSession?.hostFrame).toBe(hostBefore);
    });
  });
});
