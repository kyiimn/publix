import { ApiError, fetchApi, getApiOrigin } from '@publix/core';

/** 문서 편집 잠금 heartbeat 주기 (5분 — 서버 TTL 15분의 1/3). */
export const DOCUMENT_LOCK_HEARTBEAT_MS = 5 * 60 * 1000;
const MAX_CONSECUTIVE_HEARTBEAT_FAILURES = 3;

const EDITOR_SESSION_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

export const getEditorSessionId = (): string => EDITOR_SESSION_ID;

export type DocumentLockApi = {
  lock: (documentUid: string) => Promise<{ lockExpiresAt: string }>;
  heartbeat: (documentUid: string) => Promise<{ lockExpiresAt: string }>;
  unlock: (documentUid: string) => Promise<void>;
};

export type DocumentLockState = {
  status: 'idle' | 'locked' | 'locked-by-other' | 'immutable' | 'forbidden' | 'error';
  lockExpiresAt: string | null;
};

export type DocumentLockController = {
  acquire: () => Promise<DocumentLockState>;
  release: () => Promise<void>;
  getState: () => DocumentLockState;
};

export const buildDocumentLockPath = (documentUid: string): string =>
  `/documents/${encodeURIComponent(documentUid)}/lock`;

export const buildDocumentTemplateLockPath = (templateUid: string): string =>
  `/document-templates/${encodeURIComponent(templateUid)}/lock`;

const sessionBody = (): string => JSON.stringify({ sessionId: getEditorSessionId() });

const lockQueues = new Map<string, Promise<void>>();

const enqueueLockOp = <T>(lockPath: string, task: () => Promise<T>): Promise<T> => {
  const prev = lockQueues.get(lockPath) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  lockQueues.set(
    lockPath,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
};

const createSessionLockApi = (lockPathFor: (uid: string) => string): DocumentLockApi => ({
  lock: async (uid) => {
    const res = await fetchApi<{ lockExpiresAt: string }>(lockPathFor(uid), {
      method: 'POST',
      body: sessionBody(),
    });
    if (res === undefined) throw new Error('Empty lock response');
    return res;
  },
  heartbeat: async (uid) => {
    const res = await fetchApi<{ lockExpiresAt: string }>(`${lockPathFor(uid)}/heartbeat`, {
      method: 'POST',
      body: sessionBody(),
    });
    if (res === undefined) throw new Error('Empty heartbeat response');
    return res;
  },
  unlock: async (uid) => {
    await fetchApi<void>(lockPathFor(uid), { method: 'DELETE', body: sessionBody() });
  },
});

/** `fetchApi` 기반 기본 잠금 API. */
export const createDocumentLockApi = (): DocumentLockApi =>
  createSessionLockApi(buildDocumentLockPath);

export const createDocumentTemplateLockApi = (): DocumentLockApi =>
  createSessionLockApi(buildDocumentTemplateLockPath);

export const releaseEditorLockOnUnload = (lockPath: string): void => {
  const origin = getApiOrigin();
  void fetch(`${origin}${lockPath}`, {
    method: 'DELETE',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: sessionBody(),
  }).catch(() => undefined);
};

type LockControllerConfig = {
  lockedCode: string;
  immutableCode?: string;
};

const isLockedByOtherError = (error: unknown, code: string): boolean =>
  error instanceof ApiError && error.status === 409 && error.code === code;

const isImmutableError = (error: unknown, code: string | undefined): boolean =>
  code !== undefined && error instanceof ApiError && error.status === 409 && error.code === code;

const isForbiddenError = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403;

const classifyLockError = (error: unknown, config: LockControllerConfig): DocumentLockState['status'] => {
  if (isLockedByOtherError(error, config.lockedCode)) return 'locked-by-other';
  if (isImmutableError(error, config.immutableCode)) return 'immutable';
  if (isForbiddenError(error)) return 'forbidden';
  return 'error';
};

export type DocumentLockControllerOptions = {
  heartbeatIntervalMs?: number;
  onStateChange?: (state: DocumentLockState) => void;
};

const createLockController = (
  resourceUid: string,
  api: DocumentLockApi,
  options: DocumentLockControllerOptions,
  config: LockControllerConfig,
): DocumentLockController => {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DOCUMENT_LOCK_HEARTBEAT_MS;
  const lockKey = `${config.lockedCode}:${resourceUid}`;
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
      const res = await api.heartbeat(resourceUid);
      if (activeGen !== generation || state.status !== 'locked') return;
      consecutiveFailures = 0;
      setState({ status: 'locked', lockExpiresAt: res.lockExpiresAt });
    } catch (error) {
      if (activeGen !== generation) return;
      const status = classifyLockError(error, config);
      if (status === 'locked-by-other' || status === 'immutable' || status === 'forbidden') {
        stopTimer();
        setState({ status, lockExpiresAt: null });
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
    return enqueueLockOp(lockKey, async (): Promise<DocumentLockState> => {
      if (myGen !== generation) return state;
      try {
        const res = await api.lock(resourceUid);
        if (myGen !== generation) {
          try {
            await api.unlock(resourceUid);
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
        setState({ status: classifyLockError(error, config), lockExpiresAt: null });
        return state;
      }
    });
  };

  const release = (): Promise<void> => {
    generation += 1;
    stopTimer();
    const wasLocked = state.status === 'locked';
    setState({ status: 'idle', lockExpiresAt: null });
    return enqueueLockOp(lockKey, async (): Promise<void> => {
      if (wasLocked) {
        try {
          await api.unlock(resourceUid);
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
): DocumentLockController =>
  createLockController(documentUid, api, options, {
    lockedCode: 'DOCUMENT_LOCKED',
    immutableCode: 'EDITION_IMMUTABLE',
  });

export const createDocumentTemplateLockController = (
  templateUid: string,
  api: DocumentLockApi,
  options: DocumentLockControllerOptions = {},
): DocumentLockController =>
  createLockController(templateUid, api, options, {
    lockedCode: 'DOCUMENT_TEMPLATE_LOCKED',
  });
