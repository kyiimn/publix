import * as bcrypt from "bcrypt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_RESOURCE_URL } from "./config";
import { OAuthProtocolError } from "./errors";
import { hashToken } from "./token.util";
import * as tokenService from "./token.service";

const mocks = vi.hoisted(() => ({
  client: { findUnique: vi.fn() },
  grant: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  code: { findUnique: vi.fn(), updateMany: vi.fn() },
  token: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  userInfo: { findUnique: vi.fn() },
  transaction: vi.fn(),
}));

vi.mock("./db", () => ({
  oauthDb: {
    client: mocks.client,
    grant: mocks.grant,
    code: mocks.code,
    token: mocks.token,
  },
}));

vi.mock("@publix/db", () => ({
  prisma: { userInfo: mocks.userInfo, $transaction: mocks.transaction },
}));

const inAMinute = (): Date => new Date(Date.now() + 60_000);

const enabledClient = (overrides: Record<string, unknown> = {}) => ({
  uid: "client-uid",
  clientId: "mcp_1",
  clientSecretHash: null,
  grantTypes: ["authorization_code", "refresh_token"],
  isMachine: false,
  isUse: true,
  ...overrides,
});

const usableGrant = (overrides: Record<string, unknown> = {}) => ({
  uid: "gr_1",
  clientUid: "client-uid",
  companyUid: "company-1",
  userUid: "user-1",
  scopes: ["layout:read", "layout:write"],
  isUse: true,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  ...overrides,
});

const codeRow = (overrides: Record<string, unknown> = {}) => ({
  codeHash: hashToken("code-1"),
  clientUid: "client-uid",
  grantUid: "gr_1",
  redirectUri: "https://client.example/callback",
  scopes: ["layout:read"],
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
  resource: MCP_RESOURCE_URL,
  expiresAt: inAMinute(),
  usedAt: null,
  createdAt: new Date(),
  ...overrides,
});

const tokenRow = (overrides: Record<string, unknown> = {}) => ({
  uid: "token-1",
  tokenFamilyId: "tf_1",
  grantUid: "gr_1",
  clientUid: "client-uid",
  accessTokenHash: hashToken("access-1"),
  accessExpiresAt: inAMinute(),
  refreshTokenHash: hashToken("refresh-1"),
  refreshExpiresAt: inAMinute(),
  scopes: ["layout:read"],
  resource: MCP_RESOURCE_URL,
  lastUsedAt: null,
  rotatedAt: null,
  revokedAt: null,
  createdAt: new Date(),
  ...overrides,
});

const expectProtocolError = async (
  promise: Promise<unknown>,
  code: string,
): Promise<void> => {
  try {
    await promise;
    throw new Error("Expected the call to reject");
  } catch (error) {
    expect(error).toBeInstanceOf(OAuthProtocolError);
    expect((error as OAuthProtocolError).code).toBe(code);
  }
};

const setupCodeExchange = (overrides: Record<string, unknown> = {}): void => {
  mocks.client.findUnique.mockResolvedValue(enabledClient());
  mocks.code.findUnique.mockResolvedValue(codeRow(overrides));
  mocks.code.updateMany.mockResolvedValue({ count: 1 });
  mocks.grant.findUnique.mockResolvedValue(usableGrant());
  mocks.token.create.mockResolvedValue({});
};

describe("exchangeCode", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.token.updateMany.mockResolvedValue({ count: 0 });
    mocks.grant.updateMany.mockResolvedValue({ count: 0 });
  });

  it("issues an opaque token pair and hashes both tokens", async () => {
    setupCodeExchange();

    const result = await tokenService.exchangeCode({
      clientId: "mcp_1",
      code: "code-1",
      redirectUri: "https://client.example/callback",
    });

    expect(result.accessToken).toHaveLength(43);
    expect(result.refreshToken).toHaveLength(43);
    expect(result.expiresIn).toBe(900);

    const created = mocks.token.create.mock.calls[0]?.[0] as {
      data: { accessTokenHash: string; refreshTokenHash: string };
    };
    expect(created.data.accessTokenHash).toBe(hashToken(result.accessToken));
    expect(created.data.refreshTokenHash).toBe(hashToken(result.refreshToken));
    expect(created.data.accessTokenHash).not.toBe(result.accessToken);
    expect(mocks.code.updateMany).toHaveBeenCalledWith({
      where: { codeHash: hashToken("code-1"), usedAt: null },
      data: { usedAt: expect.any(Date) },
    });
  });

  it("rejects an already-used code", async () => {
    setupCodeExchange({ usedAt: new Date() });

    await expectProtocolError(
      tokenService.exchangeCode({
        clientId: "mcp_1",
        code: "code-1",
        redirectUri: "https://client.example/callback",
      }),
      "invalid_grant",
    );
  });

  it("rejects an expired code", async () => {
    setupCodeExchange({ expiresAt: new Date(Date.now() - 1_000) });

    await expectProtocolError(
      tokenService.exchangeCode({
        clientId: "mcp_1",
        code: "code-1",
        redirectUri: "https://client.example/callback",
      }),
      "invalid_grant",
    );
  });

  it("rejects a redirect URI that does not match the authorization request", async () => {
    setupCodeExchange();

    await expectProtocolError(
      tokenService.exchangeCode({
        clientId: "mcp_1",
        code: "code-1",
        redirectUri: "https://attacker.example/callback",
      }),
      "invalid_grant",
    );
  });

  it("rejects a token minted for another resource", async () => {
    setupCodeExchange();

    await expectProtocolError(
      tokenService.exchangeCode({
        clientId: "mcp_1",
        code: "code-1",
        redirectUri: "https://client.example/callback",
        resource: "https://other.example/mcp",
      }),
      "invalid_target",
    );
  });

  it("rejects when the code was claimed concurrently", async () => {
    setupCodeExchange();
    mocks.code.updateMany.mockResolvedValue({ count: 0 });

    await expectProtocolError(
      tokenService.exchangeCode({
        clientId: "mcp_1",
        code: "code-1",
        redirectUri: "https://client.example/callback",
      }),
      "invalid_grant",
    );
  });
});

describe("exchangeRefresh", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.client.findUnique.mockResolvedValue(enabledClient());
    mocks.grant.findUnique.mockResolvedValue(usableGrant());
    mocks.token.create.mockResolvedValue({});
    mocks.token.updateMany.mockResolvedValue({ count: 1 });
  });

  it("rotates the refresh token inside the same family", async () => {
    mocks.token.findUnique.mockResolvedValue(tokenRow());

    const result = await tokenService.exchangeRefresh({
      clientId: "mcp_1",
      refreshToken: "refresh-1",
    });

    expect(result.tokenFamilyId).toBe("tf_1");
    expect(mocks.token.updateMany).toHaveBeenCalledWith({
      where: { uid: "token-1", rotatedAt: null },
      data: { rotatedAt: expect.any(Date) },
    });
  });

  it("revokes the whole family when a rotated token is presented again", async () => {
    mocks.token.findUnique.mockResolvedValue(tokenRow({ rotatedAt: new Date() }));

    await expectProtocolError(
      tokenService.exchangeRefresh({ clientId: "mcp_1", refreshToken: "refresh-1" }),
      "invalid_grant",
    );
    expect(mocks.token.updateMany).toHaveBeenCalledWith({
      where: { tokenFamilyId: "tf_1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("rejects an expired refresh token", async () => {
    mocks.token.findUnique.mockResolvedValue(
      tokenRow({ refreshExpiresAt: new Date(Date.now() - 1_000) }),
    );

    await expectProtocolError(
      tokenService.exchangeRefresh({ clientId: "mcp_1", refreshToken: "refresh-1" }),
      "invalid_grant",
    );
  });

  it("rejects a scope the grant does not carry", async () => {
    mocks.token.findUnique.mockResolvedValue(tokenRow());
    mocks.grant.findUnique.mockResolvedValue(usableGrant({ scopes: ["layout:read"] }));

    await expectProtocolError(
      tokenService.exchangeRefresh({
        clientId: "mcp_1",
        refreshToken: "refresh-1",
        scopes: ["layout:write"],
      }),
      "invalid_scope",
    );
  });
});

describe("verifyAccessToken", () => {
  const setupValid = (): void => {
    mocks.token.findUnique.mockResolvedValue(tokenRow());
    mocks.grant.findUnique.mockResolvedValue(usableGrant());
    mocks.client.findUnique.mockResolvedValue({ clientId: "mcp_1", isUse: true });
    mocks.userInfo.findUnique.mockResolvedValue({
      name: "홍길동",
      dept: { companyUid: "company-1" },
    });
    mocks.token.updateMany.mockResolvedValue({ count: 1 });
    mocks.grant.updateMany.mockResolvedValue({ count: 1 });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    setupValid();
  });

  it("returns auth info carrying the delegation claims", async () => {
    const info = await tokenService.verifyAccessToken("access-1");

    expect(info).toMatchObject({
      clientId: "mcp_1",
      scopes: ["layout:read"],
      resource: new URL(MCP_RESOURCE_URL),
      extra: {
        grantUid: "gr_1",
        userUid: "user-1",
        companyUid: "company-1",
        userName: "홍길동",
      },
    });
  });

  it("rejects a revoked token on the next request", async () => {
    mocks.token.findUnique.mockResolvedValue(tokenRow({ revokedAt: new Date() }));

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("rejects an expired token", async () => {
    mocks.token.findUnique.mockResolvedValue(
      tokenRow({ accessExpiresAt: new Date(Date.now() - 1_000) }),
    );

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("rejects when the grant was revoked", async () => {
    mocks.grant.findUnique.mockResolvedValue(usableGrant({ revokedAt: new Date() }));

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("rejects when the scope was narrowed after issuance", async () => {
    mocks.grant.findUnique.mockResolvedValue(usableGrant({ scopes: [] }));

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("rejects when the delegating user left the company", async () => {
    mocks.userInfo.findUnique.mockResolvedValue({
      name: "홍길동",
      dept: { companyUid: "other-company" },
    });

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("rejects when the client was disabled", async () => {
    mocks.client.findUnique.mockResolvedValue({ clientId: "mcp_1", isUse: false });

    await expect(tokenService.verifyAccessToken("access-1")).resolves.toBeNull();
  });

  it("does not write lastUsedAt more than once per throttle window", async () => {
    mocks.token.findUnique.mockResolvedValue(tokenRow({ lastUsedAt: new Date() }));
    mocks.grant.findUnique.mockResolvedValue(usableGrant({ lastUsedAt: new Date() }));

    await tokenService.verifyAccessToken("access-1");

    expect(mocks.token.updateMany).not.toHaveBeenCalled();
    expect(mocks.grant.updateMany).not.toHaveBeenCalled();
  });
});

describe("exchangeClientCredentials", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.token.create.mockResolvedValue({});
    mocks.grant.findFirst.mockResolvedValue({ uid: "gr_1" });
    mocks.grant.findUnique.mockResolvedValue(usableGrant());
  });

  const machineClient = (secretHash: string) =>
    enabledClient({
      isMachine: true,
      grantTypes: ["client_credentials", "refresh_token"],
      clientSecretHash: secretHash,
    });

  it("issues tokens for a valid machine client", async () => {
    mocks.client.findUnique.mockResolvedValue(machineClient(bcrypt.hashSync("cs_secret", 4)));

    const result = await tokenService.exchangeClientCredentials({
      clientId: "mcp_1",
      clientSecret: "cs_secret",
    });

    expect(result.accessToken).toHaveLength(43);
    expect(mocks.grant.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientUid: "client-uid" } }),
    );
  });

  it("rejects a wrong secret", async () => {
    mocks.client.findUnique.mockResolvedValue(machineClient(bcrypt.hashSync("cs_secret", 4)));

    await expectProtocolError(
      tokenService.exchangeClientCredentials({ clientId: "mcp_1", clientSecret: "wrong" }),
      "invalid_client",
    );
  });

  it("rejects an interactive client", async () => {
    mocks.client.findUnique.mockResolvedValue(enabledClient());

    await expectProtocolError(
      tokenService.exchangeClientCredentials({ clientId: "mcp_1", clientSecret: "cs_secret" }),
      "invalid_client",
    );
  });
});

describe("revokeGrant", () => {
  it("revokes the grant and every token under it", async () => {
    mocks.transaction.mockResolvedValue([{ count: 1 }, { count: 3 }]);

    await expect(tokenService.revokeGrant("gr_1", "user")).resolves.toBe(true);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.grant.updateMany).toHaveBeenCalledWith({
      where: { uid: "gr_1" },
      data: { isUse: false, revokedAt: expect.any(Date), revokedReason: "user" },
    });
    expect(mocks.token.updateMany).toHaveBeenCalledWith({
      where: { grantUid: "gr_1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("reports false when the grant does not exist", async () => {
    mocks.transaction.mockResolvedValue([{ count: 0 }, { count: 0 }]);

    await expect(tokenService.revokeGrant("gr_missing", "admin")).resolves.toBe(false);
  });
});

describe("revokeToken", () => {
  it("revokes by access or refresh hash and stays idempotent", async () => {
    mocks.token.updateMany.mockResolvedValue({ count: 1 });

    await tokenService.revokeToken("access-1");

    expect(mocks.token.updateMany).toHaveBeenCalledWith({
      where: {
        OR: [{ accessTokenHash: hashToken("access-1") }, { refreshTokenHash: hashToken("access-1") }],
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
