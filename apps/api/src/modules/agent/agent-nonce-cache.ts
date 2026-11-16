const NONCE_TTL_MS = 5 * 60_000;

const seen = new Map<string, number>();

/**
 * Single-use nonce guard for agent token exchange (in-memory, single instance).
 *
 * Entries expire lazily so a long-running process does not accumulate nonces
 * forever. Multi-instance deployments need a shared store (out of scope, D-12).
 *
 * @param keyId - Credential key the nonce belongs to.
 * @param nonce - Client-supplied nonce string.
 * @returns `true` when the nonce is fresh, `false` when it was already used.
 *
 * @example
 * ```typescript
 * if (!consumeNonce(keyId, nonce)) throw new HttpError(401, "Replay", ErrorCode.INVALID_TOKEN);
 * ```
 */
export const consumeNonce = (keyId: string, nonce: string): boolean => {
  const now = Date.now();
  for (const [key, expiresAt] of seen) {
    if (expiresAt <= now) seen.delete(key);
  }
  const composite = `${keyId}:${nonce}`;
  if (seen.has(composite)) return false;
  seen.set(composite, now + NONCE_TTL_MS);
  return true;
};
