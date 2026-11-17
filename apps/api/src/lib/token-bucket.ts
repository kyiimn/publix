/**
 * In-memory token bucket shared by every rate limiter in the API.
 *
 * A single implementation exists so burst/refill math, key bookkeeping, and
 * idle eviction cannot drift between the pre-auth IP limiter and the
 * authenticated per-grant limiter.
 *
 * @example
 * ```typescript
 * const bucket = createTokenBucket({ capacity: 60, refillPerMinute: 60 });
 * if (!bucket.take(req.ip)) {
 *   // 429
 * }
 * ```
 */

/** Construction options for {@link createTokenBucket}. */
export type TokenBucketOptions = {
  /** Maximum tokens one key may hold (burst size). Must be at least 1. */
  capacity: number;
  /** Tokens replenished per minute; `0` disables refill entirely. */
  refillPerMinute: number;
  /** Idle lifetime before an exhausted bucket may be dropped. Default 30 min. */
  idleTtlMs?: number;
};

/** A keyed token bucket. All timestamps are epoch milliseconds. */
export type TokenBucket = {
  /**
   * Attempts to consume one token for `key`.
   *
   * @param key - Bucket identity (IP, grant uid, …).
   * @param nowMs - Clock override for deterministic tests.
   * @returns `true` when the request is allowed, `false` when it must be rejected.
   */
  take: (key: string, nowMs?: number) => boolean;
  /**
   * Reads the currently available token count without consuming.
   *
   * @param key - Bucket identity.
   * @param nowMs - Clock override for deterministic tests.
   * @returns Available tokens after refill, never below 0.
   */
  peek: (key: string, nowMs?: number) => number;
  /**
   * Drops idle buckets that are indistinguishable from a fresh one.
   *
   * Only buckets refilled to full capacity are evicted. Dropping a partially
   * refilled bucket would reset it to `capacity` and let a caller escape the
   * limit, which is why eviction is gated on completeness.
   *
   * @param nowMs - Clock override for deterministic tests.
   * @returns Number of removed buckets.
   */
  sweep: (nowMs?: number) => number;
  /**
   * Counts tracked keys. Intended for tests and observability.
   *
   * @returns Number of live bucket entries.
   */
  size: () => number;
};

/** Default idle lifetime for the eviction sweep. */
const DEFAULT_IDLE_TTL_MS = 30 * 60_000;

/**
 * Opportunistic sweep threshold. A limiter must not grow without bound when a
 * long-lived process sees many short-lived keys.
 */
const SWEEP_THRESHOLD = 4096;

type BucketState = {
  tokens: number;
  updatedAt: number;
};

/**
 * Creates a token bucket.
 *
 * @param options - Capacity, refill rate, and optional idle TTL.
 * @param now - Clock injection point; defaults to `Date.now`.
 * @returns A bucket instance with `take`/`peek`/`sweep`/`size`.
 *
 * @example
 * ```typescript
 * let clock = 0;
 * const bucket = createTokenBucket({ capacity: 1, refillPerMinute: 60 }, () => clock);
 * bucket.take("ip");           // true
 * bucket.take("ip");           // false
 * clock += 1000;               // one token refills after 1s at 60/min
 * bucket.take("ip");           // true
 * ```
 */
export const createTokenBucket = (
  options: TokenBucketOptions,
  now: () => number = Date.now,
): TokenBucket => {
  const capacity = Number.isFinite(options.capacity)
    ? Math.max(1, Math.floor(options.capacity))
    : 1;
  const refillPerMinute = Number.isFinite(options.refillPerMinute)
    ? Math.max(0, options.refillPerMinute)
    : 0;
  const msPerToken = refillPerMinute === 0 ? Number.POSITIVE_INFINITY : 60_000 / refillPerMinute;
  const idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
  const buckets = new Map<string, BucketState>();

  const refilledTokens = (state: BucketState, nowMs: number): number => {
    const elapsed = nowMs - state.updatedAt;
    if (elapsed <= 0 || msPerToken === Number.POSITIVE_INFINITY) return state.tokens;
    return Math.min(capacity, state.tokens + elapsed / msPerToken);
  };

  const sweep = (nowMs: number = now()): number => {
    let removed = 0;
    for (const [key, state] of buckets) {
      if (nowMs - state.updatedAt < idleTtlMs) continue;
      if (refilledTokens(state, nowMs) < capacity) continue;
      buckets.delete(key);
      removed += 1;
    }
    return removed;
  };

  const take = (key: string, nowMs: number = now()): boolean => {
    if (buckets.size > SWEEP_THRESHOLD) sweep(nowMs);

    const state = buckets.get(key);
    if (state === undefined) {
      buckets.set(key, { tokens: capacity - 1, updatedAt: nowMs });
      return true;
    }

    const available = refilledTokens(state, nowMs);
    state.updatedAt = nowMs;

    if (available < 1) {
      state.tokens = available;
      return false;
    }

    state.tokens = available - 1;
    return true;
  };

  const peek = (key: string, nowMs: number = now()): number => {
    const state = buckets.get(key);
    if (state === undefined) return capacity;
    return refilledTokens(state, nowMs);
  };

  return { take, peek, sweep, size: (): number => buckets.size };
};
