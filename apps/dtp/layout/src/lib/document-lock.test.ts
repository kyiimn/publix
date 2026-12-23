import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@publix/core';
import {
  DOCUMENT_LOCK_HEARTBEAT_MS,
  buildDocumentTemplateLockPath,
  createDocumentLockApi,
  createDocumentLockController,
  createDocumentTemplateLockApi,
  createDocumentTemplateLockController,
  getEditorSessionId,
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

describe('lock sessions and template locks', () => {
  it('classifies 403 as forbidden and does not start heartbeat', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    (api.lock as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new ApiError(403, 'Role denied', {}, 'ROLE_DENIED'),
    );
    const controller = createDocumentLockController('doc-forbidden', api);
    const state = await controller.acquire();
    expect(state.status).toBe('forbidden');
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('reports locked-by-other per tab for document templates', async () => {
    vi.useFakeTimers();
    const api = makeApi();
    (api.lock as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new ApiError(409, 'Template locked', {}, 'DOCUMENT_TEMPLATE_LOCKED'),
    );
    const controller = createDocumentTemplateLockController('template-1', api);
    const state = await controller.acquire();
    expect(state.status).toBe('locked-by-other');
    await vi.advanceTimersByTimeAsync(DOCUMENT_LOCK_HEARTBEAT_MS);
    expect(api.heartbeat).not.toHaveBeenCalled();
  });

  it('sends the same editor session id on lock api unlock requests', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(null, { status: 204 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      await createDocumentLockApi().unlock('doc-1');
      await createDocumentTemplateLockApi().unlock('template-1');
      const documentCall = fetchMock.mock.calls[0]!;
      const templateCall = fetchMock.mock.calls[1]!;
      expect(documentCall[0]).toBe('/documents/doc-1/lock');
      expect(templateCall[0]).toBe(buildDocumentTemplateLockPath('template-1'));
      expect(templateCall[0]).toBe('/document-templates/template-1/lock');
      for (const call of [documentCall, templateCall]) {
        expect(call[1]).toMatchObject({ method: 'DELETE' });
        expect(JSON.parse(String(call[1]?.body))).toEqual({
          sessionId: getEditorSessionId(),
        });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
