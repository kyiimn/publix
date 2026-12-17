import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsentPayload } from "./consent.payload";
import { createConsentService } from "./consent.service";
import type { OAuthQuotaTx, OAuthStore } from "./oauth.ports.js";

const mocks = vi.hoisted(() => ({
  clientFind: vi.fn(),
  grantFind: vi.fn(),
  grantFindTx: vi.fn(),
  grantUpsert: vi.fn(),
  grantUpsertTx: vi.fn(),
  grantCountTx: vi.fn(),
  companyRoleFind: vi.fn(),
  executeRaw: vi.fn(),
  prismaTransaction: vi.fn(),
  codeCreate: vi.fn(),
  log: vi.fn(),
}));

const asDelegate = <T>(fn: unknown): T => fn as unknown as T;

const oauthStore = {
  client: { findUnique: asDelegate(mocks.clientFind) },
  grant: { findUnique: asDelegate(mocks.grantFind), upsert: asDelegate(mocks.grantUpsert) },
  code: { create: asDelegate(mocks.codeCreate) },
} as unknown as Pick<OAuthStore, "client" | "grant" | "code">;

const quota = {
  getMcpLimit: async (companyUid: string): Promise<number> => {
    const role = (await mocks.companyRoleFind({ where: { companyUid } })) as { mcpLimit?: number } | null;
    return role?.mcpLimit ?? 0;
  },
  withQuotaLock: async <T>(_companyUid: string, fn: (tx: OAuthQuotaTx) => Promise<T>): Promise<T> => {
    const tx = {
      grant: {
        findUnique: asDelegate(mocks.grantFindTx),
        upsert: asDelegate(mocks.grantUpsertTx),
        count: asDelegate(mocks.grantCountTx),
        update: vi.fn(),
      },
    } as unknown as OAuthQuotaTx;
    return mocks.prismaTransaction(async () => fn(tx)) as Promise<T>;
  },
};

const audit = {
  recordConsent: async (input: unknown): Promise<void> => {
    await mocks.log(input);
  },
};

const { completeConsent } = createConsentService({ store: oauthStore, quota, audit });

const payload = (overrides: Partial<ConsentPayload> = {}): ConsentPayload => ({
  clientId: "mcp_1",
  redirectUri: "https://client.example/callback",
  scopes: ["layout:read", "layout:write"],
  state: "state-1",
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
  resource: "https://api.example/mcp/layout",
  userUid: "user-1",
  exp: Date.now() + 60_000,
  ...overrides,
});

const session = { userUid: "user-1", userName: "홍길동", companyUid: "company-1" };
const request = { method: "POST", route: "/authorize/confirm" };

const clientRow = (overrides: Record<string, unknown> = {}) => ({
  uid: "client-row-1",
  clientId: "mcp_1",
  redirectUris: ["https://client.example/callback"],
  ...overrides,
});

describe("completeConsent", () => {
  beforeEach(() => {
    mocks.clientFind.mockReset();
    mocks.grantFind.mockReset();
    mocks.grantFindTx.mockReset();
    mocks.grantUpsert.mockReset();
    mocks.grantUpsertTx.mockReset();
    mocks.grantCountTx.mockReset();
    mocks.companyRoleFind.mockReset();
    mocks.executeRaw.mockReset();
    mocks.prismaTransaction.mockReset();
    mocks.codeCreate.mockReset();
    mocks.log.mockReset();

    mocks.clientFind.mockResolvedValue(clientRow());
    mocks.grantFind.mockResolvedValue(null);
    mocks.grantFindTx.mockResolvedValue(null);
    mocks.grantUpsert.mockResolvedValue({ uid: "gr_1" });
    mocks.codeCreate.mockResolvedValue({});
    mocks.log.mockResolvedValue(undefined);

    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 0 });
    mocks.executeRaw.mockResolvedValue(0);
    mocks.grantCountTx.mockResolvedValue(0);
    mocks.grantUpsertTx.mockResolvedValue({ uid: "gr_tx_1" });
    mocks.prismaTransaction.mockImplementation(
      async (run: (tx: unknown) => Promise<unknown>) =>
        run({ $executeRaw: mocks.executeRaw, agentGrant: { findUnique: mocks.grantFindTx, count: mocks.grantCountTx, upsert: mocks.grantUpsertTx } }),
    );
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

  it("blocks approval when company MCP is disabled (mcpLimit -1)", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: -1 });

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
    expect(mocks.grantUpsertTx).not.toHaveBeenCalled();
    expect(mocks.codeCreate).not.toHaveBeenCalled();
  });

  it("blocks re-consent of an existing grant when MCP is disabled", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: -1 });
    mocks.grantFind.mockResolvedValue({ revokedAt: null, revokedReason: null });

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
    expect(mocks.grantUpsertTx).not.toHaveBeenCalled();
  });

  it("rejects a new grant that would exceed the company limit", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 2 });
    mocks.grantFind.mockResolvedValue(null);
    mocks.grantCountTx.mockResolvedValue(2);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsertTx).not.toHaveBeenCalled();
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("creates a new grant atomically when under the limit (tx path)", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 2 });
    mocks.grantFind.mockResolvedValue(null);
    mocks.grantCountTx.mockResolvedValue(1);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    if (outcome.kind !== "redirect") throw new Error("expected redirect");
    expect(new URL(outcome.url).searchParams.get("code")).not.toBeNull();
    expect(mocks.grantUpsertTx).toHaveBeenCalledTimes(1);
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("ignores the count when re-consenting an existing grant", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 2 });
    const validGrant = { isUse: true, revokedAt: null, revokedReason: null, expiresAt: null };
    mocks.grantFind.mockResolvedValue(validGrant);
    mocks.grantFindTx.mockResolvedValue(validGrant);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantCountTx).not.toHaveBeenCalled();
    expect(mocks.grantUpsertTx).toHaveBeenCalledTimes(1);
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("keeps unlimited behaviour when mcpLimit is 0", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 0 });
    mocks.grantFind.mockResolvedValue(null);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.grantCountTx).not.toHaveBeenCalled();
  });

  it("falls back to unlimited when the company has no role", async () => {
    mocks.companyRoleFind.mockResolvedValue(null);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.grantCountTx).not.toHaveBeenCalled();
  });

  it("blocks user-revoked re-consent when at the limit", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 1 });
    const revoked = { isUse: false, revokedAt: new Date(), revokedReason: "user", expiresAt: null };
    mocks.grantFind.mockResolvedValue(revoked);
    mocks.grantFindTx.mockResolvedValue(revoked);
    mocks.grantCountTx.mockResolvedValue(1);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsertTx).not.toHaveBeenCalled();
    expect(mocks.grantUpsert).not.toHaveBeenCalled();
  });

  it("re-consents a user-revoked grant when under the limit", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 1 });
    const revoked = { isUse: false, revokedAt: new Date(), revokedReason: "user", expiresAt: null };
    mocks.grantFind.mockResolvedValue(revoked);
    mocks.grantFindTx.mockResolvedValue(revoked);
    mocks.grantCountTx.mockResolvedValue(0);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantUpsertTx).toHaveBeenCalledTimes(1);
  });

  it("skips the count when re-consenting a valid grant", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 1 });
    const valid = { isUse: true, revokedAt: null, revokedReason: null, expiresAt: null };
    mocks.grantFind.mockResolvedValue(valid);
    mocks.grantFindTx.mockResolvedValue(valid);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantCountTx).not.toHaveBeenCalled();
    expect(mocks.grantUpsertTx).toHaveBeenCalledTimes(1);
  });

  it("treats an expired grant as invalid and enforces the limit", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 1 });
    const expired = { isUse: true, revokedAt: null, revokedReason: null, expiresAt: new Date(Date.now() - 1000) };
    mocks.grantFind.mockResolvedValue(expired);
    mocks.grantFindTx.mockResolvedValue(expired);
    mocks.grantCountTx.mockResolvedValue(1);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "forbidden" });
    expect(mocks.grantUpsertTx).not.toHaveBeenCalled();
  });

  it("clears expiresAt on re-consent", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 1 });
    const expired = { isUse: true, revokedAt: null, revokedReason: null, expiresAt: new Date(Date.now() - 1000) };
    mocks.grantFind.mockResolvedValue(expired);
    mocks.grantFindTx.mockResolvedValue(expired);
    mocks.grantCountTx.mockResolvedValue(0);

    await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(mocks.grantUpsertTx).toHaveBeenCalledTimes(1);
    const args = mocks.grantUpsertTx.mock.calls[0]?.[0] as { update: { expiresAt: null } };
    expect(args.update.expiresAt).toBeNull();
  });

  it("revives a revoked grant via non-tx upsert when unlimited", async () => {
    mocks.companyRoleFind.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 0, storageLimit: 0, mcpLimit: 0 });
    const revoked = { isUse: false, revokedAt: new Date(), revokedReason: "user", expiresAt: null };
    mocks.grantFind.mockResolvedValue(revoked);

    const outcome = await completeConsent({ payload: payload(), decision: "approve", session, request });

    expect(outcome).toMatchObject({ kind: "redirect" });
    expect(mocks.grantUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.grantCountTx).not.toHaveBeenCalled();
  });
});
