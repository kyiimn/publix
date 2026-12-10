import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, act } from '@testing-library/react';
import { MOUNT_CHANGE_EVENT } from 'layout-element';
import { useFindReplace } from './use-find-replace';
import type { DocumentTextMatch } from 'layout-element/react';
import type { FindReplaceSessionDeps } from '../lib/find-replace-session';

const mocks = vi.hoisted(() => ({
  runFindText: vi.fn(),
  replaceMatch: vi.fn(),
  replaceAllMatches: vi.fn(),
  applyHighlights: vi.fn(),
  clearHighlights: vi.fn(),
}));

vi.mock('../lib/find-replace-session', () => ({
  runFindText: mocks.runFindText,
  replaceMatch: mocks.replaceMatch,
  replaceAllMatches: mocks.replaceAllMatches,
  applyHighlights: mocks.applyHighlights,
  clearHighlights: mocks.clearHighlights,
}));

/** 검색/치환/하이라이트 세션 함수만 스텁한 deps. navigateToFrame은 호출 검증용. */
const makeDeps = (): {
  deps: FindReplaceSessionDeps;
  navigateToFrame: ReturnType<typeof vi.fn>;
  managerTarget: EventTarget;
  mountTarget: EventTarget;
} => {
  const navigateToFrame = vi.fn();
  const managerTarget = new EventTarget();
  const mountTarget = new EventTarget();
  const deps = {
    docElement: {} as FindReplaceSessionDeps['docElement'],
    manager: managerTarget as unknown as FindReplaceSessionDeps['manager'],
    syncPageData: vi.fn(),
    pushSnapshot: vi.fn(),
    navigateToFrame,
    ensureMounted: vi.fn(),
    mountTarget,
  };
  return { deps, navigateToFrame, managerTarget, mountTarget };
};

const match = (overrides: Partial<DocumentTextMatch> = {}): DocumentTextMatch => ({
  pageId: 'page-1',
  frameId: 'frame-1',
  start: 0,
  end: 2,
  text: 'aa',
  ...overrides,
});

describe('useFindReplace', () => {
  beforeEach(() => {
    mocks.runFindText.mockReset();
    mocks.replaceMatch.mockReset();
    mocks.replaceAllMatches.mockReset();
    mocks.applyHighlights.mockReset();
    mocks.clearHighlights.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('라이브 검색: 250ms 디바운스 후 runFindText 호출 + matches/total/activeIndex 갱신', () => {
    vi.useFakeTimers();
    mocks.runFindText.mockReturnValue([match()]);
    const { deps } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    mocks.runFindText.mockClear();

    act(() => {
      result.current.setQuery('a');
    });
    // 디바운스 중에는 아직 검색하지 않는다.
    expect(mocks.runFindText).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(mocks.runFindText).toHaveBeenCalledTimes(1);
    expect(mocks.runFindText).toHaveBeenCalledWith(deps, {
      query: 'a',
      matchCase: false,
      wholeWord: false,
    });
    expect(result.current.matches).toEqual([match()]);
    expect(result.current.total).toBe(1);
    expect(result.current.activeIndex).toBe(0);
  });

  it('enabled: false → 모든 액션 no-op, runFindText 미호출', () => {
    vi.useFakeTimers();
    mocks.runFindText.mockReturnValue([match()]);
    const { deps, navigateToFrame } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: false }));

    act(() => {
      result.current.openFindReplace();
      result.current.findNext();
      result.current.findPrev();
      result.current.replaceCurrent();
      result.current.replaceAll();
      vi.advanceTimersByTime(500);
    });

    expect(result.current.open).toBe(false);
    expect(result.current.matches).toEqual([]);
    expect(mocks.runFindText).not.toHaveBeenCalled();
    expect(mocks.replaceMatch).not.toHaveBeenCalled();
    expect(mocks.replaceAllMatches).not.toHaveBeenCalled();
    expect(navigateToFrame).not.toHaveBeenCalled();
  });

  it('findNext/findPrev 랩어라운드 + navigateToFrame에 활성 매치 pageId/frameId 전달', () => {
    const ms = [
      match({ pageId: 'p1', frameId: 'f1' }),
      match({ pageId: 'p2', frameId: 'f2' }),
      match({ pageId: 'p3', frameId: 'f3' }),
    ];
    mocks.runFindText.mockReturnValue(ms);
    const { deps, navigateToFrame } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    expect(result.current.activeIndex).toBe(0);

    act(() => {
      result.current.findNext();
    });
    expect(result.current.activeIndex).toBe(1);
    expect(navigateToFrame).toHaveBeenLastCalledWith('p2', 'f2');

    act(() => {
      result.current.findNext();
    });
    expect(result.current.activeIndex).toBe(2);

    act(() => {
      result.current.findNext();
    });
    expect(result.current.activeIndex).toBe(0);
    expect(navigateToFrame).toHaveBeenLastCalledWith('p1', 'f1');

    act(() => {
      result.current.findPrev();
    });
    expect(result.current.activeIndex).toBe(2);
    expect(navigateToFrame).toHaveBeenLastCalledWith('p3', 'f3');
  });

  it('replaceCurrent + D-15 오프셋 시프트: start < cutoff인 매치를 건너뛴다', () => {
    const replaced = match({ frameId: 'f1', start: 0, end: 2, text: 'aa' });
    const next = [
      // cutoff = 0 + 2('bb') = 2 → start 1 < 2 이므로 방금 치환 영역 "뒤/내부" → 건너뜀
      match({ frameId: 'f1', start: 1, end: 3, text: 'aa' }),
      // start >= cutoff → 첫 남은 매치
      match({ frameId: 'f1', start: 2, end: 4, text: 'aa' }),
    ];
    mocks.runFindText.mockReturnValue([replaced]);
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: next });
    const { deps } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    act(() => {
      result.current.setReplacement('bb');
    });
    act(() => {
      result.current.replaceCurrent();
    });

    expect(mocks.replaceMatch).toHaveBeenCalledWith(deps, replaced, 'bb', {
      query: '',
      matchCase: false,
      wholeWord: false,
    });
    expect(result.current.matches).toEqual(next);
    expect(result.current.activeIndex).toBe(1);
    expect(result.current.status).toBe('replaced');
    expect(result.current.replacedCount).toBe(1);
  });

  it('replaceCurrent + 치환어가 질의 포함: 삽입된 텍스트 내부 매치를 건너뛴다', () => {
    const replaced = match({ frameId: 'f1', start: 0, end: 2, text: 'aa' });
    // cutoff = 0 + 3('aaa') = 3 → start 0/1은 방금 삽입된 'aaa' 내부, start 3은 이후
    const next = [
      match({ frameId: 'f1', start: 0, end: 2, text: 'aa' }),
      match({ frameId: 'f1', start: 1, end: 3, text: 'aa' }),
      match({ frameId: 'f1', start: 3, end: 5, text: 'aa' }),
    ];
    mocks.runFindText.mockReturnValue([replaced]);
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: next });
    const { deps } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    act(() => {
      result.current.setQuery('aa');
      result.current.setReplacement('aaa');
    });
    act(() => {
      result.current.replaceCurrent();
    });

    expect(mocks.replaceMatch).toHaveBeenCalledWith(deps, replaced, 'aaa', {
      query: 'aa',
      matchCase: false,
      wholeWord: false,
    });
    expect(result.current.activeIndex).toBe(2);
    expect(result.current.status).toBe('replaced');
  });

  it('replaceAll: 세션 반환값으로 replacedCount/status/activeIndex 갱신', () => {
    const ms = [match(), match({ frameId: 'f2', start: 5, end: 7 })];
    mocks.runFindText.mockReturnValue(ms);
    mocks.replaceAllMatches.mockReturnValue({ replacedCount: 2, nextMatches: [] });
    const { deps } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    act(() => {
      result.current.replaceAll();
    });

    expect(mocks.replaceAllMatches).toHaveBeenCalledWith(deps, ms, '', {
      query: '',
      matchCase: false,
      wholeWord: false,
    });
    expect(result.current.replacedCount).toBe(2);
    expect(result.current.status).toBe('replaced-all');
    expect(result.current.activeIndex).toBe(-1);
    expect(result.current.matches).toEqual([]);
  });

  it('close: clearHighlights 호출 + 디바운스 타이머 정리(닫힌 뒤 지연 runFindText 없음)', () => {
    vi.useFakeTimers();
    mocks.runFindText.mockReturnValue([match()]);
    const { deps } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    mocks.runFindText.mockClear();

    act(() => {
      result.current.setQuery('a');
    });
    act(() => {
      result.current.close();
    });

    expect(mocks.clearHighlights).toHaveBeenCalled();
    expect(result.current.open).toBe(false);

    const callsAfterClose = mocks.runFindText.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(mocks.runFindText.mock.calls.length).toBe(callsAfterClose);
  });

  it('D-15 다중 프레임 진행: 중간 프레임 치환 시 앞쪽 프레임으로 역주행하지 않고 다음 타깃으로 진행한다', () => {
    const m1 = match({ pageId: 'p1', frameId: 'f1', start: 0, end: 2 });
    const m2 = match({ pageId: 'p2', frameId: 'f2', start: 0, end: 2 });
    const m3 = match({ pageId: 'p3', frameId: 'f3', start: 0, end: 2 });
    mocks.runFindText.mockReturnValue([m1, m2, m3]);
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: [m1, m3] });
    const { deps, navigateToFrame } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    act(() => {
      result.current.findNext(); // activeIndex = 1 (m2)
    });
    expect(result.current.activeIndex).toBe(1);

    act(() => {
      result.current.replaceCurrent();
    });

    // m1(앞쪽 프레임)이 아니라 m3(뒤쪽 프레임, 인덱스 1)로 진행해야 한다.
    expect(result.current.activeIndex).toBe(1);
    expect(navigateToFrame).toHaveBeenLastCalledWith('p3', 'f3');

    // 마지막 매치 m3를 치환해 남은 매치가 m1뿐이면 랩어라운드로 m1(인덱스 0)으로 이동한다.
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: [m1] });
    act(() => {
      result.current.replaceCurrent();
    });
    expect(result.current.activeIndex).toBe(0);
    expect(navigateToFrame).toHaveBeenLastCalledWith('p1', 'f1');
  });

  it('MOUNT_CHANGE_EVENT 수신 시 applyHighlights 재호출, close 후에는 미호출', () => {
    const ms = [match()];
    mocks.runFindText.mockReturnValue(ms);
    const { deps, mountTarget } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    mocks.applyHighlights.mockClear();

    act(() => {
      mountTarget.dispatchEvent(new CustomEvent(MOUNT_CHANGE_EVENT, { detail: { mountedIds: ['p1'] } }));
    });
    expect(mocks.applyHighlights).toHaveBeenCalledTimes(1);
    expect(mocks.applyHighlights).toHaveBeenCalledWith(deps, ms, 0);

    act(() => {
      result.current.close();
    });
    mocks.applyHighlights.mockClear();
    act(() => {
      mountTarget.dispatchEvent(new CustomEvent(MOUNT_CHANGE_EVENT, { detail: { mountedIds: ['p2'] } }));
    });
    expect(mocks.applyHighlights).not.toHaveBeenCalled();
  });

  it('문서 변경 이벤트(textChange/layoutAdd) 500ms 디바운스 재검색 + 치환 자기 유발 이벤트 억제', () => {
    vi.useFakeTimers();
    const m1 = match({ frameId: 'f1', start: 0, end: 2 });
    const m2 = match({ frameId: 'f2', start: 5, end: 7 });
    mocks.runFindText.mockReturnValue([m1]);
    const { deps, managerTarget } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    // open 직후 예약된 250ms 라이브 검색 타이머를 소진한 뒤 카운터 초기화.
    act(() => {
      vi.advanceTimersByTime(250);
    });
    mocks.runFindText.mockClear();
    mocks.applyHighlights.mockClear();

    // 외부 textChange 발생 → 500ms 후 재검색
    mocks.runFindText.mockReturnValue([m1, m2]);
    act(() => {
      managerTarget.dispatchEvent(new CustomEvent('textChange'));
    });
    expect(mocks.runFindText).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(mocks.runFindText).toHaveBeenCalledTimes(1);
    expect(result.current.matches).toEqual([m1, m2]);

    // replaceCurrent 실행 중 동기 textChange는 억제되어야 한다.
    mocks.runFindText.mockClear();
    mocks.replaceMatch.mockImplementation(() => {
      managerTarget.dispatchEvent(new CustomEvent('textChange'));
      return { replaced: true, nextMatches: [m2] };
    });
    act(() => {
      result.current.replaceCurrent();
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(mocks.runFindText).not.toHaveBeenCalled();
  });

  it('각주 이월 매치: noteId가 프레임 경계를 넘어 같은 콘텐츠 타깃으로 묶인다', () => {
    const n1 = match({ noteId: 'fn-1', frameId: 'tf-a', start: 0, end: 2 });
    const n2 = match({ noteId: 'fn-1', frameId: 'tf-b', start: 6, end: 8 });
    mocks.runFindText.mockReturnValue([n1, n2]);
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: [n2] });
    const { deps, navigateToFrame } = makeDeps();
    const { result } = renderHook(() => useFindReplace(deps, { enabled: true }));

    act(() => {
      result.current.openFindReplace();
    });
    act(() => {
      result.current.replaceCurrent();
    });

    expect(result.current.activeIndex).toBe(0);
    expect(navigateToFrame).toHaveBeenLastCalledWith('page-1', 'tf-b');
  });
});
