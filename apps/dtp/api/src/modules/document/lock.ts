export const LOCK_TTL_MINUTES = 15;

export type LockLike = {
  isLock: boolean;
  lockExpiresAt: Date | null;
};

export const isLockValid = (doc: LockLike, now: Date): boolean => {
  return doc.isLock && doc.lockExpiresAt !== null && doc.lockExpiresAt.getTime() > now.getTime();
};

export const calcLockExpiresAt = (now: Date): Date =>
  new Date(now.getTime() + LOCK_TTL_MINUTES * 60_000);
