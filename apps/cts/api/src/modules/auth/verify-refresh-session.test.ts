import { SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";

const REFRESH_SECRET = "b".repeat(32);

const mocks = vi.hoisted(() => {
  process.env.JWT_ACCESS_SECRET = "a".repeat(32);
  process.env.JWT_REFRESH_SECRET = "b".repeat(32);
  return {
    tokenFindUnique: vi.fn(),
    tokenFindFirst: vi.fn(),
    userFindUnique: vi.fn(),
  };
});

vi.mock("@publix/cts-db", () => ({
  prisma: {
    userToken: { findUnique: mocks.tokenFindUnique, findFirst: mocks.tokenFindFirst },
    userInfo: { findUnique: mocks.userFindUnique },
  },
}));

const { AuthService } = await import("./auth.service");

const signRefresh = (subject: string, sessionId: string, secret = REFRESH_SECRET): Promise<string> =>
  new SignJWT({ sub: subject, sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));

const userRow = (
  roleOverrides: Record<string, unknown> = {},
  companyRoles: { mcpLimit: number }[] = [{ mcpLimit: 0 }],
) => ({
  uid: "user-1",
  deptUid: "dept-1",
  loginId: "user",
  name: "홍길동",
  email: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  dept: { companyUid: "company-1", name: "편집부", company: { name: "퍼블릭스", companyRoles } },
  userRoles: [
    {
      mediaUid: null,
      media: null,
      isAdmin: false,
      isPlanner: false,
      isEditor: true,
      isAd: false,
      isPrintControl: false,
      isUse: true,
      ...roleOverrides,
    },
  ],
});

describe("AuthService.verifyRefreshSession", () => {
  const service = new AuthService();

  beforeEach(() => {
    mocks.tokenFindUnique.mockReset();
    mocks.tokenFindFirst.mockReset();
    mocks.userFindUnique.mockReset();
    mocks.tokenFindUnique.mockResolvedValue({
      userUid: "user-1",
      sessionId: "sid-1",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.tokenFindFirst.mockResolvedValue({ sessionId: "sid-1" });
    mocks.userFindUnique.mockResolvedValue(userRow());
  });

  it("returns the active user without writing to the session", async () => {
    const token = await signRefresh("user-1", "sid-1");

    await expect(service.verifyRefreshSession(token)).resolves.toMatchObject({
      uid: "user-1",
      companyUid: "company-1",
      deptName: "편집부",
      isEditor: true,
    });
  });

  it("rejects a token that is no longer the active row (rotated or superseded)", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.tokenFindUnique.mockResolvedValue(null);

    await expect(service.verifyRefreshSession(token)).rejects.toMatchObject({
      code: ErrorCode.SESSION_REVOKED,
    });
  });

  it("rejects a session id that does not match the stored row", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.tokenFindUnique.mockResolvedValue({
      userUid: "user-1",
      sessionId: "sid-2",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(service.verifyRefreshSession(token)).rejects.toMatchObject({
      code: ErrorCode.SESSION_REVOKED,
    });
  });

  it("rejects an expired session row", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.tokenFindUnique.mockResolvedValue({
      userUid: "user-1",
      sessionId: "sid-1",
      expiresAt: new Date(Date.now() - 1_000),
    });

    await expect(service.verifyRefreshSession(token)).rejects.toMatchObject({
      code: ErrorCode.SESSION_REVOKED,
    });
  });

  it("rejects a token signed with another secret", async () => {
    const token = await signRefresh("user-1", "sid-1", "c".repeat(32));

    await expect(service.verifyRefreshSession(token)).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
  });

  it("rejects a deactivated role even with an active session row", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.userFindUnique.mockResolvedValue(userRow({ isUse: false }));

    await expect(service.verifyRefreshSession(token)).rejects.toMatchObject({
      code: ErrorCode.USER_DISABLED,
    });
  });

  it("returns a negative mcpLimit from the company role", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.userFindUnique.mockResolvedValue(userRow({}, [{ mcpLimit: -1 }]));

    await expect(service.verifyRefreshSession(token)).resolves.toMatchObject({ mcpLimit: -1 });
  });

  it("returns the configured mcpLimit from the company role", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.userFindUnique.mockResolvedValue(userRow({}, [{ mcpLimit: 5 }]));

    await expect(service.verifyRefreshSession(token)).resolves.toMatchObject({ mcpLimit: 5 });
  });

  it("falls back to an unlimited mcpLimit when the company has no role", async () => {
    const token = await signRefresh("user-1", "sid-1");
    mocks.userFindUnique.mockResolvedValue(userRow({}, []));

    await expect(service.verifyRefreshSession(token)).resolves.toMatchObject({ mcpLimit: 0 });
  });
});
