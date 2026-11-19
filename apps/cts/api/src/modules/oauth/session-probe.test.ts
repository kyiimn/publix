import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { probeSession } from "./session-probe";

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  verifyRefreshSession: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/modules/auth/auth.service", () => ({
  AuthService: class {
    verifyAccessToken = mocks.verifyAccessToken;
    verifyRefreshSession = mocks.verifyRefreshSession;
    refresh = mocks.refresh;
  },
}));

const makeReq = (cookies: Record<string, string> = {}): Request =>
  ({ cookies }) as unknown as Request;

describe("probeSession", () => {
  beforeEach(() => {
    mocks.verifyAccessToken.mockReset();
    mocks.verifyRefreshSession.mockReset();
    mocks.refresh.mockReset();
  });

  it("returns null when no session cookie is present", async () => {
    await expect(probeSession(makeReq())).resolves.toBeNull();
    expect(mocks.verifyAccessToken).not.toHaveBeenCalled();
  });

  it("returns the delegating identity for a live access token", async () => {
    mocks.verifyAccessToken.mockResolvedValue({
      uid: "user-1",
      name: "홍길동",
      companyUid: "company-1",
    });

    await expect(probeSession(makeReq({ access_token: "token" }))).resolves.toEqual({
      userUid: "user-1",
      userName: "홍길동",
      companyUid: "company-1",
    });
  });

  it("never rotates the session — it must not call the auth refresh path", async () => {
    mocks.verifyAccessToken.mockResolvedValue({
      uid: "user-1",
      name: "홍길동",
      companyUid: "company-1",
    });

    await probeSession(makeReq({ access_token: "token", refresh_token: "refresh" }));

    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("returns null when verification rejects (expired or superseded session)", async () => {
    mocks.verifyAccessToken.mockRejectedValue(new Error("Session revoked by a newer login"));

    await expect(probeSession(makeReq({ access_token: "token" }))).resolves.toBeNull();
  });

  it("returns null for an empty access cookie", async () => {
    await expect(probeSession(makeReq({ access_token: "" }))).resolves.toBeNull();
    expect(mocks.verifyAccessToken).not.toHaveBeenCalled();
  });

  it("falls back to the read-only refresh check when only that cookie is usable", async () => {
    mocks.verifyAccessToken.mockRejectedValue(new Error("jwt expired"));
    mocks.verifyRefreshSession.mockResolvedValue({
      uid: "user-1",
      name: "홍길동",
      companyUid: "company-1",
    });

    await expect(
      probeSession(makeReq({ access_token: "stale", refresh_token: "refresh" })),
    ).resolves.toEqual({ userUid: "user-1", userName: "홍길동", companyUid: "company-1" });
    expect(mocks.verifyRefreshSession).toHaveBeenCalledWith("refresh");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("returns null when both cookies are unusable", async () => {
    mocks.verifyAccessToken.mockRejectedValue(new Error("jwt expired"));
    mocks.verifyRefreshSession.mockRejectedValue(new Error("Session is no longer active"));

    await expect(
      probeSession(makeReq({ access_token: "stale", refresh_token: "rotated" })),
    ).resolves.toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
