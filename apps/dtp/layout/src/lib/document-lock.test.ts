import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@publix/core';
import {
  DOCUMENT_LOCK_HEARTBEAT_MS,
  createDocumentLockController,
  type DocumentLockApi,
} from './document-lock';

afterEach(() => {
  vi.useRealTimers();
});

const makeApi = (): DocumentLockApi => ({
  lock: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:00:00.000Z' })),
  heartbeat: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:05:00.000Z' })),
  unlock: vi.fn(async () => undefined),
});

describe('createDocumentLockController', () => {
  it('sends heartbeat every 5 minutes and stops on release', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const controller = createDocumentLockController('doc-1', api);

    const state = await controller.acquire();
    expect(state.status).toBe('locked');
    expect(api.lock).toHaveBeenCalledWith('doc-1');

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).toHaveBeenCalledTimes(2);

    await controller.release();
    expect(api.unlock).toHaveBeenCalledWith('doc-1');
    expect(controller.getState().status).toBe('idle');

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).toHaveBeenCalledTimes(2);
  });

  it('reports locked-by-other on 409 DOCUMENT_LOCKED and does not start heartbeat', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    (api.lock as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new ApiError(409, 'Document is locked by another user', {}, 'DOCUMENT_LOCKED'),
    );
    const states: string[] = [];
    const controller = createDocumentLockController('doc-1', api, {
      onStateChange: (state) => states.push(state.status),
    });

    const state = await controller.acquire();
    expect(state.status).toBe('locked-by-other');
    expect(states).toContain('locked-by-other');

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).not.toHaveBeenCalled();

    await controller.release();
    expect(api.unlock).not.toHaveBeenCalled();
  });

  it('marks error state when the lock request fails unexpectedly', async () => {
    const api = makeApi();
    (api.lock as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('network error'));
    const controller = createDocumentLockController('doc-1', api);
    const state = await controller.acquire();
    expect(state.status).toBe('error');
  });

  it('reports immutable on 409 EDITION_IMMUTABLE without starting heartbeat', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    (api.lock as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new ApiError(409, 'Immutable edition', {}, 'EDITION_IMMUTABLE'),
    );
    const controller = createDocumentLockController('doc-1', api);
    const state = await controller.acquire();
    expect(state.status).toBe('immutable');
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('handles StrictMode release-during-acquire without leaking heartbeat timers', async () => {
    vi.useFakeTimers();
    let resolveLock: ((value: { lockExpiresAt: string }) => void) | undefined;
    let markStarted: (() => void) | undefined;
    const lockStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const api: DocumentLockApi = {
      lock: vi.fn(
        () =>
          new Promise<{ lockExpiresAt: string }>((resolve) => {
            resolveLock = resolve;
            markStarted?.();
          }),
      ),
      heartbeat: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:05:00.000Z' })),
      unlock: vi.fn(async () => undefined),
    };
    const controller = createDocumentLockController('doc-1', api);
    const acquirePromise = controller.acquire();
    await lockStarted;
    const releasePromise = controller.release();
    expect(resolveLock).toBeTypeOf('function');
    resolveLock?.({ lockExpiresAt: '2026-12-19T01:00:00.000Z' });
    await acquirePromise;
    await releasePromise;

    expect(api.unlock).toHaveBeenCalledWith('doc-1');
    expect(controller.getState().status).toBe('idle');
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS * 2);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('cancels queued acquire immediately if released before the lock call starts', async () => {
    vi.useFakeTimers();
    const api: DocumentLockApi = {
      lock: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:00:00.000Z' })),
      heartbeat: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:05:00.000Z' })),
      unlock: vi.fn(async () => undefined),
    };
    const controller = createDocumentLockController('doc-cancel', api);
    const acquirePromise = controller.acquire();
    await controller.release();
    await acquirePromise;

    expect(api.lock).not.toHaveBeenCalled();
    expect(controller.getState().status).toBe('idle');
  });

  it('stops heartbeat and sets error state after 3 consecutive failures', async () => {
    vi.useFakeTimers();
    const api: DocumentLockApi = {
      lock: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:00:00.000Z' })),
      heartbeat: vi.fn(async () => {
        throw new Error('Network error');
      }),
      unlock: vi.fn(async () => undefined),
    };
    const controller = createDocumentLockController('doc-hb-fail', api);
    await controller.acquire();

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS * 3);
    expect(api.heartbeat).toHaveBeenCalledTimes(3);
    expect(controller.getState().status).toBe('error');

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS * 2);
    expect(api.heartbeat).toHaveBeenCalledTimes(3);
  });

  it('stops heartbeat and switches to locked-by-other on 409 during heartbeat', async () => {
    vi.useFakeTimers();
    const api: DocumentLockApi = {
      lock: vi.fn(async () => ({ lockExpiresAt: '2026-12-19T01:00:00.000Z' })),
      heartbeat: vi.fn(async () => {
        throw new ApiError(409, 'Locked', {}, 'DOCUMENT_LOCKED');
      }),
      unlock: vi.fn(async () => undefined),
    };
    const controller = createDocumentLockController('doc-hb-409', api);
    await controller.acquire();

    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(controller.getState().status).toBe('locked-by-other');
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS * 2);
    expect(api.heartbeat).toHaveBeenCalledTimes(1);
  });
});
