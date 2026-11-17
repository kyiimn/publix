import * as bcrypt from "bcrypt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import { AgentGrantService } from "./grant.service";

const mocks = vi.hoisted(() => {
  process.env.PASSWORD_HASH_SALT = "4";
  return {
    grant: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    client: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    userFindUnique: vi.fn(),
    userFindMany: vi.fn(),
    transaction: vi.fn(),
    revokeGrant: vi.fn(),
  };
});

vi.mock("./db", () => ({
  oauthDb: { grant: mocks.grant, client: mocks.client },
}));

vi.mock("@publix/db", () => ({
  prisma: {
    userInfo: { findUnique: mocks.userFindUnique, findMany: mocks.userFindMany },
    $transaction: mocks.transaction,
  },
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
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude", isMachine: false },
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
      isMachine: false,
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
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude", isMachine: false },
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
      { uid: "client-row-1", clientId: "mcp_1", name: "Claude", isMachine: false },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service().update("company-1", { uid: "gr_1" }, { isUse: false });

    expect(mocks.revokeGrant).toHaveBeenCalledWith("gr_1", "admin");
  });
});

describe("AgentGrantService.createMachineClient", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback({
        oAuthClient: { create: mocks.client.create },
        agentGrant: { create: mocks.grant.create },
      }),
    );
  });

  it("rejects a delegating user outside the company", async () => {
    mocks.userFindUnique.mockResolvedValue({
      name: "홍길동",
      dept: { companyUid: "other-company" },
    });

    await expect(
      service().createMachineClient(
        "company-1",
        { userUid: "user-1", name: "배치", scopes: ["layout:read"] },
        "admin-1",
      ),
    ).rejects.toMatchObject({ code: ErrorCode.USER_NOT_FOUND });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("creates a confidential machine client and its 1:1 grant", async () => {
    mocks.userFindUnique.mockResolvedValue({
      name: "홍길동",
      dept: { companyUid: "company-1" },
    });
    mocks.client.create.mockResolvedValue({
      uid: "client-row-1",
      clientId: "mcp_generated",
      name: "배치",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    mocks.grant.create.mockResolvedValue({ uid: "gr_generated" });

    const issued = await service().createMachineClient(
      "company-1",
      { userUid: "user-1", name: "배치", scopes: ["layout:read"] },
      "admin-1",
    );

    const clientArgs = mocks.client.create.mock.calls[0]?.[0] as {
      data: { isMachine: boolean; clientSecretHash: string; grantTypes: string[]; tokenAuthMethod: string };
    };
    expect(clientArgs.data.isMachine).toBe(true);
    expect(clientArgs.data.grantTypes).toContain("client_credentials");
    expect(clientArgs.data.tokenAuthMethod).toBe("client_secret_basic");
    expect(clientArgs.data.clientSecretHash).toMatch(/^\$2[aby]\$/);
    expect(clientArgs.data.clientSecretHash).not.toBe(issued.clientSecret);
    expect(bcrypt.compareSync(issued.clientSecret, clientArgs.data.clientSecretHash)).toBe(true);

    expect(mocks.grant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clientUid: "client-row-1",
        companyUid: "company-1",
        userUid: "user-1",
        scopes: ["layout:read"],
      }),
      select: { uid: true },
    });
    expect(issued).toMatchObject({
      clientId: "mcp_generated",
      grantUid: "gr_generated",
      userUid: "user-1",
      userName: "홍길동",
    });
  });
});

describe("AgentGrantService.listMachineClients", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns nothing when the company has no grants", async () => {
    mocks.grant.findMany.mockResolvedValue([]);

    await expect(service().listMachineClients("company-1")).resolves.toEqual([]);
    expect(mocks.client.findMany).not.toHaveBeenCalled();
  });

  it("keeps the grant ordering even when the client query is unordered", async () => {
    mocks.grant.findMany.mockResolvedValue([
      grantRow({ uid: "gr_new", clientUid: "client-new", createdAt: new Date("2026-02-01T00:00:00Z") }),
      grantRow({ uid: "gr_old", clientUid: "client-old", createdAt: new Date("2026-01-01T00:00:00Z") }),
    ]);
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-old", clientId: "mcp_old", name: "old", isUse: true, createdAt: new Date() },
      { uid: "client-new", clientId: "mcp_new", name: "new", isUse: true, createdAt: new Date() },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    const result = await service().listMachineClients("company-1");

    expect(result.map((client) => client.clientId)).toEqual(["mcp_new", "mcp_old"]);
  });

  it("returns only machine clients that delegate within the company", async () => {
    mocks.grant.findMany.mockResolvedValue([grantRow()]);
    mocks.client.findMany.mockResolvedValue([
      { uid: "client-row-1", clientId: "mcp_machine", name: "배치", isUse: true, createdAt: new Date("2026-01-01T00:00:00Z") },
    ]);
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    const result = await service().listMachineClients("company-1");

    expect(mocks.client.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { uid: { in: ["client-row-1"] }, isMachine: true } }),
    );
    expect(result[0]).toMatchObject({ clientId: "mcp_machine", grantUid: "gr_1", userName: "홍길동" });
  });
});

describe("AgentGrantService.removeMachineClient", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("rejects a client with no grant in the company", async () => {
    mocks.grant.findMany.mockResolvedValue([]);

    await expect(
      service().removeMachineClient("company-1", { uid: "client-row-other" }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it("revokes every grant and disables the client", async () => {
    mocks.grant.findMany.mockResolvedValue([{ uid: "gr_1" }, { uid: "gr_2" }]);
    mocks.client.findUnique.mockResolvedValue({ clientId: "mcp_machine" });
    mocks.client.update.mockResolvedValue({});

    const clientId = await service().removeMachineClient("company-1", { uid: "client-row-1" });

    expect(clientId).toBe("mcp_machine");
    expect(mocks.revokeGrant).toHaveBeenCalledWith("gr_1", "client-deleted");
    expect(mocks.revokeGrant).toHaveBeenCalledWith("gr_2", "client-deleted");
    expect(mocks.client.update).toHaveBeenCalledWith({
      where: { uid: "client-row-1" },
      data: { isUse: false },
    });
  });
});
