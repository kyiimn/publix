import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { ThreadStatusChip } from '../toolbar/thread-status-chip';
import type { EditManager } from 'layout-element/react';

/**
 * 오버셋 상태 맵 — 문단 id → tail 오버셋 여부.
 */
type OversetMap = Record<string, boolean>;

/**
 * 테스트용 EditManager 목.
 *
 * `ThreadStatusChip`이 소비하는 API만 구현한다:
 * - `getStories()` — 스토리 배열
 * - `getThreadState(id)` — tail 문단의 오버셋 상태
 * - `addEventListener`/`removeEventListener` — 이벤트 구독 (재계산 검증용)
 * - `selectLayout()` — 클릭 점프 (no-op)
 *
 * 오버셋 상태는 가변 `state`로 보관해 이벤트 발화 후 재계산을 검증한다.
 *
 * @param initial - 초기 오버셋 맵
 * @returns 목 매니저와 상태 조작·이벤트 발화 헬퍼
 */
function makeManager(initial: OversetMap): {
  manager: EditManager;
  setOverset: (id: string, value: boolean) => void;
  emit: (type: string) => void;
} {
  const state = { oversetMap: { ...initial } };
  const listeners = new Map<string, Set<() => void>>();
  const manager = {
    getStories: () => [
      { id: 's1', textFrameIds: ['p1', 'p2'] },
      { id: 's2', textFrameIds: ['q1'] },
      { id: 's3', textFrameIds: ['r1', 'r2', 'r3'] },
    ],
    getThreadState: (id: string) => {
      if (!(id in state.oversetMap)) return null;
      return {
        storyId: 's',
        index: 0,
        prevId: null,
        nextId: null,
        isHead: false,
        isTail: true,
        isOverset: state.oversetMap[id] ?? false,
        totalFrames: 2,
      };
    },
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn);
    },
    selectLayout: () => {},
  } as unknown as EditManager;
  const setOverset = (id: string, value: boolean): void => {
    state.oversetMap[id] = value;
  };
  const emit = (type: string): void => {
    listeners.get(type)?.forEach((fn) => fn());
  };
  return { manager, setOverset, emit };
}

describe('ThreadStatusChip', () => {
  it('오버셋 스토리 수를 표시한다 (tail id 기준 엔진 조회)', () => {
    const { manager } = makeManager({ p2: true, q1: false, r3: true });
    render(<ThreadStatusChip manager={manager} />);
    expect(screen.getByText('오버셋 2개 스토리')).toBeTruthy();
  });

  it('오버셋이 없으면 렌더링하지 않는다', () => {
    const { manager } = makeManager({ p2: false, q1: false, r3: false });
    const { container } = render(<ThreadStatusChip manager={manager} />);
    expect(container.firstChild).toBeNull();
  });

  it('manager가 null이면 렌더링하지 않는다', () => {
    const { container } = render(<ThreadStatusChip manager={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('threadChange/textChange 이벤트 후 오버셋 수를 재계산한다', () => {
    const { manager, setOverset, emit } = makeManager({ p2: false, q1: false, r3: false });
    const { container } = render(<ThreadStatusChip manager={manager} />);
    expect(container.firstChild).toBeNull();

    setOverset('p2', true);
    act(() => emit('threadChange'));
    expect(screen.getByText('오버셋 1개 스토리')).toBeTruthy();

    setOverset('p2', false);
    act(() => emit('textChange'));
    expect(container.firstChild).toBeNull();
  });
});
