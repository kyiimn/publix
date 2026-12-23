import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PageListItem } from '../page/page-focus';
import { PagePane } from './page-pane';

/**
 * 페이지 패널 드래그 어포던스 테스트 — 커서 추적 프리뷰·소스 dim.
 *
 * 프레임 트리 패널 테스트와 같은 관례로 pointer 이벤트를 MouseEvent로
 * 발행한다(jsdom에 PointerEvent 생성자가 없다). jsdom의
 * `getBoundingClientRect()`는 전부 0이라 드롭 위치 계산(`findDrop`)은
 * 항상 null에 가까우므로 재정렬 호출은 검증하지 않는다.
 *
 * @file src/components/pane/page-pane.test.tsx
 */

const pages: PageListItem[] = [
  { id: 'p1', pageNumber: 1, width: 100, height: 141 },
  { id: 'p2', pageNumber: 2, width: 100, height: 141 },
];

/**
 * 최소 props로 페이지 패널을 렌더한다.
 *
 * @returns 렌더 결과 컨테이너
 * @throws 없음
 */
const renderPane = (): HTMLElement => {
  const { container } = render(
    <PagePane
      pages={pages}
      spreadPages={1}
      ghostAspect={1.41}
      activePageId="p1"
      selectedPageIds={['p1']}
      mode="auto"
      onModeChange={(): void => undefined}
      onPageClick={(): void => undefined}
      onPageDoubleClick={(): void => undefined}
      onReorderPages={vi.fn()}
    />,
  );
  return container;
};

/**
 * 페이지 id로 스트립 셀 버튼을 찾는다.
 *
 * @param container - 렌더 컨테이너
 * @param pageId - 페이지 id
 * @returns 셀 버튼 요소
 * @throws 셀이 없으면 Error
 */
const getCell = (container: HTMLElement, pageId: string): HTMLButtonElement => {
  const cell = container.querySelector<HTMLButtonElement>(`[data-page-id="${pageId}"]`);
  if (cell === null) throw new Error(`page cell not found: ${pageId}`);
  return cell;
};

/**
 * 포인터 이벤트를 MouseEvent로 발행한다 (jsdom에 PointerEvent 생성자가 없다).
 *
 * React 상태 갱신이 같은 tick에 반영되도록 `act`로 감싼다.
 *
 * @param target - 이벤트 대상
 * @param type - pointer 이벤트 타입
 * @param init - 좌표·버튼 초기값
 * @returns 없음
 * @throws 없음
 */
const firePointer = (
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: MouseEventInit,
): void => {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
  });
};

afterEach(cleanup);

describe('PagePane 드래그 어포던스', () => {
  it('임계값(3px) 이동에서 커서 추적 프리뷰를 렌더하고 pointerup에서 제거한다', () => {
    const container = renderPane();
    const cell = getCell(container, 'p1');

    firePointer(cell, 'pointerdown', { clientX: 10, clientY: 10, button: 0 });
    expect(document.querySelector('[data-page-drag-preview]')).toBeNull();

    firePointer(window, 'pointermove', { clientX: 13, clientY: 10 });

    const preview = document.querySelector<HTMLElement>('[data-page-drag-preview]');
    expect(preview).not.toBeNull();
    expect(preview?.textContent).toBe('1');
    expect(preview?.style.transform).toContain('translate3d(23px, 20px');

    const draggedSpan = getCell(container, 'p1').lastElementChild;
    expect(draggedSpan?.className).toContain('opacity-40');
    expect(getCell(container, 'p2').lastElementChild?.className).not.toContain('opacity-40');

    firePointer(window, 'pointerup', { clientX: 13, clientY: 10, button: 0 });
    expect(document.querySelector('[data-page-drag-preview]')).toBeNull();
  });

  it('임계값 미만 이동은 프리뷰를 렌더하지 않는다', () => {
    const container = renderPane();
    const cell = getCell(container, 'p1');

    firePointer(cell, 'pointerdown', { clientX: 10, clientY: 10, button: 0 });
    firePointer(window, 'pointermove', { clientX: 12, clientY: 10 });

    expect(document.querySelector('[data-page-drag-preview]')).toBeNull();

    firePointer(window, 'pointerup', { clientX: 12, clientY: 10, button: 0 });
  });
});

describe('PagePane 페이지 컨텍스트 메뉴', () => {
  it('우클릭한 페이지 id로 페이지 설정 다이얼로그를 연다', () => {
    const onEditPageSetting = vi.fn();
    const { container } = render(
      <PagePane
        pages={pages}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId="p1"
        selectedPageIds={['p1']}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={(): void => undefined}
        onPageDoubleClick={(): void => undefined}
        onEditPageSetting={onEditPageSetting}
      />,
    );

    fireEvent.contextMenu(getCell(container, 'p2'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('페이지 설정...'));
    expect(onEditPageSetting).toHaveBeenCalledWith('p2');
  });
});

describe('PagePane 마스터 페이지 UI', () => {
  it('마스터 스트립과 페이지 셀의 masterPrefix 배지 및 sectionName 마커를 렌더한다', () => {
    const pagesWithMaster: PageListItem[] = [
      { id: 'p1', pageNumber: 1, width: 100, height: 141, masterPrefix: 'A', sectionName: '제1장' },
      { id: 'p2', pageNumber: 2, width: 100, height: 141 },
    ];
    const { container } = render(
      <PagePane
        pages={pagesWithMaster}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId="p1"
        selectedPageIds={['p1']}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={(): void => undefined}
        onPageDoubleClick={(): void => undefined}
        masters={[
          {
            id: 'm1',
            prefix: 'A',
            name: '기본 마스터',
            pages: [{ width: 100, height: 141, columns: 2, gap: 5, paragraphStyle: {}, textStyle: {} }],
          },
        ]}
      />,
    );

    expect(container.querySelector('[data-testid="master-pages-section"]')).not.toBeNull();
    expect(container.textContent).toContain('A-기본 마스터');
    const p1Cell = getCell(container, 'p1');
    expect(p1Cell.querySelector('[data-testid="page-master-badge"]')?.textContent).toBe('A');
    expect(p1Cell.querySelector('[data-testid="page-section-marker"]')?.textContent).toBe('§');
    const p2Cell = getCell(container, 'p2');
    expect(p2Cell.querySelector('[data-testid="page-master-badge"]')).toBeNull();
  });

  it('일반 페이지 우클릭 메뉴에 Wave 2 마스터 일괄 해제/재적용/모두 분리 메뉴를 노출하고 실행한다', () => {
    const onOverrideAll = vi.fn();
    const onReapply = vi.fn();
    const onDetachAll = vi.fn();
    const pagesWithMaster: PageListItem[] = [
      { id: 'p1', pageNumber: 1, width: 100, height: 141, masterPrefix: 'A' },
    ];
    const { container } = render(
      <PagePane
        pages={pagesWithMaster}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId="p1"
        selectedPageIds={['p1']}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={(): void => undefined}
        onPageDoubleClick={(): void => undefined}
        masters={[
          {
            id: 'm1',
            prefix: 'A',
            name: '기본 마스터',
            pages: [{ width: 100, height: 141, columns: 2, gap: 5, paragraphStyle: {}, textStyle: {} }],
          },
        ]}
        onApplyMasterToPages={(): void => undefined}
        onOverrideAllMasterFrames={onOverrideAll}
        onReapplyMasterLayout={onReapply}
        onDetachAllMasterFrames={onDetachAll}
        pageOverridableMap={new Map([['p1', true]])}
        pageOverriddenMap={new Map([['p1', true]])}
      />,
    );

    fireEvent.contextMenu(getCell(container, 'p1'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('페이지의 모든 마스터 항목 잠금 해제'));
    expect(onOverrideAll).toHaveBeenCalledWith(['p1']);

    fireEvent.contextMenu(getCell(container, 'p1'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('내용 유지한 채 마스터 레이아웃 재적용'));
    expect(onReapply).toHaveBeenCalledWith(['p1']);

    fireEvent.contextMenu(getCell(container, 'p1'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('부모 마스터에서 모두 분리'));
    expect(onDetachAll).toHaveBeenCalledWith(['p1']);
  });

  it('마스터 편집 중(editingMasterId !== null)에는 포커스 추적과 페이지 섹션 조작이 비활성화된다', () => {
    const onPageClick = vi.fn();
    const onAddPage = vi.fn();
    const pages: PageListItem[] = [
      { id: 'p1', pageNumber: 1, width: 100, height: 141, masterPrefix: 'A' },
      { id: 'p2', pageNumber: 2, width: 100, height: 141 },
    ];
    const { container } = render(
      <PagePane
        pages={pages}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId="p1"
        selectedPageIds={['p1']}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={onPageClick}
        onPageDoubleClick={(): void => undefined}
        onAddPage={onAddPage}
        onRemovePages={(): void => undefined}
        masters={[
          {
            id: 'm1',
            prefix: 'A',
            name: '기본 마스터',
            pages: [{ width: 100, height: 141, columns: 2, gap: 5, paragraphStyle: {}, textStyle: {} }],
          },
        ]}
        editingMasterId="m1"
      />,
    );

    const focusTrigger = document.getElementById('page-pane-focus-mode') as HTMLButtonElement;
    expect(focusTrigger.disabled).toBe(true);
    expect((screen.getByRole('button', { name: '페이지 추가' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '선택한 페이지 삭제' }) as HTMLButtonElement).disabled).toBe(true);

    const cell = getCell(container, 'p1') as HTMLButtonElement;
    expect(cell.disabled).toBe(true);
    fireEvent.click(cell);
    expect(onPageClick).not.toHaveBeenCalled();
  });

  it('마스터 편집 중 editingMasterActivePageId에 해당하는 마스터 슬롯 셀이 포커스 강조된다', () => {
    render(
      <PagePane
        pages={[]}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId={null}
        selectedPageIds={[]}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={(): void => undefined}
        onPageDoubleClick={(): void => undefined}
        masters={[
          {
            id: 'm1',
            prefix: 'A',
            name: '양면 마스터',
            pages: [
              { id: 'slot-l', width: 100, height: 141, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {} },
              { id: 'slot-r', width: 100, height: 141, columns: 1, gap: 0, paragraphStyle: {}, textStyle: {} },
            ],
          },
        ]}
        editingMasterId="m1"
        editingMasterActivePageId="slot-r"
      />,
    );

    const slotCells = screen.getAllByTestId('master-slot-cell');
    expect(slotCells).toHaveLength(2);
    expect(slotCells[0]!.getAttribute('data-focused')).toBeNull();
    expect(slotCells[1]!.getAttribute('data-focused')).toBe('true');
  });
});

describe('PagePane 페이지 추가 2단 계층 진입점 (D-01/D-02)', () => {
  const renderAddPane = (
    onQuickAddPage: ((afterPageId: string | null) => void) | undefined,
    onAddPage: (() => void) | undefined,
  ): HTMLElement => {
    const { container } = render(
      <PagePane
        pages={pages}
        spreadPages={1}
        ghostAspect={1.41}
        activePageId="p1"
        selectedPageIds={['p1']}
        mode="auto"
        onModeChange={(): void => undefined}
        onPageClick={(): void => undefined}
        onPageDoubleClick={(): void => undefined}
        {...(onQuickAddPage !== undefined && { onQuickAddPage })}
        {...(onAddPage !== undefined && { onAddPage })}
      />,
    );
    return container;
  };

  it('헤더 + 클릭은 퀵 추가(활성 면 뒤, null)를 호출한다', () => {
    const onQuickAddPage = vi.fn();
    const onAddPage = vi.fn();
    renderAddPane(onQuickAddPage, onAddPage);
    fireEvent.click(screen.getByRole('button', { name: '페이지 추가' }));
    expect(onQuickAddPage).toHaveBeenCalledWith(null);
    expect(onAddPage).not.toHaveBeenCalled();
  });

  it('헤더 + Alt 클릭은 고급 다이얼로그 열기를 호출한다', () => {
    const onQuickAddPage = vi.fn();
    const onAddPage = vi.fn();
    renderAddPane(onQuickAddPage, onAddPage);
    fireEvent.click(screen.getByRole('button', { name: '페이지 추가' }), { altKey: true });
    expect(onAddPage).toHaveBeenCalledTimes(1);
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('컨텍스트 메뉴 "이 면 뒤에 추가"는 클릭한 면 id로 퀵 추가를 호출한다', () => {
    const onQuickAddPage = vi.fn();
    const onAddPage = vi.fn();
    const container = renderAddPane(onQuickAddPage, onAddPage);
    fireEvent.contextMenu(getCell(container, 'p2'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('이 면 뒤에 추가'));
    expect(onQuickAddPage).toHaveBeenCalledWith('p2');
    expect(onAddPage).not.toHaveBeenCalled();
  });

  it('컨텍스트 메뉴 "고급 페이지 추가..."는 고급 다이얼로그 열기를 호출한다', () => {
    const onQuickAddPage = vi.fn();
    const onAddPage = vi.fn();
    const container = renderAddPane(onQuickAddPage, onAddPage);
    fireEvent.contextMenu(getCell(container, 'p2'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('고급 페이지 추가...'));
    expect(onAddPage).toHaveBeenCalledTimes(1);
    expect(onQuickAddPage).not.toHaveBeenCalled();
  });

  it('onQuickAddPage 미지정 호스트는 기존 라벨·동작을 유지한다', () => {
    const onAddPage = vi.fn();
    const container = renderAddPane(undefined, onAddPage);
    fireEvent.click(screen.getByRole('button', { name: '페이지 추가' }));
    expect(onAddPage).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(getCell(container, 'p2'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByText('페이지 추가'));
    expect(onAddPage).toHaveBeenCalledTimes(2);
  });
});
