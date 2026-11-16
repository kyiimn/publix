import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import { AgentCredentialService } from "./agent-credential.service";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  findFirst: vi.fn(),
  delete: vi.fn(),
  userFindUnique: vi.fn(),
  userFindMany: vi.fn(),
}));

vi.mock("@publix/db", () => ({
  prisma: {
    agentCredential: {
      findMany: mocks.findMany,
      create: mocks.create,
      update: mocks.update,
      findFirst: mocks.findFirst,
      delete: mocks.delete,
    },
    userInfo: {
      findUnique: mocks.userFindUnique,
      findMany: mocks.userFindMany,
    },
  },
}));

type CredentialRow = {
  uid: string;
  userUid: string;
  name: string;
  keyId: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
};

const row = (overrides: Partial<CredentialRow> = {}): CredentialRow => ({
  uid: "cred-1",
  userUid: "user-1",
  name: "오버셋 에이전트",
  keyId: "ag_1",
  scopes: ["layout:read", "layout:write"],
  isUse: true,
  expiresAt: null,
  lastUsedAt: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  ...overrides,
});

describe("AgentCredentialService", () => {
  let service: AgentCredentialService;

  beforeEach(() => {
    service = new AgentCredentialService();
    mocks.findMany.mockReset();
    mocks.create.mockReset();
    mocks.update.mockReset();
    mocks.findFirst.mockReset();
    mocks.delete.mockReset();
    mocks.userFindUnique.mockReset();
    mocks.userFindMany.mockReset();
  });

  it("list scopes by company and maps the delegating user's name", async () => {
    mocks.findMany.mockResolvedValue([row(), row({ uid: "cred-2", userUid: "user-2", name: "맞춤 에이전트" })]);
    mocks.userFindMany.mockResolvedValue([
      { uid: "user-1", name: "홍길동" },
      { uid: "user-2", name: "김철수" },
    ]);

    const items = await service.list("company-1", {});

    expect(items).toHaveLength(2);
    expect(items[0]?.userName).toBe("홍길동");
    expect(items[1]?.userName).toBe("김철수");
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { companyUid: "company-1" },
      select: expect.any(Object),
      orderBy: { createdAt: "desc" },
    });
    expect(mocks.userFindMany).toHaveBeenCalledWith({
      where: { uid: { in: ["user-1", "user-2"] } },
      select: { uid: true, name: true },
    });
  });

  it("list applies the user filter to the where clause", async () => {
    mocks.findMany.mockResolvedValue([]);

    await service.list("company-1", { userUid: "user-1" });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyUid: "company-1", userUid: "user-1" } }),
    );
  });

  it("create maps the delegating user's name and returns a one-time secret", async () => {
    mocks.userFindUnique.mockResolvedValue({ name: "홍길동", dept: { companyUid: "company-1" } });
    mocks.create.mockResolvedValue(row());

    const issued = await service.create("company-1", {
      userUid: "user-1",
      name: "오버셋 에이전트",
      scopes: ["layout:read", "layout:write"],
    });

    expect(issued.userName).toBe("홍길동");
    expect(typeof issued.secret).toBe("string");
    expect(issued.secret.length).toBeGreaterThan(0);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyUid: "company-1", userUid: "user-1" }),
      }),
    );
  });

  it("create rejects a delegating user from another company", async () => {
    mocks.userFindUnique.mockResolvedValue({ name: "홍길동", dept: { companyUid: "company-2" } });

    await expect(
      service.create("company-1", {
        userUid: "user-1",
        name: "오버셋 에이전트",
        scopes: ["layout:read", "layout:write"],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.USER_NOT_FOUND });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("update scopes the ownership check by company and maps the user name", async () => {
    mocks.findFirst.mockResolvedValue(row());
    mocks.update.mockResolvedValue(row({ name: "변경된 에이전트" }));
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    const updated = await service.update("company-1", { uid: "cred-1" }, { name: "변경된 에이전트" });

    expect(updated.userName).toBe("홍길동");
    expect(updated.name).toBe("변경된 에이전트");
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { uid: "cred-1", companyUid: "company-1" },
      select: expect.any(Object),
    });
  });

  it("update scopes the ownership check by userUid for self-service", async () => {
    mocks.findFirst.mockResolvedValue(row());
    mocks.update.mockResolvedValue(row());
    mocks.userFindMany.mockResolvedValue([{ uid: "user-1", name: "홍길동" }]);

    await service.update("company-1", { uid: "cred-1" }, { isUse: false }, "user-1");

    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { uid: "cred-1", companyUid: "company-1", userUid: "user-1" },
      select: expect.any(Object),
    });
  });

  it("remove scopes the ownership check by userUid for self-service", async () => {
    mocks.findFirst.mockResolvedValue(row());
    mocks.delete.mockResolvedValue({});

    await service.remove("company-1", { uid: "cred-1" }, "user-1");

    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { uid: "cred-1", companyUid: "company-1", userUid: "user-1" },
      select: expect.any(Object),
    });
    expect(mocks.delete).toHaveBeenCalledWith({ where: { uid: "cred-1" } });
  });

  it("remove rejects a credential owned by another user", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(
      service.remove("company-1", { uid: "cred-1" }, "user-1"),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(mocks.delete).not.toHaveBeenCalled();
  });
});
