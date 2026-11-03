import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useEditorUidParamSync } from './use-editor-uid-param-sync';

/**
 * 수동으로 resolve할 수 있는 Promise — 진행 중(pending) open/close를
 * 시뮬레이션해 busy 가드와 완료 후 수렴 동작을 검증한다.
 */
type DeferredBoolean = {
  promise: Promise<boolean>;
  resolve: (ok: boolean) => void;
};

const makeDeferred = (): DeferredBoolean => {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

/** resolve할 수 있는 void Promise — 진행 중(pending) close를 시뮬레이션한다. */
type DeferredVoid = {
  promise: Promise<void>;
  resolve: () => void;
};

const makeVoidDeferred = (): DeferredVoid => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

type HarnessProps = {
  urlUid: string | undefined;
  editingUid: string | null;
  openLayout: (uid: string) => Promise<boolean>;
  closeLayout: () => Promise<void> | void;
  mirrorToUrl: (uid: string | null) => void;
  onAbandonedOpen: (uid: string) => void;
};

/**
 * hook에 전달할 기본 props. 각 mock은 테스트가 공유 ref로 넘겨 재사용한다.
 */
const makeHarnessProps = (overrides: Partial<HarnessProps> = {}): HarnessProps => ({
  urlUid: undefined,
  editingUid: null,
  openLayout: vi.fn(async (): Promise<boolean> => true),
  closeLayout: vi.fn(async (): Promise<void> => {}),
  mirrorToUrl: vi.fn(),
  onAbandonedOpen: vi.fn(),
  ...overrides,
});

/** 마이크로태스크 큐를 모두 소진시킨다. */
const flushMicrotasks = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => {
      setTimeout(r, 0);
    });
  });
};

describe('useEditorUidParamSync', () => {
  it('URL과 state가 모두 비어 있으면 아무 동작도 하지 않는다', () => {
    const openLayout = vi.fn(async (): Promise<boolean> => true);
    const closeLayout = vi.fn(async (): Promise<void> => {});
    const mirrorToUrl = vi.fn();
    const { result } = renderHook(
      () => useEditorUidParamSync({ urlUid: undefined, editingUid: null, openLayout, closeLayout, mirrorToUrl }),
      {},
    );

    expect(openLayout).not.toHaveBeenCalled();
    expect(closeLayout).not.toHaveBeenCalled();
    expect(mirrorToUrl).not.toHaveBeenCalled();
    expect(result.current.isSyncing).toBe(false);
  });

  it('deep link: URL의 uid로 openLayout을 호출하고, 성공 후 mirror한다', async () => {
    const openLayout = vi.fn(async (uid: string): Promise<boolean> => {
      expect(uid).toBe('layout-a');
      return true;
    });
    const mirrorToUrl = vi.fn();
    const { result, rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl }) },
    );

    expect(result.current.isSyncing).toBe(true);
    expect(openLayout).toHaveBeenCalledTimes(1);
    expect(mirrorToUrl).not.toHaveBeenCalled(); // 진행 중에는 mirror 없음

    // 라우트 계약: openLayout 성공 시 editingUid가 설정된다
    rerender(makeHarnessProps({ urlUid: 'layout-a', editingUid: 'layout-a', openLayout, mirrorToUrl }));
    await flushMicrotasks();

    expect(result.current.isSyncing).toBe(false);
    expect(mirrorToUrl).toHaveBeenCalledWith('layout-a');
    expect(openLayout).toHaveBeenCalledTimes(1); // 수렴 후 재호출 없음
  });

  it('StrictMode 이중 effect 실행에도 open API가 중복 호출되지 않는다', () => {
    const openLayout = vi.fn((): Promise<boolean> => makeDeferred().promise);
    const mirrorToUrl = vi.fn();
    renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      {
        initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl }),
        wrapper: React.StrictMode,
      },
    );

    expect(openLayout).toHaveBeenCalledTimes(1);
    expect(mirrorToUrl).not.toHaveBeenCalled();
  });

  it('open 실패 시 실패한 uid가 URL에 남아 있으면 bare로 되돌린다', async () => {
    const openLayout = vi.fn(async (): Promise<boolean> => false);
    const mirrorToUrl = vi.fn();
    const { rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'locked-a', openLayout, mirrorToUrl }) },
    );

    await waitFor(() => {
      expect(mirrorToUrl).toHaveBeenCalledWith(null);
    });

    // 라우트 계약: 실패 리셋으로 URL이 bare로 바뀐다 → 수렴해 종결
    rerender(makeHarnessProps({ urlUid: undefined, editingUid: null, openLayout, mirrorToUrl }));
    await flushMicrotasks();

    expect(openLayout).toHaveBeenCalledTimes(1);
  });

  it('open 진행 중 URL이 다른 uid로 바뀌면 bare 리셋 대신 새 uid로 수렴한다', async () => {
    const deferredA = makeDeferred();
    const deferredB = makeDeferred();
    const openLayout = vi.fn((uid: string): Promise<boolean> =>
      uid === 'layout-a' ? deferredA.promise : deferredB.promise,
    );
    const mirrorToUrl = vi.fn();
    const { rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl }) },
    );

    // open('layout-a') 진행 중 URL이 'layout-b'로 바뀐다
    rerender(makeHarnessProps({ urlUid: 'layout-b', editingUid: null, openLayout, mirrorToUrl }));

    await act(async () => {
      deferredA.resolve(false); // layout-a open 실패 — 하지만 URL은 이미 layout-b
    });
    await waitFor(() => {
      expect(openLayout).toHaveBeenCalledWith('layout-b');
    });
    expect(mirrorToUrl).not.toHaveBeenCalled();

    // 라우트 계약: layout-b open 성공 시 editingUid 설정
    rerender(makeHarnessProps({ urlUid: 'layout-b', editingUid: 'layout-b', openLayout, mirrorToUrl }));
    await act(async () => {
      deferredB.resolve(true);
    });
    await flushMicrotasks();

    expect(openLayout).toHaveBeenCalledTimes(2); // layout-a 1회 + layout-b 1회
  });

  it('URL이 bare로 바뀌면 현재 편집 지면을 닫는다', async () => {
    const closeDeferred = makeVoidDeferred();
    const closeLayout = vi.fn((): Promise<void> => closeDeferred.promise);
    const mirrorToUrl = vi.fn();
    const { rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: undefined, editingUid: 'layout-a', closeLayout, mirrorToUrl }) },
    );

    await waitFor(() => {
      expect(closeLayout).toHaveBeenCalledTimes(1);
    });

    // 라우트 계약: close 완료 시 editingUid가 null로 초기화된다
    rerender(makeHarnessProps({ urlUid: undefined, editingUid: null, closeLayout, mirrorToUrl }));
    await act(async () => {
      closeDeferred.resolve();
    });
    await flushMicrotasks();

    expect(closeLayout).toHaveBeenCalledTimes(1); // 수렴 후 재호출 없음
    // close 완료로 editingUid가 null이 되면 mirror가 URL(bare)을 한 번 더
    // 반영한다 — 실제 라우트에서는 bare→bare 동일 URL navigate no-op이다.
    expect(mirrorToUrl).toHaveBeenCalledWith(null);
  });

  it('다이얼로그 열기: state가 먼저 바뀌고 URL이 나중에 반영되는 transient 동안 close/reopen 루프가 없어야 한다', async () => {
    const openLayout = vi.fn(async (): Promise<boolean> => true);
    const closeLayout = vi.fn(async (): Promise<void> => {});
    const mirrorToUrl = vi.fn();
    const { rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: undefined, editingUid: null, openLayout, closeLayout, mirrorToUrl }) },
    );

    // 다이얼로그 선택 → openLayout 성공 → editingUid만 먼저 커밋된다.
    // mirror navigate는 비동기이므로 URL은 아직 bare인 transient가 존재한다.
    rerender(makeHarnessProps({ urlUid: undefined, editingUid: 'layout-a', openLayout, closeLayout, mirrorToUrl }));
    expect(mirrorToUrl).toHaveBeenCalledWith('layout-a');

    await flushMicrotasks();
    // transient 동안 close가 발동하면 open→close→open 무한 루프가 된다.
    expect(closeLayout).not.toHaveBeenCalled();
    expect(openLayout).not.toHaveBeenCalled();

    // 이어서 mirror navigate가 URL에 반영된다.
    rerender(makeHarnessProps({ urlUid: 'layout-a', editingUid: 'layout-a', openLayout, closeLayout, mirrorToUrl }));
    await flushMicrotasks();

    expect(closeLayout).not.toHaveBeenCalled();
    expect(openLayout).not.toHaveBeenCalled();
    expect(mirrorToUrl).toHaveBeenCalledTimes(1);
  });

  it('다이얼로그 닫기: editingUid가 null로 먼저 바뀌는 transient 동안 reopen 루프가 없어야 한다', async () => {
    const openLayout = vi.fn(async (): Promise<boolean> => true);
    const closeLayout = vi.fn(async (): Promise<void> => {});
    const mirrorToUrl = vi.fn();
    const { rerender } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', editingUid: 'layout-a', openLayout, closeLayout, mirrorToUrl }) },
    );

    // 닫기 완료 → editingUid만 null로 커밋 (URL은 아직 /editor/layout-a인 transient)
    rerender(makeHarnessProps({ urlUid: 'layout-a', editingUid: null, openLayout, closeLayout, mirrorToUrl }));
    expect(mirrorToUrl).toHaveBeenCalledWith(null);

    await flushMicrotasks();
    // transient 동안 같은 지면을 reopen하면 close→open→close 무한 루프가 된다.
    expect(openLayout).not.toHaveBeenCalled();
    expect(closeLayout).not.toHaveBeenCalled();

    // 이어서 mirror navigate가 URL에 반영된다 (bare).
    rerender(makeHarnessProps({ urlUid: undefined, editingUid: null, openLayout, closeLayout, mirrorToUrl }));
    await flushMicrotasks();

    expect(openLayout).not.toHaveBeenCalled();
    expect(closeLayout).not.toHaveBeenCalled();
    expect(mirrorToUrl).toHaveBeenCalledTimes(1);
  });

  it('초기 마운트 시에는 mirror하지 않는다 (deep link URL 보존)', () => {
    const openLayout = vi.fn((): Promise<boolean> => makeDeferred().promise);
    const mirrorToUrl = vi.fn();
    // 새로고침 직후: URL에 uid가 있고 아직 state는 비어 있다
    renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl }) },
    );

    expect(openLayout).toHaveBeenCalledWith('layout-a');
    expect(mirrorToUrl).not.toHaveBeenCalled();
  });

  it('open 완료 전 unmount되면 획득한 lock만 반납하고 URL을 건드리지 않는다', async () => {
    const deferred = makeDeferred();
    const openLayout = vi.fn((): Promise<boolean> => deferred.promise);
    const onAbandonedOpen = vi.fn();
    const mirrorToUrl = vi.fn();
    const { unmount } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl, onAbandonedOpen }) },
    );

    unmount();
    await act(async () => {
      deferred.resolve(true); // unmount 이후 open이 성공적으로 완료됨
    });

    expect(onAbandonedOpen).toHaveBeenCalledWith('layout-a');
    expect(mirrorToUrl).not.toHaveBeenCalled();
  });

  it('open 실패로 완료되었지만 이미 unmount되었으면 리셋/반납 모두 하지 않는다', async () => {
    const deferred = makeDeferred();
    const openLayout = vi.fn((): Promise<boolean> => deferred.promise);
    const onAbandonedOpen = vi.fn();
    const mirrorToUrl = vi.fn();
    const { unmount } = renderHook(
      (p: HarnessProps) => useEditorUidParamSync(p),
      { initialProps: makeHarnessProps({ urlUid: 'layout-a', openLayout, mirrorToUrl, onAbandonedOpen }) },
    );

    unmount();
    await act(async () => {
      deferred.resolve(false);
    });

    expect(onAbandonedOpen).not.toHaveBeenCalled(); // lock을 획득하지 못했다
    expect(mirrorToUrl).not.toHaveBeenCalled();
  });
});