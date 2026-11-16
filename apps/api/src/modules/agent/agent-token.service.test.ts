import { beforeEach, describe, expect, it, vi } from "vitest";
import * as bcrypt from "bcrypt";
import { ErrorCode } from "@publix/core";
import { issueAgentToken } from "./agent-token.service";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@publix/db", () => ({
  prisma: {
    agentCredential: { findUnique: mocks.findUnique, update: mocks.update },
  },
}));

type CredentialRow = {
  uid: string;
  companyUid: string;
  userUid: string;
  secretHash: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
};

const secretHash = bcrypt.hashSync("secret-123", 4);

const credentialRow = (overrides: Partial<CredentialRow> = {}): CredentialRow => ({
  uid: "cred-1",
  companyUid: "company-1",
  userUid: "user-1",
  secretHash,
  scopes: ["layout:read", "layout:write"],
  isUse: true,
  expiresAt: null,
  ...overrides,
});

const nowTimestamp = (): string => String(Math.floor(Date.now() / 1000));

const headers = (overrides: Partial<ReturnType<typeof baseHeaders>> = {}) => ({
  ...baseHeaders(),
  ...overrides,
});

const baseHeaders = () => ({
  keyId: "ag_1",
  secret: "secret-123",
  timestamp: nowTimestamp(),
  nonce: `nonce-${Math.random().toString(36).slice(2)}-${Date.now()}`,
});

describe("issueAgentToken", () => {
  beforeEach(() => {
    mocks.findUnique.mockReset();
    mocks.update.mockReset();
    mocks.update.mockResolvedValue({});
  });

  it("issues a token for a valid secret and carries the full claims shape", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());

    const result = await issueAgentToken(headers());

    expect(typeof result.token).toBe("string");
    expect(result.token.length).toBeGreaterThan(0);
    expect(result.expiresIn).toBeGreaterThan(0);
    expect(result.claims.sub).toBe("agent:cred-1");
    expect(result.claims.companyUid).toBe("company-1");
    expect(result.claims.userUid).toBe("user-1");
    expect(result.claims.keyId).toBe("ag_1");
    expect(result.claims.scope).toEqual(["layout:read", "layout:write"]);
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it("rejects a wrong secret through the bcrypt compare path", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());

    await expect(
      issueAgentToken(headers({ secret: "wrong-secret" })),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_TOKEN });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects a replayed nonce", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());
    const shared = headers({ nonce: "replay-nonce-0001" });

    await issueAgentToken(shared);
    await expect(issueAgentToken(shared)).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
  });

  it("rejects a timestamp outside the ±300s skew window", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());
    const stale = String(Math.floor(Date.now() / 1000) - 301);

    await expect(
      issueAgentToken(headers({ timestamp: stale })),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_TOKEN });
  });

  it("rejects a disabled credential", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow({ isUse: false }));

    await expect(issueAgentToken(headers())).rejects.toMatchObject({
      code: ErrorCode.AGENT_DISABLED,
    });
  });

  it("rejects an expired credential", async () => {
    mocks.findUnique.mockResolvedValue(
      credentialRow({ expiresAt: new Date(Date.now() - 1_000) }),
    );

    await expect(issueAgentToken(headers())).rejects.toMatchObject({
      code: ErrorCode.AGENT_DISABLED,
    });
  });

  it("rejects missing credential material", async () => {
    await expect(
      issueAgentToken({ keyId: undefined, secret: undefined, timestamp: undefined, nonce: undefined }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_TOKEN });
  });
});
