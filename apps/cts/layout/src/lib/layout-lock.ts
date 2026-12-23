/**
 * Module-level layout lock state manager.
 *
 * The editor and ad-editor routes open (lock) a layout via the API when
 * navigating to a page. This module tracks which layout is currently
 * locked by the user's browser session so we can:
 *
 * 1. Close (unlock) the **previous** layout when navigating to a different
 *    editor page (URL change from `/editor/A` → `/editor/B` or
 *    `/ad-editor/A` → `/ad-editor/B`).
 * 2. Close the layout when leaving the editor section entirely
 *    (URL change from `/editor/A` → `/planner`).
 * 3. Close the layout on browser tab close / page hide (`pagehide` event).
 *
 * The key insight: the URL is the authoritative trigger. React component
 * lifecycle (`useEffect` cleanup) is **not** used so React StrictMode
 * double-mounting in development cannot release the lock spuriously.
 */

import { fetchApi, createLogger } from '@publix/core';

const logger = createLogger('LayoutLock');

/**
 * The two editor kinds that can hold a layout lock.
 */
export type LayoutLockKind = 'editor' | 'ad-editor';

/**
 * Opaque key identifying the API section (used to build the close endpoint).
 * Kept as a union rather than a generic string so typos surface at compile time.
 */
const KIND_TO_SECTION: Record<LayoutLockKind, string> = {
  'editor': 'editor/page-layout',
  'ad-editor': 'ad-editor/ad-layout',
};

/**
 * Internal representation of the currently held lock.
 */
type LockState = {
  /** Which editor kind owns the lock. */
  kind: LayoutLockKind;
  /** UID of the layout (PageLayout.uid or AdLayout.uid). */
  uid: string;
  /** The pathname at which the lock was acquired, for diagnostics. */
  pathname: string;
};

/** Current lock state, or `null` when nothing is locked. */
let lock: LockState | null = null;

/**
 * Build the close endpoint for a given kind.
 *
 * @param kind - Editor kind
 * @param uid - Layout UID
 * @returns Close API endpoint path
 * @example
 * closeEndpoint('editor', 'abc-123') // '/editor/page-layout/abc-123/close'
 */
const closeEndpoint = (kind: LayoutLockKind, uid: string): string =>
  `/${KIND_TO_SECTION[kind]}/${uid}/close`;

/** @see closeEndpoint – open counterpart: `/${section}/${uid}/open` */
const openEndpoint = (kind: LayoutLockKind, uid: string): string =>
  `/${KIND_TO_SECTION[kind]}/${uid}/open`;

/**
 * Fire-and-forget close request. Logs failures but does not throw so
 * callers never need to await or try/catch.
 *
 * @param kind - Editor kind
 * @param uid - Layout UID
 * @param reason - Why the close is happening, for logging only
 * @returns Resolves when the request completes (or fails)
 */
const sendClose = async (kind: LayoutLockKind, uid: string, reason: string): Promise<void> => {
  try {
    await fetchApi(closeEndpoint(kind, uid), { method: 'POST', keepalive: true });
    logger.debug('lock released', { kind, uid, reason });
  } catch (err) {
    logger.warn('failed to release lock', { kind, uid, reason, error: err });
  }
}

/**
 * Register a newly acquired lock.
 *
 * If a different lock is currently held, it is released first. This is the
 * common case when the user navigates from one editor page to another
 * (e.g. clicking a page in the "열기" dialog).
 *
 * If the **same** lock is re-registered (e.g. a navigation that ends up on
 * the same URL, or a React StrictMode remount), the existing lock is kept
 * and no API call is made.
 *
 * @param kind - Editor kind
 * @param uid - Layout UID
 * @param pathname - The route pathname at which the lock was acquired
 * @example
 * // Called from the editor/$uid loader after the open API succeeds:
 * setLock('editor', 'pl-abc-123', '/editor/pl-abc-123');
 */
export const setLock = (kind: LayoutLockKind, uid: string, pathname: string): void => {
  const current = lock;
  if (current && current.kind === kind && current.uid === uid) {
    logger.debug('lock re-registered (same lock, no-op)', { kind, uid });
    return;
  }
  if (current) {
    void sendClose(current.kind, current.uid, `replaced by ${kind}/${uid}`);
  }
  lock = { kind, uid, pathname };
  logger.debug('lock acquired', { kind, uid, pathname });
};

/**
 * Explicitly clear the in-memory lock state without calling the close API.
 *
 * Call this from explicit close actions (close button, copy-to-edition,
 * unlock) where the component has already called the close endpoint
 * itself, or where the lock is known to be released by another API call
 * (e.g. `save` auto-unlocks on the server).
 *
 * @example
 * // handleClose (close button):
 * await fetchApi(`/editor/page-layout/${uid}/close`, { method: 'POST', keepalive: true });
 * clearLock('editor', uid);
 * navigate({ to: '/editor/{-$uid}', params: { uid: undefined } });
 */
export const clearLock = (kind: LayoutLockKind, uid: string): void => {
  const current = lock;
  if (current && current.kind === kind && current.uid === uid) {
    lock = null;
    logger.debug('lock cleared (explicit)', { kind, uid });
    return;
  }
  if (current) {
    logger.warn('clearLock mismatch', {
      current: { kind: current.kind, uid: current.uid },
      requested: { kind, uid },
    });
  }
};

/**
 * Release the current lock if it exists and does not match the given
 * (kind, uid). Used by `__root.tsx`'s URL watcher: when the pathname
 * changes away from an editor page, any held lock that is not the
 * newly-entered one is released.
 *
 * @param kindOrNull - The kind of the page being navigated TO, or `null`
 *                     if leaving the editor section entirely
 * @param uidOrNull - The UID of the page being navigated TO, or `null`
 * @example
 * // Navigating to /planner (leaving editor):
 * closeLockIfDifferent(null, null);
 * // Navigating from /editor/A to /editor/B:
 * closeLockIfDifferent('editor', 'B');
 */
export const closeLockIfDifferent = (
  kindOrNull: LayoutLockKind | null,
  uidOrNull: string | null,
): void => {
  const current = lock;
  if (!current) return;
  if (current.kind === kindOrNull && current.uid === uidOrNull) {
    logger.debug('lock kept (matches destination)', { kind: kindOrNull, uid: uidOrNull });
    return;
  }
  void sendClose(current.kind, current.uid, `navigated to ${kindOrNull ?? 'non-editor'}/${uidOrNull ?? '-'}`);
  lock = null;
};

/**
 * 현재 보유한 lock이 목적지 편집 종류와 **다른 종류**일 때만 해제한다.
 *
 * 지면편집↔광고지면편집 cross-kind 이동(예: `/editor/<uid>` → `/ad-editor`) 시
 * 기존 lock이 서버에 남아 다른 사용자의 편집을 차단하는 것을 방지한다.
 * 같은 kind로의 이동(uid 전환 포함)은 각 라우트 컴포넌트의
 * `transitionLock`/`handleClose`가 소유하므로 여기서는 건드리지 않는다.
 *
 * @param destKind - 이동하는 목적지 편집 종류
 * @returns void — 해제 요청은 fire-and-forget이며 실패는 경고 로그로만 남는다
 * @throws 없음 — close API 실패가 throw되지 않는다
 * @example
 * // __root.tsx URL 감시자: /editor/<uid> → /ad-editor 이동 감지 시
 * closeLockOfOtherKind('ad-editor'); // 보유 중인 'editor' lock이 서버에서 해제된다
 */
export const closeLockOfOtherKind = (destKind: LayoutLockKind): void => {
  const current = lock;
  if (!current || current.kind === destKind) return;
  void sendClose(current.kind, current.uid, `navigated to ${destKind} section`);
  lock = null;
};

/**
 * Release the current lock if it exists. Called on `pagehide` so the server
 * releases the lock when the user actually leaves the page or closes the tab
 * (avoiding premature release if a `beforeunload` prompt is cancelled).
 *
 * @example
 * window.addEventListener('pagehide', closeLock);
 */
export const closeLock = (): void => {
  const current = lock;
  if (!current) return;
  void sendClose(current.kind, current.uid, 'page unload');
  lock = null;
};

/**
 * Release the previous lock and acquire a new one in a single sequential
 * operation. Used by the merged editor routes when the user transitions
 * from one layout to another (e.g. copy-to-edition) without a URL change.
 *
 * Closes the previous layout's server-side lock, then opens the next
 * layout to acquire a server-side lock, and finally updates the
 * in-memory lock state. This ensures the server has released the old
 * lock before the new one is acquired, preventing transient
 * "locked by another user" errors.
 *
 * @param kind - Editor kind (both the old and new lock share this kind)
 * @param prevUid - UID of the layout to release
 * @param nextUid - UID of the layout to acquire
 * @param pathname - The route pathname at which the new lock is acquired
 * @returns The open API response (layout uid, status, pageData)
 *
 * @example
 * // copy-to-edition transitions from layout A to layout B:
 * const openResult = await transitionLock('ad-editor', 'uid-a', 'uid-b', '/ad-editor');
 */
export const transitionLock = async <T extends Record<string, unknown>>(
  kind: LayoutLockKind,
  prevUid: string,
  nextUid: string,
  pathname: string,
): Promise<T | undefined> => {
  await sendClose(kind, prevUid, `transition to ${nextUid}`);
  const openResult = await fetchApi<T>(openEndpoint(kind, nextUid), { method: 'POST' });
  lock = { kind, uid: nextUid, pathname };
  logger.debug('lock transitioned', { kind, prevUid, nextUid });
  return openResult;
};

/**
 * Read the current lock state, primarily for diagnostics.
 *
 * @returns The current lock or `null`
 */
export const peekLock = (): LockState | null => {
  return lock;
};