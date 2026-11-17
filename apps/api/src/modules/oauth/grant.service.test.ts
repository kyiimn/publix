import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import { AgentGrantService } from "./grant.service";

const mocks = vi.hoisted(() => ({
  grant: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  client: { findMany: vi.fn() },
  userFindMany: vi.fn(),
  revokeGrant: vi.fn(),
}));

vi.mock("./db", () => ({
  oauthDb: { grant: mocks.grant, client: mocks.client },
}));

vi.mock("@publix/db", () => ({
  prisma: { userInfo: { findMany: mocks.userFindMany } },
}));

vi.mock("./token.service", () => ({ revokeGrant: mocks.revokeGrant }));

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

    expect(mocks.revokeGrant).toHaveBeenCalledWith("gr_1", "admin");
  });
});
