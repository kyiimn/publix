import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type {
  DocumentData,
  EditManager,
  EditManagerEvent,
  FrameData,
  LockupData,
  PageData,
} from 'layout-element/react';
import { type LayoutEditorRole } from '../frame/frame-role';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { FrameTreePane } from './frame-tree-pane';

/**
 * 프레임 트리 패널 테스트 — 모델 배선·빈 상태·토글·선택·삭제 요청·텍스트 진입·DnD.
 *
 * EditManager는 테스트 목으로 주입한다: 패널이 소비하는 API만 구현하며,
 * 엔진 내부 상태·이벤트 발행은 실제 엔진 테스트가 담당한다.
 *
 * @file src/components/pane/frame-tree-pane.test.tsx
 */

type EditManagerListener = (event: EditManagerEvent) => void;

const frame = (overrides: Partial<FrameData> & { id: string }): FrameData => ({
  type: 'frame',
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  ...overrides,
});

const page = (children: FrameData[]): PageData => ({
  id: 'p1',
  pageNumber: 1,
  width: 100,
  height: 100,
  columns: 2,
  gap: 1,
  paragraphStyle: {},
  textStyle: {},
  children,
});

const documentOf = (children: FrameData[], lockups?: LockupData[]): DocumentData => ({
  pages: [page(children)],
  width: 100,
  height: 100,
  columns: 2,
  gap: 1,
  paragraphStyle: {},
  textStyle: {},
  ...(lockups === undefined ? {} : { lockups }),
});

const makeManager = (): {
  manager: EditManager;
  spies: {
    selectLayoutExclusive: ReturnType<typeof vi.fn>;
    selectLayout: ReturnType<typeof vi.fn>;
    selectLockup: ReturnType<typeof vi.fn>;
    clearLayoutSelection: ReturnType<typeof vi.fn>;
    focusTextFrame: ReturnType<typeof vi.fn>;
    getLockupMembers: ReturnType<typeof vi.fn>;
    reorderLayoutsToPosition: ReturnType<typeof vi.fn>;
    setFrameVisibility: ReturnType<typeof vi.fn>;
    setFrameLock: ReturnType<typeof vi.fn>;
    isLockupLocked: ReturnType<typeof vi.fn>;
  };
  isTextEditMode: () => boolean;
} => {
  let textEditMode = false;
  const listeners = new Map<string, Set<EditManagerListener>>();
  const spies = {
    selectLayoutExclusive: vi.fn((): boolean => true),
    selectLayout: vi.fn((): boolean => true),
    selectLockup: vi.fn(),
    clearLayoutSelection: vi.fn(),
    focusTextFrame: vi.fn((): boolean => true),
    getLockupMembers: vi.fn((): unknown[] => []),
    reorderLayoutsToPosition: vi.fn((): boolean => true),
    setFrameVisibility: vi.fn((): boolean => true),
    setFrameLock: vi.fn((): boolean => true),
    isLockupLocked: vi.fn((): boolean => false),
  };
  const manager = {
    selectedLayouts: [] as unknown[],
    pageEl: null,
    get textEditMode(): boolean {
      return textEditMode;
    },
    set textEditMode(value: boolean) {
      textEditMode = value;
    },
    addEventListener: (type: string, listener: EditManagerListener): void => {
      const set = listeners.get(type) ?? new Set<EditManagerListener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: EditManagerListener): void => {
      listeners.get(type)?.delete(listener);
    },
    ...spies,
  };
  return {
    manager: manager as unknown as EditManager,
    spies,
    isTextEditMode: () => textEditMode,
  };
};

const renderPane = (
  pageData: DocumentData | undefined,
  activePageId: string | null,
  manager: EditManager | null = null,
  onDeleteRequest: () => void = (): void => undefined,
  editorRole?: LayoutEditorRole,
): void => {
  render(
    <EditManagerProvider editManager={manager}>
      <FrameTreePane
        pageData={pageData}
        activePageId={activePageId}
        {...(editorRole === undefined ? {} : { editorRole })}
        onDeleteRequest={onDeleteRequest}
      />
    </EditManagerProvider>,
  );
};

/**
 * 포인터 이벤트를 MouseEvent로 발행한다 (jsdom에 PointerEvent 생성자가 없다).
 *
 * @param target - 이벤트 대상
 * @param type - pointer 이벤트 타입
 * @param init - 좌표·버튼 초기값
 * @returns void
 * @throws 없음
 */
const firePointer = (
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: MouseEventInit,
): void => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
};

const setRowRect = (element: Element, top: number): void => {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: (): DOMRect => ({
      top,
      bottom: top + 28,
      height: 28,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: top,
      toJSON: (): Record<string, never> => ({}),
    } as DOMRect),
  });
};

afterEach(cleanup);

describe('FrameTreePane', () => {
  it('포커스 면이 없으면 안내 문구를 표시한다', () => {
    renderPane(undefined, null);
    expect(screen.getByText('포커스된 면이 없습니다.')).toBeTruthy();
  });

  it('프레임이 없는 면은 빈 상태 문구를 표시한다', () => {
    renderPane(documentOf([]), 'p1');
    expect(screen.getByText('프레임이 없습니다.')).toBeTruthy();
  });

  it('renderZ 내림차순으로 행을 렌더하고 접힌 컨테이너 하위는 숨긴다', () => {
    renderPane(documentOf([
      frame({ id: 'low', zIndex: 1, role: 'body', children: { type: 'text-frame', content: '본문' } }),
      frame({ id: 'box', zIndex: 5, role: 'group-article', children: [
        frame({ id: 'inner', role: 'caption', children: { type: 'text-frame', content: '설명' } }),
      ] }),
    ]), 'p1');

    const rows = screen.getAllByRole('treeitem');
    expect(rows.map((row) => row.getAttribute('data-frame-id'))).toEqual(['box', 'low']);
    expect(screen.queryByText('설명')).toBeNull();
  });

  it('chevron 클릭으로 컨테이너 하위를 펼친다', () => {
    renderPane(documentOf([
      frame({ id: 'box', role: 'group-article', children: [
        frame({ id: 'inner', role: 'caption', children: { type: 'text-frame', content: '설명' } }),
      ] }),
    ]), 'p1');

    fireEvent.click(screen.getByLabelText('펼치기'));
    expect(screen.getByText('설명')).toBeTruthy();
    expect(screen.getAllByRole('treeitem').map((row) => row.getAttribute('data-frame-id')))
      .toEqual(['box', 'inner']);
  });

  it('lockup 그룹도 기본 펼침이며 chevron으로 접고 펼친다', () => {
    renderPane(documentOf(
      [
        frame({ id: 'a', zIndex: 5, lockupId: 'L' }),
        frame({ id: 'b', zIndex: 5, lockupId: 'L' }),
        frame({ id: 'c', zIndex: 0 }),
      ],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1');

    const rowIds = (): (string | null)[] =>
      screen.getAllByRole('treeitem').map((row) => row.getAttribute('data-frame-id'));
    const lockupRow = (): HTMLElement =>
      screen.getAllByRole('treeitem').find((row) => row.getAttribute('data-frame-id') === 'L')!;

    expect(rowIds()).toEqual(['L', 'a', 'b', 'c']);

    fireEvent.click(within(lockupRow()).getByLabelText('접기'));
    expect(rowIds()).toEqual(['L', 'c']);
    expect(lockupRow().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(within(lockupRow()).getByLabelText('펼치기'));
    expect(rowIds()).toEqual(['L', 'a', 'b', 'c']);
    expect(lockupRow().getAttribute('aria-expanded')).toBe('true');
  });

  it('텍스트 프레임 행 라벨에 텍스트 일부를 표시한다', () => {
    renderPane(documentOf([
      frame({ id: 'f1', role: 'body', children: { type: 'text-frame', id: 'tf1', content: '  첫 문단\n둘째 문단 미리보기  ' } }),
    ]), 'p1');

    expect(screen.getByText('첫 문단 둘째 문단 미리보기')).toBeTruthy();
  });

  it('행 클릭은 캔버스 단일 선택 API를 호출한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([frame({ id: 'a', role: 'body' })]), 'p1', manager);

    fireEvent.click(screen.getAllByRole('treeitem')[0]!);
    expect(spies.selectLayoutExclusive).toHaveBeenCalledWith('a');
  });

  it('lockup 멤버 행 클릭은 lockup 전체 선택을 호출한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf(
      [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1', manager);

    const memberRow = screen.getAllByRole('treeitem').find((row) => row.getAttribute('data-frame-id') === 'a');
    expect(memberRow).toBeTruthy();
    fireEvent.click(memberRow!);
    expect(spies.selectLockup).toHaveBeenCalledWith('L', false);
  });

  it('Shift 범위가 펼친 lockup 멤버에서 시작해도 유닛 전체를 선택한다', () => {
    const { manager, spies } = makeManager();
    spies.getLockupMembers.mockReturnValue([{ id: 'a' }, { id: 'b' }]);
    renderPane(documentOf([
      frame({ id: 'x', zIndex: 5 }),
      frame({ id: 'a', zIndex: 0, lockupId: 'L' }),
      frame({ id: 'b', zIndex: 0, lockupId: 'L' }),
      frame({ id: 'y', zIndex: -1 }),
    ], [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }]), 'p1', manager);

    const rows = screen.getAllByRole('treeitem');
    const rowOf = (id: string): HTMLElement =>
      rows.find((row) => row.getAttribute('data-frame-id') === id)!;
    expect(rows.map((row) => row.getAttribute('data-frame-id'))).toEqual(['x', 'L', 'a', 'b', 'y']);

    fireEvent.click(rowOf('b'));
    fireEvent.click(rowOf('y'), { shiftKey: true });

    const selected = spies.selectLayout.mock.calls.at(-1)?.[0] as string[];
    expect([...selected].sort()).toEqual(['a', 'b', 'y']);
  });

  it('텍스트 행 더블클릭은 텍스트 편집 모드 전환 후 포커스를 요청한다', () => {
    const { manager, spies, isTextEditMode } = makeManager();
    renderPane(documentOf([
      frame({ id: 'f1', role: 'body', children: { type: 'text-frame', id: 'tf1', content: '본문' } }),
    ]), 'p1', manager);

    fireEvent.doubleClick(screen.getAllByRole('treeitem')[0]!);
    expect(isTextEditMode()).toBe(true);
    expect(spies.focusTextFrame).toHaveBeenCalledWith('tf1');
  });

  it('잠긴 텍스트 행 더블클릭은 텍스트 편집 모드로 전환하지 않는다', () => {
    const { manager, spies, isTextEditMode } = makeManager();
    renderPane(documentOf([
      frame({ id: 'f1', role: 'body', lock: true, children: { type: 'text-frame', id: 'tf1', content: '본문' } }),
    ]), 'p1', manager);

    fireEvent.doubleClick(screen.getAllByRole('treeitem')[0]!);
    expect(isTextEditMode()).toBe(false);
    expect(spies.focusTextFrame).not.toHaveBeenCalled();
  });

  it('삭제 버튼은 대상 선택 후 호스트 확인 요청만 호출한다', () => {
    const { manager, spies } = makeManager();
    const onDeleteRequest = vi.fn();
    renderPane(documentOf([frame({ id: 'a', role: 'body' })]), 'p1', manager, onDeleteRequest);

    fireEvent.click(screen.getByLabelText('삭제'));
    expect(spies.selectLayoutExclusive).toHaveBeenCalledWith('a');
    expect(onDeleteRequest).toHaveBeenCalledTimes(1);
  });

  it('잠긴 행에는 삭제 버튼을 렌더하지 않는다', () => {
    renderPane(documentOf([frame({ id: 'a', role: 'body', lock: true })]), 'p1', makeManager().manager);
    expect(screen.queryByLabelText('삭제')).toBeNull();
  });

  it('눈 토글은 표시 프레임을 숨김으로 일괄 변경한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([frame({ id: 'a', role: 'body' })]), 'p1', manager);

    fireEvent.click(screen.getByLabelText('표시/숨김 전환'));
    expect(spies.setFrameVisibility).toHaveBeenCalledWith(['a'], false);
  });

  it('숨김 행은 opacity-60으로 표시되고 눈 토글이 표시로 되돌린다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([frame({ id: 'a', role: 'body', visible: false })]), 'p1', manager);

    const row = screen.getAllByRole('treeitem')[0]!;
    expect(row.className).toContain('opacity-60');
    fireEvent.click(screen.getByLabelText('표시/숨김 전환'));
    expect(spies.setFrameVisibility).toHaveBeenCalledWith(['a'], true);
  });

  it('lockup 헤더 눈 토글은 전 멤버에 적용한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf(
      [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1', manager);

    const lockupRow = screen.getAllByRole('treeitem')
      .find((row) => row.getAttribute('data-frame-id') === 'L')!;
    fireEvent.click(within(lockupRow).getByLabelText('표시/숨김 전환'));
    expect(spies.setFrameVisibility).toHaveBeenCalledWith(['a', 'b'], false);
  });

  it('잠금 버튼은 잠금 API를 대상 id로 호출한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([frame({ id: 'a', role: 'body' })]), 'p1', manager);

    fireEvent.click(screen.getByLabelText('잠금'));
    expect(spies.setFrameLock).toHaveBeenCalledWith(['a'], true);
  });

  it('lockup 헤더 잠금은 전 멤버에 적용한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf(
      [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1', manager);

    const lockupRow = screen.getAllByRole('treeitem')
      .find((row) => row.getAttribute('data-frame-id') === 'L')!;
    fireEvent.click(within(lockupRow).getByLabelText('잠금'));
    expect(spies.setFrameLock).toHaveBeenCalledWith(['a', 'b'], true);
  });

  it('lockup 멤버 행 잠금은 유닛 전체에 적용한다', () => {
    const { manager, spies } = makeManager();
    spies.getLockupMembers.mockReturnValue([
      { id: 'a', lock: false },
      { id: 'b', lock: false },
    ]);
    renderPane(documentOf(
      [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1', manager);

    const memberRow = screen.getAllByRole('treeitem')
      .find((row) => row.getAttribute('data-frame-id') === 'a')!;
    fireEvent.click(within(memberRow).getByLabelText('잠금'));
    expect(spies.getLockupMembers).toHaveBeenCalledWith('L');
    expect(spies.setFrameLock).toHaveBeenCalledWith(['a', 'b'], true);
  });

  it('lockup 헤더 잠금은 pageData가 아니라 DOM 유닛 상태를 기준으로 해제한다', () => {
    const { manager, spies } = makeManager();
    spies.getLockupMembers.mockReturnValue([
      { id: 'a', lock: true },
      { id: 'b', lock: true },
    ]);
    renderPane(documentOf(
      [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1', manager);

    const lockupRow = screen.getAllByRole('treeitem')
      .find((row) => row.getAttribute('data-frame-id') === 'L')!;
    fireEvent.click(within(lockupRow).getByLabelText('잠금'));
    expect(spies.setFrameLock).toHaveBeenCalledWith(['a', 'b'], false);
  });

  it('조상 잠금을 상속한 자식 행은 삭제 버튼을 렌더하지 않는다', () => {
    renderPane(documentOf([
      frame({ id: 'box', lock: true, children: [frame({ id: 'inner', role: 'body' })] }),
    ]), 'p1', makeManager().manager);
    expect(screen.queryByLabelText('삭제')).toBeNull();
  });

  it('지면 모드의 면머리·광고 행은 잠금을 해제할 수 없다', () => {
    const { manager } = makeManager();
    renderPane(
      documentOf([frame({ id: 'ad', role: 'ad', lock: true })]),
      'p1',
      manager,
      undefined,
      'layout',
    );

    const forced = screen.getByLabelText('잠금 (해제 불가)');
    expect((forced as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByLabelText('잠금 해제')).toBeNull();
  });

  it('DnD 드롭은 같은 부모 재정렬 API를 1회 호출한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([
      frame({ id: 'a', zIndex: 0 }),
      frame({ id: 'b', zIndex: 1 }),
      frame({ id: 'c', zIndex: 2 }),
    ]), 'p1', manager);

    const rows = screen.getAllByRole('treeitem');
    expect(rows.map((row) => row.getAttribute('data-frame-id'))).toEqual(['c', 'b', 'a']);
    rows.forEach((row, index) => setRowRect(row, index * 28));

    firePointer(rows[2]!, 'pointerdown', { clientX: 10, clientY: 60, button: 0 });
    firePointer(window, 'pointermove', { clientX: 10, clientY: 5 });
    firePointer(window, 'pointerup', { clientX: 10, clientY: 5, button: 0 });

    expect(spies.reorderLayoutsToPosition).toHaveBeenCalledTimes(1);
    expect(spies.reorderLayoutsToPosition).toHaveBeenCalledWith(
      ['a'],
      'p1',
      { frameId: 'c', position: 'after' },
    );
    // 드래그 시작 시 유닛 선택 — 자동 페이지 포커스가 선택 추적을 유지한다.
    expect(spies.selectLayoutExclusive).toHaveBeenCalledWith('a');
  });

  it('제자리 드롭은 삽입선·재정렬 호출 없이 무시한다', () => {
    const { manager, spies } = makeManager();
    renderPane(documentOf([
      frame({ id: 'a', zIndex: 0 }),
      frame({ id: 'b', zIndex: 1 }),
      frame({ id: 'c', zIndex: 2 }),
    ]), 'p1', manager);

    const rows = screen.getAllByRole('treeitem');
    rows.forEach((row, index) => setRowRect(row, index * 28));

    firePointer(rows[2]!, 'pointerdown', { clientX: 10, clientY: 60, button: 0 });
    firePointer(window, 'pointermove', { clientX: 10, clientY: 50 });
    expect(document.querySelector('[data-frame-tree-drop]')).toBeNull();
    firePointer(window, 'pointerup', { clientX: 10, clientY: 50, button: 0 });

    expect(spies.reorderLayoutsToPosition).not.toHaveBeenCalled();
  });

  it('Wave 2: 마스터 접두사 기반 오버라이드 배지, allowMasterOverride=false 잠금 표시, Primary 배지 및 Detach 액션을 지원한다', () => {
    const { manager } = makeManager();
    const onDetach = vi.fn();
    const onOverride = vi.fn();
    const docWithMaster: DocumentData = {
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          width: 100,
          height: 100,
          columns: 2,
          gap: 1,
          paragraphStyle: {},
          textStyle: {},
          masterId: 'm1',
          overriddenMasterFrameIds: ['mf-over'],
          children: [
            frame({ id: 'local-over', masterOriginId: 'mf-over', primaryFlow: 'text' }),
          ],
        },
      ],
      masters: [
        {
          id: 'm1',
          prefix: 'A',
          name: '기본 마스터',
          pages: [
            {
              id: 'slot-0',
              width: 100,
              height: 100,
              columns: 2,
              gap: 1,
              paragraphStyle: {},
              textStyle: {},
              children: [
                frame({ id: 'mf-over', primaryFlow: 'text' }),
                frame({ id: 'mf-locked', allowMasterOverride: false }),
                frame({ id: 'mf-img', primaryFlow: 'image' }),
              ],
            },
          ],
        },
      ],
      width: 100,
      height: 100,
      columns: 2,
      gap: 1,
      paragraphStyle: {},
      textStyle: {},
    };

    render(
      <EditManagerProvider editManager={manager}>
        <FrameTreePane
          pageData={docWithMaster}
          activePageId="p1"
          isMasterEditing={false}
          onOverrideMasterFrame={onOverride}
          onDetachMasterFrame={onDetach}
          onDeleteRequest={(): void => undefined}
        />
      </EditManagerProvider>,
    );

    // 오버라이드된 로컬 프레임에 'M-오버라이드'가 아닌 실제 마스터 접두사 'A-오버라이드'와 'P·T' 배지 표시
    expect(screen.getByText('A-오버라이드')).toBeTruthy();
    expect(screen.queryByText('M-오버라이드')).toBeNull();
    expect(screen.getByText('P·T')).toBeTruthy();
    expect(screen.getByText('A-기본이미지')).toBeTruthy();

    // allowMasterOverride: false 인 투영 프레임은 잠금 해제 버튼이 없고 고정 잠금 표시
    expect(screen.getByTitle('마스터에서 잠금 해제 금지됨')).toBeTruthy();

    // Detach 버튼 클릭 시 onDetachMasterFrame('p1', 'local-over') 호출
    fireEvent.click(screen.getByLabelText('부모 마스터에서 분리'));
    expect(onDetach).toHaveBeenCalledWith('p1', 'local-over');

    // 허용된 투영 프레임(mf-img) 잠금 해제 버튼 클릭 시 onOverrideMasterFrame('p1', 'mf-img') 호출
    fireEvent.click(screen.getByLabelText('마스터 항목 잠금 해제'));
    expect(onOverride).toHaveBeenCalledWith('p1', 'mf-img');
  });
});
