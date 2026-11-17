import { beforeEach, describe, expect, it, vi } from "vitest";
import * as bcrypt from "bcrypt";
import { ErrorCode } from "@publix/core";
import { verifyAgentCredentials } from "./agent-token.service";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock("@publix/db", () => ({
  prisma: {
    agentCredential: { findUnique: mocks.findUnique },
    userInfo: { findUnique: mocks.findUser },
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

describe("verifyAgentCredentials", () => {
  beforeEach(() => {
    mocks.findUnique.mockReset();
    mocks.findUser.mockReset();
  });

  it("returns the delegating identity for a valid key id and secret", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());
    mocks.findUser.mockResolvedValue({ name: "홍길동" });

    const result = await verifyAgentCredentials("ag_1", "secret-123");

    expect(result).toEqual({
      agentUid: "cred-1",
      keyId: "ag_1",
      userUid: "user-1",
      userName: "홍길동",
      companyUid: "company-1",
      scopes: ["layout:read", "layout:write"],
    });
  });

  it("rejects a wrong secret through the bcrypt compare path", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow());

    await expect(verifyAgentCredentials("ag_1", "wrong-secret")).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
    expect(mocks.findUser).not.toHaveBeenCalled();
  });

  it("rejects an unknown key id", async () => {
    mocks.findUnique.mockResolvedValue(null);

    await expect(verifyAgentCredentials("ag_unknown", "secret-123")).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
  });

  it("rejects a disabled credential", async () => {
    mocks.findUnique.mockResolvedValue(credentialRow({ isUse: false }));

    await expect(verifyAgentCredentials("ag_1", "secret-123")).rejects.toMatchObject({
      code: ErrorCode.AGENT_DISABLED,
    });
  });

  it("rejects an expired credential", async () => {
    mocks.findUnique.mockResolvedValue(
      credentialRow({ expiresAt: new Date(Date.now() - 1_000) }),
    );

    await expect(verifyAgentCredentials("ag_1", "secret-123")).rejects.toMatchObject({
      code: ErrorCode.AGENT_DISABLED,
    });
  });

  it("rejects empty key id or secret", async () => {
    await expect(verifyAgentCredentials("", "secret-123")).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
    await expect(verifyAgentCredentials("ag_1", "")).rejects.toMatchObject({
      code: ErrorCode.INVALID_TOKEN,
    });
  });
});
