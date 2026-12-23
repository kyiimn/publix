export const LOCK_TTL_MINUTES = 15;

export type LockLike = {
  isLock: boolean;
  lockExpiresAt: Date | null;
  lockUserUid?: string | null;
  lockSessionId?: string | null;
};

export const isLockValid = (doc: LockLike, now: Date): boolean => {
  return doc.isLock && doc.lockExpiresAt !== null && doc.lockExpiresAt.getTime() > now.getTime();
};

/**
 * Whether the lock is currently owned by the exact user tab(editor session).
 *
 * @param doc - Row carrying lock columns.
 * @param userUid - Authenticated user UID.
 * @param sessionId - Tab session identifier, when the caller supplied one.
 * @param now - Reference time.
 * @returns `true` only when the lock is live and held by this user session.
 * @throws This function does not throw.
 */
export const isLockOwnedBySession = (
  doc: LockLike,
  userUid: string,
  sessionId: string | undefined,
  now: Date,
): boolean =>
  isLockValid(doc, now) &&
  doc.lockUserUid === userUid &&
  sessionId !== undefined &&
  doc.lockSessionId === sessionId;

/**
 * Projects a document's lock columns to response fields, reporting expired locks as unlocked.
 *
 * Abnormal editor exits leave `isLock = true` in the row until another user locks it,
 * so list responses must never expose the raw flag.
 *
 * @param doc - Document lock columns.
 * @param now - Reference time.
 * @returns Lock response fields; all cleared when the lock is not live.
 * @throws This function does not throw.
 */
export const formatLiveLock = (
  doc: LockLike & { lockUserUid: string | null },
  now: Date,
): { isLock: boolean; lockUserUid: string | null; lockExpiresAt: string | null } =>
  isLockValid(doc, now)
    ? {
        isLock: true,
        lockUserUid: doc.lockUserUid,
        lockExpiresAt: doc.lockExpiresAt?.toISOString() ?? null,
      }
    : { isLock: false, lockUserUid: null, lockExpiresAt: null };

export const calcLockExpiresAt = (now: Date): Date =>
  new Date(now.getTime() + LOCK_TTL_MINUTES * 60_000);
