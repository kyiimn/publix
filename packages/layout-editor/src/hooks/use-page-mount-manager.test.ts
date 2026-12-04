import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, act } from '@testing-library/react';
import { usePageMountManager } from './use-page-mount-manager';
import type { DocumentData, EditManager, LayoutDocumentElement } from 'layout-element/react';

type MockIntersectionObserver = {
  observe: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

const createMockDoc = (): {
  doc: LayoutDocumentElement;
  setMountManager: ReturnType<typeof vi.fn>;
} => {
  const setMountManager = vi.fn();
  const doc = document.createElement('div') as unknown as LayoutDocumentElement & {
    setMountManager: ReturnType<typeof vi.fn>;
    parkedPageIds: string[];
    parkPage: ReturnType<typeof vi.fn>;
    unparkPage: ReturnType<typeof vi.fn>;
  };
  doc.setMountManager = setMountManager;
  doc.parkedPageIds = [];
  doc.parkPage = vi.fn();
  doc.unparkPage = vi.fn();
  return { doc, setMountManager };
};

const createMockEditManager = (): EventTarget & {
  focusedTextFrame: Element | null;
  focusedImage: Element | null;
  selectedLayouts: Element[];
  scale: number;
} => {
  const target = new EventTarget();
  return Object.assign(target, {
    focusedTextFrame: null as Element | null,
    focusedImage: null as Element | null,
    selectedLayouts: [] as Element[],
    scale: 1,
  });
};

const createPageWithFrame = (
  pageId: string,
  frameRect: { top: number; bottom: number; height: number },
): { page: HTMLElement; frame: HTMLElement; textFrame: HTMLElement; scrollIntoView: ReturnType<typeof vi.fn> } => {
  const page = document.createElement('x-layout-page');
  page.id = pageId;
  const frame = document.createElement('x-layout-frame');
  const scrollIntoView = vi.fn();
  frame.scrollIntoView = scrollIntoView;
  frame.getBoundingClientRect = () =>
    ({
      top: frameRect.top,
      bottom: frameRect.bottom,
      height: frameRect.height,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: frameRect.top,
      toJSON: () => ({}),
    }) as DOMRect;
  const textFrame = document.createElement('x-layout-text-frame');
  frame.appendChild(textFrame);
  page.appendChild(frame);
  return { page, frame, textFrame, scrollIntoView };
};

const MINIMAL_DOC_DATA: DocumentData = {
  id: 'doc-1',
  width: 210,
  height: 297,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  pages: [
    {
      id: 'page-1',
      pageNumber: 1,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [],
    },
    {
      id: 'page-2',
      pageNumber: 2,
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      children: [],
    },
  ],
};

describe('usePageMountManager — focusChange revealFocusedFrameIntoView & no host pin', () => {
  let originalIO: typeof globalThis.IntersectionObserver;

  beforeEach(() => {
    originalIO = globalThis.IntersectionObserver;
    const mockIO = vi.fn((): MockIntersectionObserver => ({
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    }));
    globalThis.IntersectionObserver = mockIO as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    globalThis.IntersectionObserver = originalIO;
    vi.restoreAllMocks();
  });

  it('reveals focused frame only when crossing pages and frame is fully outside scroll container', () => {
    const { doc, setMountManager } = createMockDoc();
    const root = document.createElement('div');
    root.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 500,
        height: 500,
        left: 0,
        right: 800,
        width: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const p1Visible = createPageWithFrame('page-1', { top: 50, bottom: 200, height: 150 });
    const p1SecondVisible = createPageWithFrame('page-1', { top: -600, bottom: -450, height: 150 });
    const p2PartiallyVisible = createPageWithFrame('page-2', { top: 450, bottom: 600, height: 150 });
    const p3FullyOutside = createPageWithFrame('page-1', { top: -300, bottom: -100, height: 200 });

    const editManager = createMockEditManager();
    const documentRef = { current: doc } as React.RefObject<LayoutDocumentElement | null>;
    const scrollRef = { current: root } as React.RefObject<HTMLDivElement | null>;

    renderHook(() =>
      usePageMountManager({
        documentRef,
        scrollRef,
        pageData: MINIMAL_DOC_DATA,
        editManager: editManager as unknown as EditManager,
      }),
    );

    const mountManager = setMountManager.mock.calls[0]?.[0] as {
      pin: (id: string) => void;
      unpin: (id: string) => void;
    };
    const pinSpy = vi.spyOn(mountManager, 'pin');
    const unpinSpy = vi.spyOn(mountManager, 'unpin');

    // 1. 초기 포커스 (page-1, 화면 내) -> scrollIntoView 미호출, 호스트는 중복 pin 하지 않음
    act(() => {
      editManager.focusedTextFrame = p1Visible.textFrame;
      editManager.dispatchEvent(new Event('focusChange'));
    });
    expect(p1Visible.scrollIntoView).not.toHaveBeenCalled();

    // 2. 같은 페이지 내 다른 프레임 이동 -> scrollIntoView 미호출
    act(() => {
      editManager.focusedTextFrame = p1SecondVisible.textFrame;
      editManager.dispatchEvent(new Event('focusChange'));
    });
    expect(p1SecondVisible.scrollIntoView).not.toHaveBeenCalled();

    // 3. 다른 페이지(page-2)로 이동했으나 부분 노출(top 450 < root.bottom 500) -> scrollIntoView 미호출
    act(() => {
      editManager.focusedTextFrame = p2PartiallyVisible.textFrame;
      editManager.dispatchEvent(new Event('focusChange'));
    });
    expect(p2PartiallyVisible.scrollIntoView).not.toHaveBeenCalled();

    // 4. 다른 페이지(page-1)로 이동 + 완전히 화면 밖(bottom -100 <= root.top 0) -> scrollIntoView 호출
    act(() => {
      editManager.focusedTextFrame = p3FullyOutside.textFrame;
      editManager.dispatchEvent(new Event('focusChange'));
    });
    expect(p3FullyOutside.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(p3FullyOutside.scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'nearest',
    });

    // 5. 포커스 해제(null) -> 예외 없음
    act(() => {
      editManager.focusedTextFrame = null;
      editManager.dispatchEvent(new Event('focusChange'));
    });

    // 6. 선택 변경 시에도 호스트는 중복 pin/unpin 및 scrollIntoView를 호출하지 않는다 (엔진이 pin 소유)
    act(() => {
      editManager.selectedLayouts = [p1Visible.frame, p2PartiallyVisible.frame];
      editManager.dispatchEvent(new Event('layoutSelectionChange'));
    });
    expect(pinSpy).not.toHaveBeenCalled();
    expect(unpinSpy).not.toHaveBeenCalled();
    expect(p1Visible.scrollIntoView).not.toHaveBeenCalled();
    expect(p2PartiallyVisible.scrollIntoView).not.toHaveBeenCalled();
  });
});
