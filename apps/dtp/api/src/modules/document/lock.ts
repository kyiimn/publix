export const LOCK_TTL_MINUTES = 15;

export type LockLike = {
  isLock: boolean;
  lockExpiresAt: Date | null;
};

export const isLockValid = (doc: LockLike, now: Date): boolean => {
  return doc.isLock && doc.lockExpiresAt !== null && doc.lockExpiresAt.getTime() > now.getTime();
};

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
