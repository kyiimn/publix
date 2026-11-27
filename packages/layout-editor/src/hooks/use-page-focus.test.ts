import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderHook, act } from '@testing-library/react';
import {
  DEFAULT_PAGE_FOCUS_MODE,
  PAGE_FOCUS_MODE_OPTIONS,
  buildPageSpreadGroups,
  buildPageStripRows,
  matchInitialFocus,
  pickNearestCenterIndex,
  toPageListItems,
  type PageListItem,
  type PersistedPageFocus,
} from '../components/page/page-focus';
import { usePageFocus } from './use-page-focus';
import type { DocumentData, LayoutDocumentElement } from 'layout-element/react';

const PAGES_3: Array<{ id: string; pageNumber: number }> = [
  { id: 'p1', pageNumber: 1 },
  { id: 'p2', pageNumber: 2 },
  { id: 'p3', pageNumber: 3 },
];

/** 최소 필드를 갖춘 DocumentData 픽스처. */
const makeDoc = (pages: Array<{ id: string; pageNumber: number }>): DocumentData => ({
  id: 'doc-1',
  width: 391,
  height: 545,
  columns: 6,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  pages: pages.map((page) => ({
    id: page.id,
    pageNumber: page.pageNumber,
    width: 391,
    height: 545,
    columns: 6,
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
  })),
});

const NULL_DOC_REF: React.RefObject<LayoutDocumentElement | null> = { current: null };
const NULL_SCROLL_REF: React.RefObject<HTMLDivElement | null> = { current: null };

type HarnessProps = {
  pages: Array<{ id: string; pageNumber: number }>;
  initialPageFocus?: Partial<PersistedPageFocus>;
};

const renderPageFocus = (initialProps: HarnessProps) =>
  renderHook(
    (props: HarnessProps) =>
      usePageFocus({
        pageData: makeDoc(props.pages),
        editManager: null,
        layoutPageRef: NULL_DOC_REF,
        previewScrollRef: NULL_SCROLL_REF,
        previewScale: 1,
        initialPageFocus: props.initialPageFocus,
      }),
    { initialProps },
  );

describe('matchInitialFocus', () => {
  const pages: PageListItem[] = [
    { id: 'p1', pageNumber: 1, width: 391, height: 545 },
    { id: 'p2', pageNumber: 2, width: 391, height: 545 },
  ];

  it('저장된 pageId로 복원한다', () => {
    expect(matchInitialFocus(pages, { mode: 'manual', pageId: 'p2', pageNumber: 2 })?.id).toBe('p2');
  });

  it('pageId 불일치 시 pageNumber로 복원한다 (세션마다 id가 재발급되는 파일)', () => {
    const restored = matchInitialFocus(pages, { mode: 'manual', pageId: 'regenerated', pageNumber: 2 });
    expect(restored?.id).toBe('p2');
  });

  it('pageId·pageNumber 모두 불일치 시 첫 페이지로 폴백한다', () => {
    expect(matchInitialFocus(pages, { mode: 'manual', pageId: 'gone', pageNumber: 9 })?.id).toBe('p1');
  });

  it('저장값이 없으면 첫 페이지를 반환한다', () => {
    expect(matchInitialFocus(pages, undefined)?.id).toBe('p1');
  });

  it('빈 문서면 null을 반환한다', () => {
    expect(matchInitialFocus([], { mode: 'manual', pageId: 'p1', pageNumber: 1 })).toBeNull();
  });
});

describe('pickNearestCenterIndex', () => {
  it('중심이 가장 가까운 사각형의 인덱스를 반환한다', () => {
    const rects = [
      { left: 0, top: 0, width: 100, height: 100 },
      { left: 500, top: 0, width: 100, height: 100 },
    ];
    expect(pickNearestCenterIndex(rects, { x: 520, y: 50 })).toBe(1);
    expect(pickNearestCenterIndex(rects, { x: 40, y: 40 })).toBe(0);
  });

  it('면적 0 사각형은 후보에서 제외한다', () => {
    const rects = [
      { left: 0, top: 0, width: 0, height: 0 },
      { left: 300, top: 0, width: 100, height: 100 },
    ];
    expect(pickNearestCenterIndex(rects, { x: 10, y: 10 })).toBe(1);
  });

  it('빈 배열이나 전부 면적 0이면 null을 반환한다', () => {
    expect(pickNearestCenterIndex([], { x: 0, y: 0 })).toBeNull();
    expect(pickNearestCenterIndex([{ left: 0, top: 0, width: 0, height: 0 }], { x: 0, y: 0 })).toBeNull();
  });
});

describe('usePageFocus', () => {
  it('기본 모드는 자동(auto)이고 기본 포커스는 첫 페이지다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    expect(result.current.mode).toBe(DEFAULT_PAGE_FOCUS_MODE);
    expect(result.current.activePageId).toBe('p1');
    expect(result.current.activePageNumber).toBe(1);
  });

  it('저장된 pageId로 초기 포커스를 복원한다', () => {
    const { result } = renderPageFocus({
      pages: PAGES_3,
      initialPageFocus: { mode: 'view', pageId: 'p3', pageNumber: 3 },
    });

    expect(result.current.mode).toBe('view');
    expect(result.current.activePageId).toBe('p3');
    expect(result.current.activePageNumber).toBe(3);
  });

  it('저장된 pageId가 무효면 pageNumber로 복원한다', () => {
    const { result } = renderPageFocus({
      pages: PAGES_3,
      initialPageFocus: { mode: 'manual', pageId: 'regenerated', pageNumber: 2 },
    });

    expect(result.current.activePageId).toBe('p2');
  });

  it('focusPage로 포커스를 수동 지정할 수 있다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.focusPage('p2');
    });

    expect(result.current.activePageId).toBe('p2');
    expect(result.current.activePageNumber).toBe(2);
  });

  it('focusPage에 존재하지 않는 id를 넘기면 무시한다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.focusPage('no-such-page');
    });

    expect(result.current.activePageId).toBe('p1');
  });

  it('setMode로 추적 방식을 변경한다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.setMode('selection');
    });

    expect(result.current.mode).toBe('selection');
  });

  it('포커스 페이지가 삭제되면 첫 페이지로 폴백한다', () => {
    const { result, rerender } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.focusPage('p3');
    });
    expect(result.current.activePageId).toBe('p3');

    rerender({ pages: [{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }] });

    expect(result.current.activePageId).toBe('p1');
  });

  it('페이지가 모두 사라지면 포커스를 해제한다', () => {
    const { result, rerender } = renderPageFocus({ pages: PAGES_3 });

    rerender({ pages: [] });

    expect(result.current.activePageId).toBeNull();
    expect(result.current.activePageNumber).toBeNull();
  });
});

describe('usePageFocus — 다중 선택', () => {
  it('selectPage는 단일 선택과 포커스를 함께 지정한다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.selectPage('p2');
    });

    expect(result.current.selectedPageIds).toEqual(['p2']);
    expect(result.current.activePageId).toBe('p2');
  });

  it('togglePageSelection은 선택을 토글하고 포커스를 유지한다 (Ctrl+클릭)', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.selectPage('p1');
    });
    act(() => {
      result.current.togglePageSelection('p2');
    });

    expect(result.current.selectedPageIds).toEqual(['p1', 'p2']);
    expect(result.current.activePageId).toBe('p1');

    act(() => {
      result.current.togglePageSelection('p1');
    });

    expect(result.current.selectedPageIds).toEqual(['p2']);
    expect(result.current.activePageId).toBe('p1');
  });

  it('extendPageSelection은 앵커부터 클릭 지점까지 범위를 선택한다 (Shift+클릭)', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.selectPage('p1');
    });
    act(() => {
      result.current.extendPageSelection('p3');
    });

    expect(result.current.selectedPageIds).toEqual(['p1', 'p2', 'p3']);
    expect(result.current.activePageId).toBe('p3');
  });

  it('삭제된 페이지는 선택 목록에서 제거된다', () => {
    const { result, rerender } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.togglePageSelection('p3');
    });
    expect(result.current.selectedPageIds).toEqual(['p3']);

    rerender({ pages: [{ id: 'p1', pageNumber: 1 }] });

    expect(result.current.selectedPageIds).toEqual([]);
  });
});

describe('usePageFocus — PageUp/PageDown 탐색', () => {
  it('PageDown/PageUp으로 포커스가 다음/이전 페이지로 이동한다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    });
    expect(result.current.activePageId).toBe('p2');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    });
    expect(result.current.activePageId).toBe('p3');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
    });
    expect(result.current.activePageId).toBe('p2');
  });

  it('끝 페이지에서는 더 이상 이동하지 않는다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });

    act(() => {
      result.current.focusPage('p3');
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    });

    expect(result.current.activePageId).toBe('p3');
  });

  it('폼 컨트롤(textarea)에서 발생한 PageDown은 무시한다', () => {
    const { result } = renderPageFocus({ pages: PAGES_3 });
    const input = document.createElement('textarea');
    document.body.appendChild(input);

    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    });

    expect(result.current.activePageId).toBe('p1');
    document.body.removeChild(input);
  });
});

describe('buildPageStripRows', () => {
  const page = (id: string, pageNumber: number): PageListItem => ({
    id,
    pageNumber,
    width: 391,
    height: 545,
  });
  const cellIds = (rows: ReturnType<typeof buildPageStripRows>): Array<Array<string | null>> =>
    rows.map((row) => row.map((cell) => cell?.id ?? null));

  it('spreadPages=1이면 행마다 한 페이지씩 배치한다', () => {
    const rows = buildPageStripRows([page('p1', 1), page('p2', 2)], 1, 'right');
    expect(cellIds(rows)).toEqual([['p1'], ['p2']]);
  });

  it('spreadPages=3, pageStart=left — 첫 행이 1·2·3면으로 가득 찬다 (verso 시작)', () => {
    const rows = buildPageStripRows([page('p1', 1), page('p2', 2), page('p3', 3)], 3, 'left');
    expect(cellIds(rows)).toEqual([['p1', 'p2', 'p3']]);
  });

  it('spreadPages=3, pageStart=right — 1면은 첫 행 우측 끝, 끝행은 꼬리 ghost (recto 시작)', () => {
    const rows = buildPageStripRows(
      [page('p1', 1), page('p2', 2), page('p3', 3), page('p4', 4), page('p5', 5), page('p6', 6)],
      3,
      'right',
    );
    expect(cellIds(rows)).toEqual([
      [null, null, 'p1'],
      ['p2', 'p3', 'p4'],
      ['p5', 'p6', null],
    ]);
  });

  it('spreadPages=3, pageStart=left — 건너뛴 번호(2·3면)는 ghost 슬롯로 남는다', () => {
    const rows = buildPageStripRows([page('p1', 1), page('p4', 4), page('p5', 5)], 3, 'left');
    expect(cellIds(rows)).toEqual([['p1', null, null], ['p4', 'p5', null]]);
  });

  it('spreadPages=2, pageStart=right — 1면은 첫 행 우측 끝에 배치한다 (recto 시작)', () => {
    const rows = buildPageStripRows([page('p1', 1), page('p2', 2), page('p3', 3)], 2, 'right');
    expect(cellIds(rows)).toEqual([[null, 'p1'], ['p2', 'p3']]);
  });

  it('번호 건너뛰기로 통째로 비는 행은 제외한다', () => {
    const rows = buildPageStripRows([page('p1', 1), page('p5', 5)], 2, 'left');
    expect(cellIds(rows)).toEqual([['p1', null], ['p5', null]]);
  });

  it('spreadPages가 1 미만이면 1로 클램프한다', () => {
    const rows = buildPageStripRows([page('p1', 1)], 0, 'left');
    expect(cellIds(rows)).toEqual([['p1']]);
  });
});

describe('PAGE_FOCUS_MODE_OPTIONS', () => {
  it('자동(auto) 모드가 옵션에 포함되어 있다', () => {
    expect(PAGE_FOCUS_MODE_OPTIONS.some((option) => option.value === 'auto')).toBe(true);
    expect(PAGE_FOCUS_MODE_OPTIONS[0]?.value).toBe('auto');
  });

  it('기본 모드는 자동(auto)이다', () => {
    expect(DEFAULT_PAGE_FOCUS_MODE).toBe('auto');
  });
});

describe('toPageListItems', () => {
  it('DocumentData.pages에서 id·면 번호·치수를 문서 순서로 추출한다', () => {
    const items = toPageListItems(makeDoc([{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }]).pages);
    expect(items).toEqual([
      { id: 'p1', pageNumber: 1, width: 391, height: 545 },
      { id: 'p2', pageNumber: 2, width: 391, height: 545 },
    ]);
  });

  it('id가 없는 페이지는 건너뛰고 면 번호가 없으면 문서 순번으로 대체한다', () => {
    const pages: DocumentData['pages'] = [
      { width: 391, height: 545, columns: 6, gap: 5, paragraphStyle: {}, textStyle: {} },
      { id: 'p2', width: 391, height: 545, columns: 6, gap: 5, paragraphStyle: {}, textStyle: {} },
    ];
    expect(toPageListItems(pages)).toEqual([
      { id: 'p2', pageNumber: 2, width: 391, height: 545 },
    ]);
  });

  it('pages가 undefined여도 빈 목록을 반환한다', () => {
    expect(toPageListItems(undefined)).toEqual([]);
  });
});

describe('buildPageSpreadGroups', () => {
  const page = (id: string, pageNumber: number): PageListItem => ({
    id,
    pageNumber,
    width: 391,
    height: 545,
  });

  it('spreadPages=2, pageStart=right — 1면 단독 그룹 + 페어 그룹 (recto 시작)', () => {
    const groups = buildPageSpreadGroups(
      [page('p1', 1), page('p2', 2), page('p3', 3)],
      2,
      'right',
    );
    expect(groups).toEqual([['p1'], ['p2', 'p3']]);
  });

  it('ghost 슬롯은 제외하고 실존 페이지 id만 남긴다 (건너뛴 번호 행)', () => {
    const groups = buildPageSpreadGroups(
      [page('p1', 1), page('p4', 4), page('p5', 5)],
      3,
      'left',
    );
    expect(groups).toEqual([['p1'], ['p4', 'p5']]);
  });

  it('spreadPages=1 — 페이지별 1인 그룹 (단일 페이지 문서 no-op 대응)', () => {
    const groups = buildPageSpreadGroups([page('p1', 1), page('p2', 2)], 1, 'right');
    expect(groups).toEqual([['p1'], ['p2']]);
  });
});

describe('usePageFocus — revealPage', () => {
  const makeScrollHarness = (options?: { paddingTop?: string; scrollLeft?: number; scrollTop?: number }) => {
    const scrollTo = vi.fn();
    const container = document.createElement('div');
    if (options?.paddingTop) container.style.paddingTop = options.paddingTop;
    Object.defineProperty(container, 'scrollLeft', { value: options?.scrollLeft ?? 0, writable: true });
    Object.defineProperty(container, 'scrollTop', { value: options?.scrollTop ?? 0, writable: true });
    container.scrollTo = scrollTo;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 800, 600));

    const pageEl = {
      id: 'p2',
      getBoundingClientRect: () => new DOMRect(300, 900, 400, 500),
    };
    const docEl = { items: [pageEl] } as unknown as LayoutDocumentElement;

    const layoutPageRef: React.RefObject<LayoutDocumentElement | null> = { current: docEl };
    const previewScrollRef: React.RefObject<HTMLDivElement | null> = { current: container };

    const { result } = renderHook(() =>
      usePageFocus({
        pageData: makeDoc(PAGES_3),
        editManager: null,
        layoutPageRef,
        previewScrollRef,
        previewScale: 1,
      }),
    );

    return { result, scrollTo, container, pageEl };
  };

  it('좌우는 중앙, 상하는 윗단에 맞춰 스크롤한다', () => {
    const { result, scrollTo } = makeScrollHarness({ scrollLeft: 50, scrollTop: 200 });

    act(() => {
      result.current.revealPage('p2');
    });

    // targetLeft = 50 + (300 - 100) - (800 - 400) / 2 = 50 + 200 - 200 = 50
    // targetTop = 200 + (900 - 100) - 0 = 1000
    expect(scrollTo).toHaveBeenCalledWith({
      left: 50,
      top: 1000,
      behavior: 'smooth',
    });
  });

  it('스크롤 컨테이너의 상단 패딩만큼 여백을 유지하며 윗단에 맞춘다', () => {
    const { result, scrollTo } = makeScrollHarness({ paddingTop: '16px', scrollLeft: 0, scrollTop: 200 });

    act(() => {
      result.current.revealPage('p2');
    });

    // targetTop = 200 + (900 - 100) - 16 = 984
    expect(scrollTo).toHaveBeenCalledWith({
      left: 0,
      top: 984,
      behavior: 'smooth',
    });
  });

  it('이미 뷰포트 안에 완전히 보이는 페이지는 스크롤하지 않는다', () => {
    const { result, scrollTo, pageEl } = makeScrollHarness();
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(150, 120, 400, 500));

    act(() => {
      result.current.revealPage('p2');
    });

    expect(scrollTo).not.toHaveBeenCalled();
  });
});
