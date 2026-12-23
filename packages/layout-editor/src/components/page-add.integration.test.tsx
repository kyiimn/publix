import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { LayoutEditor } from './layout-editor';
import { ColorRegistry, FontLoader, LayoutDocumentElement } from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import type { DocumentData, MasterPageData, PageData } from 'layout-element/react';
import type { LayoutEditorFeatures } from './features/features';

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

const makePage = (id: string, overrides: Partial<PageData> = {}): PageData => ({
  id,
  width: 210,
  height: 297,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  children: [],
  ...overrides,
});

const makeDoc = (overrides: Partial<DocumentData> = {}): DocumentData => ({
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paddingTop: 10,
  paddingRight: 10,
  paddingBottom: 10,
  paddingLeft: 10,
  bleedTop: 3,
  bleedRight: 3,
  bleedBottom: 3,
  bleedLeft: 3,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  pages: [makePage('p1')],
  ...overrides,
});

/**
 * LayoutEditor를 렌더하고 준비된 문서 엘리먼트를 반환한다.
 *
 * @param doc - 초기 문서 데이터
 * @param features - 피처 오버라이드
 * @returns 준비된 x-layout-document 엘리먼트
 * @throws 준비 시간 초과 시 waitFor Error
 */
const renderEditor = async (
  doc: DocumentData,
  features?: LayoutEditorFeatures,
): Promise<{ container: HTMLElement; docEl: LayoutDocumentElement }> => {
  const { container } = render(
    <UnitProvider companyUid="test-company">
      <LayoutEditor initialPageData={doc} {...(features !== undefined && { features })} />
    </UnitProvider>,
  );
  const docEl = await waitFor(() => {
    const el = container.querySelector('x-layout-document') as LayoutDocumentElement | null;
    if (!el?.editManager) throw new Error('not ready');
    return el;
  });
  return { container, docEl };
};

describe('LayoutEditor 페이지 추가 2단 계층 통합', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('헤더 + 클릭으로 활성 면 뒤에 다이얼로그 없이 1면을 추가한다', async () => {
    const { docEl } = await renderEditor(makeDoc());
    const addButton = await waitFor(() => screen.getByRole('button', { name: '페이지 추가' }));

    fireEvent.click(addButton);

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(2);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    const pages = (docEl.data as DocumentData).pages ?? [];
    expect(pages[0]?.id).toBe('p1');
    const added = pages[1];
    expect(added?.id).toBeDefined();
    expect(added?.id).not.toBe('p1');
    expect('pageNumber' in (added ?? {})).toBe(false);
    expect(added?.width).toBe(210);
    expect(added?.height).toBe(297);
  });

  it('Shift+Ctrl+P 단축키가 ref 경유 콜백을 통해 퀵 추가를 수행한다', async () => {
    const { docEl } = await renderEditor(makeDoc());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(2);
    });
    const pages = (docEl.data as DocumentData).pages ?? [];
    expect(pages[0]?.id).toBe('p1');
    expect(pages[1]?.id).toBeDefined();
    expect('pageNumber' in (pages[1] ?? {})).toBe(false);
  });

  it('활성 면의 마스터를 문맥 상속해 새 면 기하에 적용한다 (D-07)', async () => {
    const masterA: MasterPageData = {
      id: 'm-a',
      prefix: 'A',
      name: '기본 마스터',
      pages: [makePage('slot-a', { width: 180, height: 260, paddingLeft: 5, paddingRight: 5, columns: [170], gap: 5, children: [] })],
    };
    const masterB: MasterPageData = {
      id: 'm-b',
      prefix: 'B',
      name: '활성 면 마스터',
      pages: [makePage('slot-b', { width: 210, height: 297, paddingLeft: 12, paddingRight: 12, columns: [186], gap: 5, children: [] })],
    };
    const doc = makeDoc({
      masters: [masterA, masterB],
      defaultMasterId: 'm-a',
      pages: [makePage('p1', { masterId: 'm-b' })],
    });
    const { docEl } = await renderEditor(doc);
    const addButton = await waitFor(() => screen.getByRole('button', { name: '페이지 추가' }));

    fireEvent.click(addButton);

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(2);
    });
    const added = (docEl.data as DocumentData).pages?.[1];
    expect(added?.masterId).toBe('m-b');
    expect(added?.width).toBe(210);
    expect(added?.height).toBe(297);
    expect(added?.paddingLeft).toBe(12);
    expect(added?.paddingRight).toBe(12);
  });

  it('마스터 없는 문서는 문서 기본값+facing 여백으로 추가한다', async () => {
    const doc = makeDoc({
      spreadPages: 2,
      paddingLeft: 24,
      paddingRight: 12,
      bleedLeft: 0,
      bleedRight: 3,
    });
    const { docEl } = await renderEditor(doc);
    const addButton = await waitFor(() => screen.getByRole('button', { name: '페이지 추가' }));

    fireEvent.click(addButton);

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(2);
    });
    const added = (docEl.data as DocumentData).pages?.[1];
    // p1(1면, 오른면) 뒤 → 2면(왼면): 좌우 여백·도련 대칭 반전
    expect(added?.paddingLeft).toBe(12);
    expect(added?.paddingRight).toBe(24);
    expect(added?.bleedLeft).toBe(3);
    expect('bleedRight' in (added ?? {})).toBe(false);
    expect('masterId' in (added ?? {})).toBe(false);
  });

  it('masterPages 피처 OFF면 마스터를 상속하지 않는다 (D-15)', async () => {
    const masterB: MasterPageData = {
      id: 'm-b',
      prefix: 'B',
      name: '활성 면 마스터',
      pages: [makePage('slot-b', { width: 210, height: 297, paddingLeft: 12, paddingRight: 12, columns: [186], gap: 5, children: [] })],
    };
    const doc = makeDoc({
      masters: [masterB],
      pages: [makePage('p1', { masterId: 'm-b' })],
    });
    const { docEl } = await renderEditor(doc, { masterPages: false });
    const addButton = await waitFor(() => screen.getByRole('button', { name: '페이지 추가' }));

    fireEvent.click(addButton);

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(2);
    });
    const added = (docEl.data as DocumentData).pages?.[1];
    expect('masterId' in (added ?? {})).toBe(false);
  });

  it('마스터 편집 중에는 페이지 추가 버튼이 비활성화된다 (D-15)', async () => {
    const masterA: MasterPageData = {
      id: 'm-a',
      prefix: 'A',
      name: '기본 마스터',
      pages: [makePage('slot-a', { width: 210, height: 297, columns: [190], gap: 5, children: [] })],
    };
    const { container } = await renderEditor(makeDoc({ masters: [masterA] }));
    const masterRow = await waitFor(() =>
      screen.getAllByTitle('더블클릭: 마스터 편집, 드래그: 페이지에 적용')[0] as HTMLElement,
    );

    fireEvent.doubleClick(masterRow);

    await waitFor(() => {
      expect((screen.getByRole('button', { name: '페이지 추가' }) as HTMLButtonElement).disabled).toBe(true);
    });
    expect(container.querySelector('[data-testid="master-pages-section"]')).not.toBeNull();
  });

  it('고급 다이얼로그에서 면 수 3을 지정하면 3면이 1회 undo로 추가된다', async () => {
    const { container, docEl } = await renderEditor(makeDoc());
    const cell = await waitFor(() => {
      const el = container.querySelector('[data-page-id="p1"]') as HTMLElement | null;
      if (el === null) throw new Error('page cell not ready');
      return el;
    });

    fireEvent.contextMenu(cell, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('고급 페이지 추가...'));

    const countInput = await waitFor(() => screen.getByLabelText('면 수'));
    fireEvent.change(countInput, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(4);
    });
    const added = ((docEl.data as DocumentData).pages ?? []).slice(1);
    expect(added.every((page) => page.id !== 'p1')).toBe(true);
    expect(added.every((page) => !('pageNumber' in page))).toBe(true);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(1);
    });
  });

  it('고급 다이얼로그에서 explicit 면번호 + 면 수 2 + sectionName 제출 시 첫 면에만 번호·섹션이 기록된다', async () => {
    const { container, docEl } = await renderEditor(
      makeDoc({
        pages: [makePage('p1', { pageNumber: 1 }), makePage('p2', { pageNumber: 2 }), makePage('p4', { pageNumber: 4 })],
      }),
    );
    const cell = await waitFor(() => {
      const el = container.querySelector('[data-page-id="p1"]') as HTMLElement | null;
      if (el === null) throw new Error('page cell not ready');
      return el;
    });

    fireEvent.contextMenu(cell, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('고급 페이지 추가...'));

    fireEvent.change(await waitFor(() => screen.getByLabelText('면 수')), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('면번호'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('섹션명'), { target: { value: '특집' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => {
      expect((docEl.data as DocumentData).pages?.length).toBe(5);
    });
    const pages = (docEl.data as DocumentData).pages ?? [];
    expect(pages.slice(0, 2).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(pages[4]?.id).toBe('p4');
    // 첫 추가 면만 explicit pageNumber·sectionName 기록, 두 번째 면은 auto(전방 상속)
    expect(pages[2]?.pageNumber).toBe(3);
    expect(pages[2]?.sectionName).toBe('특집');
    expect('pageNumber' in (pages[3] ?? {})).toBe(false);
    expect('sectionName' in (pages[3] ?? {})).toBe(false);
  });

  it('고급 다이얼로그에서 before-active 위치 지정 시 활성 면 앞에 추가된다', async () => {
    const origPointerEvent = window.PointerEvent;
    if (!window.PointerEvent) {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
    }
    try {
      const { container, docEl } = await renderEditor(makeDoc());
      const cell = await waitFor(() => {
        const el = container.querySelector('[data-page-id="p1"]') as HTMLElement | null;
        if (el === null) throw new Error('page cell not ready');
        return el;
      });

      fireEvent.contextMenu(cell, { clientX: 20, clientY: 20 });
      fireEvent.click(screen.getByText('고급 페이지 추가...'));

      const posTrigger = await waitFor(() => screen.getByLabelText('삽입 위치'));
      fireEvent.click(posTrigger);
      const beforeOption = screen.getByRole('option', { name: '활성 면 앞' });
      fireEvent.pointerDown(beforeOption);
      fireEvent.click(beforeOption);
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      await waitFor(() => {
        expect((docEl.data as DocumentData).pages?.length).toBe(2);
      });
      const pages = (docEl.data as DocumentData).pages ?? [];
      expect(pages[1]?.id).toBe('p1');
      expect(pages[0]?.id).not.toBe('p1');
    } finally {
      if (origPointerEvent === undefined) {
        delete (window as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent;
      } else {
        window.PointerEvent = origPointerEvent;
      }
    }
  });
});
