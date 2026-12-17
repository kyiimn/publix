import { describe, expect, it } from 'vitest';
import { createTokenBucket } from './token-bucket.js';

const createClock = (start = 0) => {
  let current = start;
  return {
    now: (): number => current,
    advance: (ms: number): void => {
      current += ms;
    },
  };
};

describe('createTokenBucket', () => {
  it('allows a burst up to capacity and rejects the next request', () => {
    const bucket = createTokenBucket({ capacity: 3, refillPerMinute: 60 }, () => 0);

    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(false);
  });

  it('refills at the configured per-minute rate', () => {
    const clock = createClock();
    const bucket = createTokenBucket({ capacity: 1, refillPerMinute: 60 }, clock.now);

    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(false);

    clock.advance(1_000); // 60/min → one token per second
    expect(bucket.take('ip')).toBe(true);
  });

  it('supports fractional refill rates (per-hour budgets)', () => {
    const clock = createClock();
    const bucket = createTokenBucket({ capacity: 2, refillPerMinute: 1 / 6 }, clock.now);

    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(false);

    clock.advance(6 * 60_000); // 1/6 per minute → one token every six minutes
    expect(bucket.take('ip')).toBe(true);
  });

  it('keeps buckets independent per key', () => {
    const bucket = createTokenBucket({ capacity: 1, refillPerMinute: 60 }, () => 0);

    expect(bucket.take('a')).toBe(true);
    expect(bucket.take('a')).toBe(false);
    expect(bucket.take('b')).toBe(true);
  });

  it('never refills when refillPerMinute is 0', () => {
    const clock = createClock();
    const bucket = createTokenBucket({ capacity: 1, refillPerMinute: 0 }, clock.now);

    expect(bucket.take('ip')).toBe(true);
    clock.advance(24 * 60 * 60_000);
    expect(bucket.take('ip')).toBe(false);
  });

  it('reports available tokens with peek without consuming', () => {
    const bucket = createTokenBucket({ capacity: 2, refillPerMinute: 60 }, () => 0);

    expect(bucket.peek('ip')).toBe(2);
    bucket.take('ip');
    expect(bucket.peek('ip')).toBe(1);
    expect(bucket.peek('ip')).toBe(1);
  });

  it('evicts idle buckets that refilled back to capacity', () => {
    const clock = createClock();
    const bucket = createTokenBucket(
      { capacity: 1, refillPerMinute: 60, idleTtlMs: 1_000 },
      clock.now,
    );

    bucket.take('ip');
    clock.advance(5_000);

    expect(bucket.sweep()).toBe(1);
    expect(bucket.size()).toBe(0);
  });

  it('does not evict a partially refilled bucket (would reset the limit)', () => {
    const clock = createClock();
    const bucket = createTokenBucket(
      { capacity: 10, refillPerMinute: 60, idleTtlMs: 1_000 },
      clock.now,
    );

    for (let i = 0; i < 10; i += 1) bucket.take('ip');
    clock.advance(2_000); // only ~2 tokens refilled, far below capacity

    expect(bucket.sweep()).toBe(0);
    expect(bucket.size()).toBe(1);
  });

  it('clamps invalid configuration instead of producing NaN tokens', () => {
    const bucket = createTokenBucket(
      { capacity: Number.NaN, refillPerMinute: Number.NaN },
      () => 0,
    );

    expect(bucket.take('ip')).toBe(true);
    expect(bucket.take('ip')).toBe(false);
    expect(bucket.peek('ip')).toBe(0);
  });
});
