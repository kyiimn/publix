import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeNonce } from "./agent-nonce-cache";

describe("consumeNonce", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts a nonce once and rejects its replay", () => {
    expect(consumeNonce("ag_1", "nonce-1")).toBe(true);
    expect(consumeNonce("ag_1", "nonce-1")).toBe(false);
  });

  it("treats the same nonce as fresh under a different key id", () => {
    expect(consumeNonce("ag_1", "nonce-2")).toBe(true);
    expect(consumeNonce("ag_2", "nonce-2")).toBe(true);
  });

  it("expires a nonce after the TTL so it can be reused", () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    expect(consumeNonce("ag_1", "nonce-ttl")).toBe(true);

    vi.setSystemTime(now + 5 * 60_000 + 1);
    expect(consumeNonce("ag_1", "nonce-ttl")).toBe(true);
  });
});
