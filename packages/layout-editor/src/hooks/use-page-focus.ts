import * as React from 'react';
import {
  DEFAULT_PAGE_FOCUS_MODE,
  matchInitialFocus,
  pickNearestCenterIndex,
  toPageListItems,
  type PageFocusMode,
  type PageListItem,
  type PersistedPageFocus,
} from '../components/page/page-focus';
import {
  LayoutPageElement,
  type DocumentData,
  type EditManager,
  type LayoutDocumentElement,
} from 'layout-element/react';

/** `보기 추적` 모드에서 스크롤 종료 판정 대기 시간(ms). */
const VIEW_SETTLE_MS = 150;

type UsePageFocusOptions = {
  /** 편집기 문서 상태 — 페이지 목록 파생에 사용한다. */
  pageData: DocumentData;
  /** 문서의 EditManager 인스턴스 (`editManagerForProvider` state). 없으면 자동 추적 신호가 동작하지 않는다. */
  editManager: EditManager | null;
  /** 문서 요소 ref — 페이지 요소 조회·뷰 계산에 사용한다. */
  layoutPageRef: React.RefObject<LayoutDocumentElement | null>;
  /** 프리뷰 스크롤 컨테이너 ref — 조작/보기 추적 신호 소스. */
  previewScrollRef: React.RefObject<HTMLDivElement | null>;
  /** 현재 줌 스케일 — 줌 변경 시 `보기 추적` 재계산 트리거. */
  previewScale: number;
  /** 이전 세션에서 저장한 포커스(EditorMetadata.pageFocus). 마운트 시점에만 참조한다. */
  initialPageFocus?: Partial<PersistedPageFocus>;
  /** reveal 직전 대상 페이지의 마운트를 보장한다 (가상화 — parked 페이지는 items에 없다). */
  ensurePageMounted?: (pageId: string) => void;
  /** true이면 자동 포커스 추적(선택·조작·보기)을 일시 중지한다 (예: 마스터 편집 모드). */
  disabled?: boolean;
};

export type UsePageFocusResult = {
  /** 현재 추적 방식. */
  mode: PageFocusMode;
  /** 추적 방식 변경. */
  setMode: (mode: PageFocusMode) => void;
  /** 페이지 목록 (문서 순서). */
  pages: PageListItem[];
  /** 포커스 페이지 id. */
  activePageId: string | null;
  /** 포커스 면 번호. */
  activePageNumber: number | null;
  /** 페이지 패널에서 다중 선택된 페이지 id 목록. */
  selectedPageIds: ReadonlyArray<string>;
  /** 패널 셀 클릭(수정자 해석은 호스트가 수행) — 단일 선택 + 포커스. */
  selectPage: (pageId: string) => void;
  /** Ctrl+클릭 — 선택 토글 (포커스 불변). */
  togglePageSelection: (pageId: string) => void;
  /** Shift+클릭 — 마지막 클릭(앵커)부터 범위 선택 + 포커스. */
  extendPageSelection: (pageId: string) => void;
  /** 페이지를 수동으로 포커스 지정한다 (모드 무관 항상 동작). */
  focusPage: (pageId: string) => void;
  /** 페이지가 화면에 보이도록 스크롤한다 — 이미 완전히 보이면 스크롤하지 않는다 (패널 클릭·더블클릭). */
  revealPage: (pageId: string) => void;
};

/**
 * 페이지 포커스 엔진 — 단일 포커스 상태 + 모드별 자동 추적 신호.
 *
 * 하나의 포커스 상태({@link UsePageFocusResult.activePageId})를 유지하며,
 * 모드에 따라 다음 신호가 상태를 자동 갱신한다.
 *
 * | 모드          | 자동 갱신 신호                                                    |
 * | ------------- | ----------------------------------------------------------------- |
 * | auto         | A+B+C 전부 — 단, 활성 선택이 있으면 뷰 신호를 양보(선택 우선 계층)  |
 * | selection     | EditManager `focusChange`·`layoutSelectionChange`·`cursorMove`     |
 * | interaction   | 프리뷰 영역 좌클릭 → `EditManager.resolvePageAtPoint`               |
 * | view          | 스크롤/줌 settle 후 뷰포트 중심 페이지                              |
 * | manual (기본) | 없음 — 페이지 패널 수동 지정만                                     |
 *
 * 모드와 무관하게 PageUp/PageDown 키로 포커스를 이전/다음 페이지로 이동하며,
 * 페이지 패널의 다중 선택(단일/토글/범위) 상태도 이 훅이 관리한다.
 * 어느 모드든 {@link UsePageFocusResult.focusPage} 수동 지정이 동작한다.
 *
 * @param options - 훅 옵션
 * @returns 포커스 상태와 제어 인터페이스
 *
 * @example
 * const focus = usePageFocus({
 *   pageData, editManager: editManagerForProvider,
 *   layoutPageRef, previewScrollRef, previewScale,
 *   initialPageFocus: metadata?.pageFocus,
 * });
 * // 페이지 패널: focus.pages 스트립 렌더, 클릭 → focus.focusPage(id)
 */
export const usePageFocus = ({
  pageData,
  editManager,
  layoutPageRef,
  previewScrollRef,
  previewScale,
  initialPageFocus,
  ensurePageMounted,
  disabled = false,
}: UsePageFocusOptions): UsePageFocusResult => {
  const [mode, setMode] = React.useState<PageFocusMode>(
    initialPageFocus?.mode ?? DEFAULT_PAGE_FOCUS_MODE,
  );
  const [focus, setFocus] = React.useState<{ pageId: string | null; pageNumber: number | null }>({
    pageId: null,
    pageNumber: null,
  });
  const [selectedPageIds, setSelectedPageIds] = React.useState<string[]>([]);
  const selectionAnchorRef = React.useRef<string | null>(null);
  const initialPageFocusRef = React.useRef(initialPageFocus);

  const pages = React.useMemo<PageListItem[]>(() => toPageListItems(pageData.pages, pageData.masters), [pageData]);

  const applyFocusFromElement = React.useCallback((page: LayoutPageElement): void => {
    setFocus((prev) => {
      if (prev.pageId === page.id) return prev;
      const listItem = pages.find((candidate) => candidate.id === page.id);
      return { pageId: page.id, pageNumber: listItem?.pageNumber ?? null };
    });
  }, [pages]);

  // 포커스 유효성 — 초기 복원(저장 pageId → pageNumber → 첫 페이지)과
  // 포커스 페이지 삭제 후 폴백을 하나의 효과로 처리한다.
  React.useEffect(() => {
    if (pages.length === 0) {
      setFocus((prev) => (prev.pageId === null ? prev : { pageId: null, pageNumber: null }));
      return;
    }
    if (focus.pageId !== null && pages.some((page) => page.id === focus.pageId)) return;
    const restored = matchInitialFocus(pages, initialPageFocusRef.current);
    if (!restored) return;
    setFocus({ pageId: restored.id, pageNumber: restored.pageNumber });
  }, [pages, focus]);

  // 모드 'selection'/'auto' — 선택/삽입점 페이지 추적.
  React.useEffect(() => {
    if (disabled || (mode !== 'selection' && mode !== 'auto') || editManager === null) return;
    const handle = (): void => {
      const source: Element | null = editManager.focusedTextFrame ?? editManager.selectedLayouts[0] ?? null;
      const page = source?.closest('x-layout-page') ?? null;
      if (page instanceof LayoutPageElement) applyFocusFromElement(page);
    };
    editManager.addEventListener('focusChange', handle);
    editManager.addEventListener('layoutSelectionChange', handle);
    editManager.addEventListener('cursorMove', handle);
    return () => {
      editManager.removeEventListener('focusChange', handle);
      editManager.removeEventListener('layoutSelectionChange', handle);
      editManager.removeEventListener('cursorMove', handle);
    };
  }, [disabled, mode, editManager, applyFocusFromElement]);

  // 모드 'interaction'/'auto' — 마지막 좌클릭 페이지 추적.
  // 프리뷰 스크롤 영역에만 리스너를 건다(툴바·사이드바 클릭 제외),
  // pan 드래그(중간 버튼)도 제외한다.
  React.useEffect(() => {
    if (disabled || (mode !== 'interaction' && mode !== 'auto') || editManager === null) return;
    const container = previewScrollRef.current;
    if (!container) return;
    const handleMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      const page = editManager.resolvePageAtPoint(event.clientX, event.clientY);
      if (page) applyFocusFromElement(page);
    };
    container.addEventListener('mousedown', handleMouseDown);
    return () => {
      container.removeEventListener('mousedown', handleMouseDown);
    };
  }, [disabled, mode, editManager, previewScrollRef, applyFocusFromElement]);

  // 모드 'view'/'auto' — 뷰포트 중심 페이지 추적(스크롤 settle 디바운스).
  // 페이지 구조·줌 배율이 바뀌면 즉시 재계산한다.
  // 'auto'에서는 활성 선택이 있을 때 뷰 신호를 양보한다(선택 우선 계층).
  React.useEffect(() => {
    if (disabled || (mode !== 'view' && mode !== 'auto')) return;
    const container = previewScrollRef.current;
    if (!container) return;
    let timer: number | null = null;
    const compute = (): void => {
      timer = null;
      if (mode === 'auto' && editManager !== null
        && (editManager.focusedTextFrame !== null || editManager.selectedLayouts.length > 0)) {
        return;
      }
      const doc = layoutPageRef.current;
      if (!doc) return;
      const containerRect = container.getBoundingClientRect();
      const center = {
        x: containerRect.left + containerRect.width / 2,
        y: containerRect.top + containerRect.height / 2,
      };
      const items = doc.items;
      const rects = items.map((page) => {
        const rect = page.getBoundingClientRect();
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      });
      const index = pickNearestCenterIndex(rects, center);
      const page = index === null ? null : items[index];
      if (page) applyFocusFromElement(page);
    };
    const schedule = (): void => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(compute, VIEW_SETTLE_MS);
    };
    container.addEventListener('scroll', schedule);
    schedule();
    return () => {
      container.removeEventListener('scroll', schedule);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [disabled, mode, pages, previewScale, editManager, layoutPageRef, previewScrollRef, applyFocusFromElement]);

  const focusPage = React.useCallback((pageId: string): void => {
    const target = pages.find((page) => page.id === pageId);
    if (!target) return;
    setFocus((prev) => (prev.pageId === target.id ? prev : { pageId: target.id, pageNumber: target.pageNumber }));
  }, [pages]);

  const selectPage = React.useCallback((pageId: string): void => {
    if (!pages.some((page) => page.id === pageId)) return;
    selectionAnchorRef.current = pageId;
    setSelectedPageIds([pageId]);
    focusPage(pageId);
  }, [pages, focusPage]);

  const togglePageSelection = React.useCallback((pageId: string): void => {
    if (!pages.some((page) => page.id === pageId)) return;
    selectionAnchorRef.current = pageId;
    setSelectedPageIds((prev) => (prev.includes(pageId)
      ? prev.filter((id) => id !== pageId)
      : [...prev, pageId]));
  }, [pages]);

  const extendPageSelection = React.useCallback((pageId: string): void => {
    const clickedIndex = pages.findIndex((page) => page.id === pageId);
    if (clickedIndex === -1) return;
    const anchorId = selectionAnchorRef.current ?? pageId;
    const anchorIndex = pages.findIndex((page) => page.id === anchorId);
    const from = anchorIndex === -1 ? clickedIndex : Math.min(anchorIndex, clickedIndex);
    const to = anchorIndex === -1 ? clickedIndex : Math.max(anchorIndex, clickedIndex);
    setSelectedPageIds(pages.slice(from, to + 1).map((page) => page.id));
    focusPage(pageId);
  }, [pages, focusPage]);

  // 선택 유효성 — 삭제된 페이지는 선택 목록에서 제거한다.
  React.useEffect(() => {
    setSelectedPageIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = prev.filter((id) => pages.some((page) => page.id === id));
      return valid.length === prev.length ? prev : valid;
    });
  }, [pages]);

  const revealPage = React.useCallback((pageId: string): void => {
    const container = previewScrollRef.current;
    const doc = layoutPageRef.current;
    if (!container || !doc) return;
    // 가상화로 parked된 페이지는 items에 없다 — 스프레드 마운트 보장 후 조회한다.
    ensurePageMounted?.(pageId);
    const page = doc.items.find((item) => item.id === pageId);
    if (!page) return;
    const containerRect = container.getBoundingClientRect();
    const pageRect = page.getBoundingClientRect();
    if (pageRect.width <= 0 && pageRect.height <= 0) return;
    // 이미 완전히 보이는 페이지는 스크롤하지 않는다 — "보여지는 영역 밖이라면
    // 이동" 요구를 충족하며, 노출된 페이지를 불필요하게 중앙 정렬하지 않는다.
    const isFullyVisible = pageRect.top >= containerRect.top
      && pageRect.bottom <= containerRect.bottom
      && pageRect.left >= containerRect.left
      && pageRect.right <= containerRect.right;
    if (isFullyVisible) return;
    const paddingTop = Number.parseFloat(window.getComputedStyle(container).paddingTop) || 0;
    const targetLeft = container.scrollLeft
      + (pageRect.left - containerRect.left)
      - (containerRect.width - pageRect.width) / 2;
    const targetTop = container.scrollTop
      + (pageRect.top - containerRect.top)
      - paddingTop;
    container.scrollTo({ left: Math.max(0, targetLeft), top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [previewScrollRef, layoutPageRef, ensurePageMounted]);

  // PageUp/PageDown — 포커스를 이전/다음 페이지로 이동하고 화면을 따라간다
  // (InDesign 페이지 탐색 관례). 폼 컨트롤·텍스트 편집 중에는 우선권을 양보한다.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
      const target = event.target;
      if (target instanceof HTMLElement
        && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
          || target.tagName === 'BUTTON' || target.isContentEditable)) {
        return;
      }
      if (editManager !== null && (editManager.focusedTextFrame !== null || editManager.focusedNote !== null)) return;
      const direction = event.key === 'PageDown' ? 1 : -1;
      const currentIndex = focus.pageId === null ? -1 : pages.findIndex((page) => page.id === focus.pageId);
      const nextIndex = currentIndex === -1
        ? (direction === 1 ? 0 : pages.length - 1)
        : Math.min(pages.length - 1, Math.max(0, currentIndex + direction));
      const next = pages[nextIndex];
      if (!next || nextIndex === currentIndex) return;
      event.preventDefault();
      focusPage(next.id);
      revealPage(next.id);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pages, focus.pageId, editManager, focusPage, revealPage]);

  const activePageNumber = focus.pageId !== null
    ? pages.find((page) => page.id === focus.pageId)?.pageNumber ?? focus.pageNumber
    : null;

  return {
    mode,
    setMode,
    pages,
    activePageId: focus.pageId,
    activePageNumber,
    selectedPageIds,
    selectPage,
    togglePageSelection,
    extendPageSelection,
    focusPage,
    revealPage,
  };
};