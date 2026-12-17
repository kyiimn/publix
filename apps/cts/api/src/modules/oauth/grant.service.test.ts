import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import { AgentGrantService } from "./grant.service";

const mocks = vi.hoisted(() => ({
  grant: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  client: { findMany: vi.fn() },
  userFindMany: vi.fn(),
  revokeGrant: vi.fn(),
  getCompanyLimits: vi.fn(),
  countValidMcpGrants: vi.fn(),
  withCompanyQuotaLock: vi.fn(),
  txGrantUpdate: vi.fn(),
}));

vi.mock("./db", () => ({
  oauthDb: { grant: mocks.grant, client: mocks.client },
}));

vi.mock("@publix/cts-db", () => ({
  prisma: { userInfo: { findMany: mocks.userFindMany } },
}));

vi.mock("@publix/layout-session", () => ({ revokeGrant: mocks.revokeGrant }));

vi.mock("@/lib/scope-assertions", () => ({
  getCompanyLimits: mocks.getCompanyLimits,
  countValidMcpGrants: mocks.countValidMcpGrants,
  withCompanyQuotaLock: mocks.withCompanyQuotaLock,
}));

const grantRow = (overrides: Record<string, unknown> = {}) => ({
  uid: "gr_1",
  clientUid: "client-row-1",
  companyUid: "company-1",
  userUid: "user-1",
  scopes: ["layout:read", "layout:write"],
  isUse: true,
  expiresAt: null,
  lastUsedAt: null,
  consentedAt: new Date("2026-01-01T00:00:00Z"),
  revokedAt: null,
  revokedReason: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

const service = (): AgentGrantService => new AgentGrantService();

describe("AgentGrantService.list", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("scopes the query to the caller's company", async () => {
    mocks.grant.findMany.mockResolvedValue([grantRow()]);
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    const result = await service().list("company-1", {});

    expect(mocks.grant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyUid: "company-1" } }),
    );
    expect(result[0]).toMatchObject({
      uid: "gr_1",
      clientId: "mcp_1",
      clientName: "Claude",
      userName: "홍길동",
    });
  });

  it("adds the owner filter for self-service callers", async () => {
    mocks.grant.findMany.mockResolvedValue([]);

    await service().list("company-1", { userUid: "user-1" });

    expect(mocks.grant.findMany).toHaveBeenCalledWith({
      where: { companyUid: "company-1", userUid: "user-1" },
      orderBy: { createdAt: "desc" },
    });
  });
});

describe("AgentGrantService.update", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 0 });
    mocks.countValidMcpGrants.mockResolvedValue(0);
    mocks.withCompanyQuotaLock.mockImplementation(async (_companyUid, run) =>
      run({ agentGrant: { update: mocks.txGrantUpdate } }),
    );
  });

  it("rejects a grant outside the caller's company", async () => {
    mocks.grant.findFirst.mockResolvedValue(null);

    await expect(
      service().update("company-1", { uid: "gr_other" }, { isUse: false }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(mocks.grant.update).not.toHaveBeenCalled();
  });

  it("clears the revocation marker when a grant is re-enabled", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow({ isUse: false, revokedAt: new Date() }));
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: true }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: true });

    expect(mocks.grant.update).toHaveBeenCalledWith({
      where: { uid: "gr_1" },
      data: { isUse: true, revokedAt: null, revokedReason: null },
    });
  });

  it("revokes live tokens when the grant is disabled", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow());
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: false }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: false });

    expect(mocks.revokeGrant).toHaveBeenCalledWith(expect.any(Object), "gr_1", "admin");
  });

  it("re-enables via the transaction when under mcpLimit", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: false, revokedAt: new Date(), revokedReason: "user" }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 2 });
    mocks.countValidMcpGrants.mockResolvedValue(1);
    mocks.txGrantUpdate.mockResolvedValue(grantRow({ isUse: true }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    const result = await service().update("company-1", { uid: "gr_1" }, { isUse: true });

    expect(mocks.grant.update).not.toHaveBeenCalled();
    expect(mocks.txGrantUpdate).toHaveBeenCalledWith({
      where: { uid: "gr_1" },
      data: { isUse: true, revokedAt: null, revokedReason: null },
    });
    expect(result).toMatchObject({ uid: "gr_1" });
  });

  it("rejects a re-enable when valid grants already reach mcpLimit", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: false, revokedAt: new Date(), revokedReason: "user" }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 2 });
    mocks.countValidMcpGrants.mockResolvedValue(2);

    await expect(
      service().update("company-1", { uid: "gr_1" }, { isUse: true }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.MCP_LIMIT_EXCEEDED });
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
    expect(mocks.grant.update).not.toHaveBeenCalled();
  });

  it("allows a re-enable when mcpLimit is -1", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: false, revokedAt: new Date(), revokedReason: "user" }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: -1 });
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: true }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: true });

    expect(mocks.grant.update).toHaveBeenCalled();
    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
  });

  it("allows a re-enable when mcpLimit is 0", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: false, revokedAt: new Date(), revokedReason: "user" }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 0 });
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: true }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: true });

    expect(mocks.grant.update).toHaveBeenCalled();
    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
  });

  it("updates an already-active grant without re-enabling", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow({ isUse: true }));
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: true }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: true });

    expect(mocks.grant.update).toHaveBeenCalled();
    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
  });

  it("skips the limit check when disabling a grant", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow({ isUse: true }));
    mocks.grant.update.mockResolvedValue(grantRow({ isUse: false }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: false });

    expect(mocks.revokeGrant).toHaveBeenCalledWith(expect.any(Object), "gr_1", "admin");
    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
  });

  it("rejects an expiry extension at the limit", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: true, revokedAt: null, expiresAt: new Date(Date.now() - 1000) }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 1 });
    mocks.countValidMcpGrants.mockResolvedValue(1);

    await expect(
      service().update("company-1", { uid: "gr_1" }, {
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    ).rejects.toMatchObject({ status: 422, code: ErrorCode.MCP_LIMIT_EXCEEDED });
    expect(mocks.grant.update).not.toHaveBeenCalled();
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
  });

  it("extends expiry under the limit via the tx path", async () => {
    mocks.grant.findFirst.mockResolvedValue(
      grantRow({ isUse: true, revokedAt: null, expiresAt: new Date(Date.now() - 1000) }),
    );
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 1 });
    mocks.countValidMcpGrants.mockResolvedValue(0);
    mocks.txGrantUpdate.mockResolvedValue(grantRow({ expiresAt: new Date(Date.now() + 60_000) }));
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, {
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    expect(mocks.txGrantUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.txGrantUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { uid: "gr_1" },
        data: expect.objectContaining({ expiresAt: expect.any(Date) }),
      }),
    );
    expect(mocks.grant.update).not.toHaveBeenCalled();
  });

  it("skips the count when extending an already-active grant", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow({ expiresAt: null }));
    mocks.grant.update.mockResolvedValue(grantRow());
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 1 });
    mocks.countValidMcpGrants.mockResolvedValue(1);

    await service().update("company-1", { uid: "gr_1" }, {
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
    expect(mocks.grant.update).toHaveBeenCalledTimes(1);
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
  });

  it("skips the count when removing expiry from an already-active grant", async () => {
    mocks.grant.findFirst.mockResolvedValue(grantRow({ expiresAt: null }));
    mocks.grant.update.mockResolvedValue(grantRow());
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude" },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);
    mocks.getCompanyLimits.mockResolvedValue({ mcpLimit: 1 });
    mocks.countValidMcpGrants.mockResolvedValue(1);

    await service().update("company-1", { uid: "gr_1" }, { expiresAt: null });

    expect(mocks.countValidMcpGrants).not.toHaveBeenCalled();
    expect(mocks.grant.update).toHaveBeenCalledTimes(1);
    expect(mocks.txGrantUpdate).not.toHaveBeenCalled();
  });
});
