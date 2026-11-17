import { beforeEach, describe, expect, it, vi } from "vitest";
import { completeConsent } from "./consent.service";
import type { ConsentPayload } from "./consent.payload";

const mocks = vi.hoisted(() => ({
  clientFind: vi.fn(),
  grantFind: vi.fn(),
  grantUpsert: vi.fn(),
  codeCreate: vi.fn(),
  log: vi.fn(),
}));

vi.mock("./db", () => ({
  oauthDb: {
    client: { findUnique: mocks.clientFind },
    grant: { findUnique: mocks.grantFind, upsert: mocks.grantUpsert },
    code: { create: mocks.codeCreate },
  },
}));

vi.mock("@/modules/log/log.service", () => ({ logService: { log: mocks.log } }));

const payload = (overrides: Partial<ConsentPayload> = {}): ConsentPayload => ({
  clientId: "mcp_1",
  redirectUri: "https://client.example/callback",
  scopes: ["layout:read", "layout:write"],
  state: "state-1",
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
  resource: "https://api.example/mcp/page-layout",
  userUid: "user-1",
  exp: Date.now() + 60_000,
  ...overrides,
});

const session = { userUid: "user-1", userName: "홍길동", companyUid: "company-1" };
const request = { method: "POST", route: "/authorize/confirm" };

const clientRow = (overrides: Record<string, unknown> = {}) => ({
  uid: "client-row-1",
  clientId: "mcp_1",
  isUse: true,
  redirectUris: ["https://client.example/callback"],
  ...overrides,
});

describe("completeConsent", () => {
  beforeEach(() => {
    mocks.clientFind.mockReset();
    mocks.grantFind.mockReset();
    mocks.grantUpsert.mockReset();
    mocks.codeCreate.mockReset();
    mocks.log.mockReset();
    mocks.clientFind.mockResolvedValue(clientRow());
    mocks.grantFind.mockResolvedValue(null);
    mocks.grantUpsert.mockResolvedValue({ uid: "gr_1" });
    mocks.codeCreate.mockResolvedValue({});
    mocks.log.mockResolvedValue(undefined);
  });

  it("redirects with access_denied without writing anything", async () => {
    const outcome = await completeConsent({
      payload: payload(),
      decision: "deny",
      session,
      request,
    });

    expect(outcome).toMatchObject({ kind: "redirect" });
    if (outcome.kind !== "redirect") throw new Error("expected redirect");
    const url = new URL(outcome.url);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
    expect(mocks.codeCreate).not.toHaveBeenCalled();
  });

  it("creates a prefixed grant and an authorization code on approval", async () => {
    const outcome = await completeConsent({
      payload: payload(),
      decision: "approve",
      session,
      request,
    });

    expect(outcome).toMatchObject({ kind: "redirect" });
    const upsert = mocks.grantUpsert.mock.calls[0]?.[0] as { create: { uid: string } };
    expect(upsert.create.uid).toMatch(/^gr_/);
    expect(mocks.codeCreate).toHaveBeenCalledTimes(1);
    expect(mocks.log).toHaveBeenCalledTimes(1);
    if (outcome.kind !== "redirect") throw new Error("expected redirect");
    expect(new URL(outcome.url).searchParams.get("code")).not.toBeNull();
  });

  it("accepts a loopback redirect with a different port (RFC 8252)", async () => {
    mocks.clientFind.mockResolvedValue(
      clientRow({ redirectUris: ["http://127.0.0.1:11111/callback"] }),
    );

    const outcome = await completeConsent({
      payload: payload({ redirectUri: "http://127.0.0.1:22222/callback" }),
      decision: "approve",
      session,
      request,
    });

    expect(outcome.kind).toBe("redirect");
  });

  it("rejects a non-loopback redirect that differs from registration", async () => {
    const outcome = await completeConsent({
      payload: payload({ redirectUri: "https://attacker.example/callback" }),
      decision: "approve",
      session,
      request,
    });

    expect(outcome).toMatchObject({ kind: "invalid" });
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("refuses to revive a grant an administrator blocked", async () => {
    mocks.grantFind.mockResolvedValue({ revokedAt: new Date(), revokedReason: "admin" });

    const outcome = await completeConsent({
      payload: payload(),
      decision: "approve",
      session,
      request,
    });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("rejects an unknown or disabled client", async () => {
    mocks.clientFind.mockResolvedValue(null);

    await expect(
      completeConsent({ payload: payload(), decision: "approve", session, request }),
    ).resolves.toMatchObject({ kind: "invalid" });
  });
});
