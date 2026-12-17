import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OAuthStore } from "./oauth.ports.js";
import { sweepExpiredCredentials } from "./sweep";

const mocks = vi.hoisted(() => ({ codeDelete: vi.fn(), tokenDelete: vi.fn() }));

const store = {
  code: { deleteMany: mocks.codeDelete },
  token: { deleteMany: mocks.tokenDelete },
} as unknown as Pick<OAuthStore, "code" | "token">;

describe("sweepExpiredCredentials", () => {
  beforeEach(() => {
    mocks.codeDelete.mockReset();
    mocks.tokenDelete.mockReset();
    mocks.codeDelete.mockResolvedValue({ count: 2 });
    mocks.tokenDelete.mockResolvedValue({ count: 3 });
  });

  it("deletes codes one hour past expiry and tokens fourteen days past access expiry", async () => {
    const now = new Date("2026-03-01T00:00:00Z");

    const result = await sweepExpiredCredentials(store, now);

    expect(result).toEqual({ codes: 2, tokens: 3 });
    const codeArgs = mocks.codeDelete.mock.calls[0]?.[0] as { where: { expiresAt: { lt: Date } } };
    expect(codeArgs.where.expiresAt.lt.toISOString()).toBe("2026-02-28T23:00:00.000Z");
    const tokenArgs = mocks.tokenDelete.mock.calls[0]?.[0] as {
      where: { accessExpiresAt: { lt: Date } };
    };
    expect(tokenArgs.where.accessExpiresAt.lt.toISOString()).toBe("2026-02-15T00:00:00.000Z");
  });
});
