import { ApiError, fetchApi } from '@publix/core';

/** 문서 편집 잠금 heartbeat 주기 (5분 — 서버 TTL 15분의 1/3). */
export const DOCUMENT_LOCK_HEARTBEAT_MS = 5 * 60 * 1000;
const MAX_CONSECUTIVE_HEARTBEAT_FAILURES = 3;

export type DocumentLockApi = {
  lock: (documentUid: string) => Promise<{ lockExpiresAt: string }>;
  heartbeat: (documentUid: string) => Promise<{ lockExpiresAt: string }>;
  unlock: (documentUid: string) => Promise<void>;
};

export type DocumentLockState = {
  status: 'idle' | 'locked' | 'locked-by-other' | 'immutable' | 'error';
  lockExpiresAt: string | null;
};

export type DocumentLockController = {
  acquire: () => Promise<DocumentLockState>;
  release: () => Promise<void>;
  getState: () => DocumentLockState;
};

/** 문서 편집 잠금 API URL 경로. */
export const buildDocumentLockPath = (documentUid: string): string =>
  `/documents/${encodeURIComponent(documentUid)}/lock`;

const lockQueues = new Map<string, Promise<void>>();

const enqueueLockOp = <T>(documentUid: string, task: () => Promise<T>): Promise<T> => {
  const prev = lockQueues.get(documentUid) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  lockQueues.set(
    documentUid,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
};

/** `fetchApi` 기반 기본 잠금 API. */
export const createDocumentLockApi = (): DocumentLockApi => ({
  lock: async (documentUid) => {
    const res = await fetchApi<{ lockExpiresAt: string }>(buildDocumentLockPath(documentUid), {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (res === undefined) throw new Error('Empty lock response');
    return res;
  },
  heartbeat: async (documentUid) => {
    const res = await fetchApi<{ lockExpiresAt: string }>(
      `${buildDocumentLockPath(documentUid)}/heartbeat`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    if (res === undefined) throw new Error('Empty heartbeat response');
    return res;
  },
  unlock: async (documentUid) => {
    await fetchApi<void>(buildDocumentLockPath(documentUid), { method: 'DELETE' });
  },
});

const isLockedByOtherError = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status === 409 &&
  error.code === 'DOCUMENT_LOCKED';

const isImmutableError = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status === 409 &&
  error.code === 'EDITION_IMMUTABLE';

const classifyLockError = (error: unknown): DocumentLockState['status'] => {
  if (isLockedByOtherError(error)) return 'locked-by-other';
  if (isImmutableError(error)) return 'immutable';
  return 'error';
};

export type DocumentLockControllerOptions = {
  heartbeatIntervalMs?: number;
  onStateChange?: (state: DocumentLockState) => void;
};

/**
 * 문서 편집 잠금 컨트롤러를 생성한다.
 *
 * - `acquire()`: 잠금 획득 후 `heartbeatIntervalMs`(기본 5분)마다 heartbeat를 전송한다.
 * - `release()`: heartbeat 타이머를 중지하고 잠금을 해제한다. StrictMode 등으로
 *   `acquire()` 응답 대기 중 `release()`가 호출되어도 인터벌이 누수되지 않는다.
 * - 다른 사용자의 잠금(409 `DOCUMENT_LOCKED`)은 `locked-by-other`,
 *   불변 발행단위(409 `EDITION_IMMUTABLE`)는 `immutable` 상태로 노출한다.
 *
 * @param documentUid - 대상 문서 UID
 * @param api - 잠금 API (주입 가능)
 * @param options - heartbeat 주기·상태 변경 콜백
 * @returns 잠금 컨트롤러
 */
export const createDocumentLockController = (
  documentUid: string,
  api: DocumentLockApi,
  options: DocumentLockControllerOptions = {},
): DocumentLockController => {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DOCUMENT_LOCK_HEARTBEAT_MS;
  let state: DocumentLockState = { status: 'idle', lockExpiresAt: null };
  let timer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;
  let consecutiveFailures = 0;

  const setState = (next: DocumentLockState): void => {
    state = next;
    options.onStateChange?.(next);
  };

  const stopTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const runHeartbeat = async (activeGen: number): Promise<void> => {
    if (activeGen !== generation || state.status !== 'locked') return;
    try {
      const res = await api.heartbeat(documentUid);
      if (activeGen !== generation || state.status !== 'locked') return;
      consecutiveFailures = 0;
      setState({ status: 'locked', lockExpiresAt: res.lockExpiresAt });
    } catch (error) {
      if (activeGen !== generation) return;
      if (isLockedByOtherError(error) || isImmutableError(error)) {
        stopTimer();
        setState({ status: classifyLockError(error), lockExpiresAt: null });
        return;
      }
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_HEARTBEAT_FAILURES) {
        stopTimer();
        setState({ status: 'error', lockExpiresAt: null });
      }
    }
  };

  const acquire = (): Promise<DocumentLockState> => {
    const myGen = ++generation;
    consecutiveFailures = 0;
    return enqueueLockOp(documentUid, async (): Promise<DocumentLockState> => {
      if (myGen !== generation) return state;
      try {
        const res = await api.lock(documentUid);
        if (myGen !== generation) {
          // Released while lock request was in flight — unlock immediately without starting timer.
          try {
            await api.unlock(documentUid);
          } catch {
            // best-effort release
          }
          return state;
        }
        setState({ status: 'locked', lockExpiresAt: res.lockExpiresAt });
        stopTimer();
        timer = setInterval(() => {
          void runHeartbeat(myGen);
        }, heartbeatIntervalMs);
        return state;
      } catch (error) {
        if (myGen !== generation) return state;
        stopTimer();
        setState({ status: classifyLockError(error), lockExpiresAt: null });
        return state;
      }
    });
  };

  const release = (): Promise<void> => {
    generation += 1;
    stopTimer();
    const wasLocked = state.status === 'locked';
    setState({ status: 'idle', lockExpiresAt: null });
    return enqueueLockOp(documentUid, async (): Promise<void> => {
      if (wasLocked) {
        try {
          await api.unlock(documentUid);
        } catch {
          // best-effort release on unmount
        }
      }
    });
  };

  return {
    acquire,
    release,
    getState: () => state,
  };
};
