import { InvalidClientMetadataError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), create: vi.fn(), count: vi.fn() }));

vi.mock("./db", () => ({
  oauthDb: { client: { findUnique: mocks.findUnique, create: mocks.create, count: mocks.count } },
}));

const { createClientStore } = await import("./client.store");

const metadata = (overrides: Record<string, unknown> = {}) => ({
  redirect_uris: ["https://client.example/callback"],
  client_name: "테스트 클라이언트",
  ...overrides,
});

const storedRow = (overrides: Record<string, unknown> = {}) => ({
  clientId: "mcp_generated",
  name: "테스트 클라이언트",
  redirectUris: ["https://client.example/callback"],
  grantTypes: ["authorization_code", "refresh_token"],
  tokenAuthMethod: "none",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

const expectMetadataError = async (promise: unknown, pattern: RegExp): Promise<void> => {
  try {
    await promise;
    throw new Error("Expected the registration to be rejected");
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidClientMetadataError);
    expect((error as { errorCode: string }).errorCode).toBe("invalid_client_metadata");
    expect((error as Error).message).toMatch(pattern);
  }
};

const testStore = (): {
  getClient: ReturnType<typeof createClientStore>["getClient"];
  registerClient: NonNullable<ReturnType<typeof createClientStore>["registerClient"]>;
} => {
  const store = createClientStore();
  const { registerClient } = store;
  if (registerClient === undefined) throw new Error("registerClient must be implemented");
  return { getClient: store.getClient, registerClient };
};

describe("createClientStore", () => {
  beforeEach(() => {
    mocks.findUnique.mockReset();
    mocks.create.mockReset();
    mocks.count.mockReset();
    mocks.count.mockResolvedValue(0);
  });

  it("returns undefined for an unknown client", async () => {
    mocks.findUnique.mockResolvedValue(null);

    await expect(testStore().getClient("mcp_unknown")).resolves.toBeUndefined();
  });

  it("returns undefined for a disabled client", async () => {
    mocks.findUnique.mockResolvedValue({ ...storedRow(), isUse: false });

    await expect(testStore().getClient("mcp_generated")).resolves.toBeUndefined();
  });

  it("maps a stored client to SDK client information", async () => {
    mocks.findUnique.mockResolvedValue({ ...storedRow(), isUse: true });

    await expect(testStore().getClient("mcp_generated")).resolves.toMatchObject({
      client_id: "mcp_generated",
      client_name: "테스트 클라이언트",
      redirect_uris: ["https://client.example/callback"],
      token_endpoint_auth_method: "none",
      scope: "layout:read layout:write",
    });
  });

  it("rejects a non-loopback http redirect URI", async () => {
    await expectMetadataError(
      testStore().registerClient(metadata({ redirect_uris: ["http://evil.example/cb"] })),
      /https URLs/,
    );
  });

  it("accepts a loopback http redirect URI", async () => {
    mocks.create.mockResolvedValue(storedRow({ redirectUris: ["http://localhost:3000/cb"] }));

    await expect(
      Promise.resolve(testStore().registerClient(metadata({ redirect_uris: ["http://localhost:3000/cb"] }))),
    ).resolves.toMatchObject({ client_id: "mcp_generated" });
  });

  it("rejects more than eight redirect URIs", async () => {
    const uris = Array.from({ length: 9 }, (_, index) => `https://client.example/cb${String(index)}`);

    await expectMetadataError(
      testStore().registerClient(metadata({ redirect_uris: uris })),
      /1-8 entries/,
    );
  });

  it("refuses to mint machine clients through dynamic registration", async () => {
    await expectMetadataError(
      testStore().registerClient(metadata({ grant_types: ["client_credentials"] })),
      /subset/,
    );
  });

  it("rejects confidential registration (DCR is public-only)", async () => {
    await expectMetadataError(
      testStore().registerClient(metadata({ token_endpoint_auth_method: "client_secret_post" })),
      /public clients only/,
    );
  });

  it("refuses registration once the global cap is reached", async () => {
    mocks.count.mockResolvedValue(200);

    await expectMetadataError(testStore().registerClient(metadata()), /limit reached/);
  });

  it("registers a public client and never returns a secret", async () => {
    mocks.create.mockResolvedValue(storedRow());

    const result = await Promise.resolve(testStore().registerClient(metadata()));

    expect(result).not.toHaveProperty("client_secret");
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isMachine: false,
          registrationSource: "dcr",
          clientSecretHash: null,
          tokenAuthMethod: "none",
        }),
      }),
    );
  });
});
