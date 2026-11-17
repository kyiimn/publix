import { describe, expect, it } from "vitest";
import { openPayload, sealPayload, type ConsentPayload } from "./consent.payload";

const SECRET = "test-secret-that-is-long-enough-0123456789";

const payload = (overrides: Partial<ConsentPayload> = {}): ConsentPayload => ({
  clientId: "mcp_1",
  redirectUri: "https://client.example/callback",
  scopes: ["layout:read", "layout:write"],
  state: "state-1",
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
  resource: "https://api.example/mcp/page-layout",
  userUid: "user-1",
  exp: 2_000,
  ...overrides,
});

describe("consent payload sealing", () => {
  it("round-trips a sealed payload", () => {
    const sealed = sealPayload(payload(), SECRET);

    expect(openPayload(sealed, "user-1", SECRET, 1_000)).toEqual(payload());
  });

  it("rejects a tampered body", () => {
    const sealed = sealPayload(payload(), SECRET);
    const [body, mac] = sealed.split(".");
    const forgedBody = Buffer.from(
      JSON.stringify(payload({ redirectUri: "https://attacker.example/cb" })),
    ).toString("base64url");

    expect(openPayload(`${forgedBody}.${String(mac)}`, "user-1", SECRET, 1_000)).toBeNull();
    expect(openPayload(`${String(body)}.${String(mac)}`, "user-1", SECRET, 1_000)).not.toBeNull();
  });

  it("rejects a tampered signature", () => {
    const sealed = sealPayload(payload(), SECRET);
    const [body] = sealed.split(".");

    expect(openPayload(`${String(body)}.forged`, "user-1", SECRET, 1_000)).toBeNull();
  });

  it("rejects an expired payload", () => {
    const sealed = sealPayload(payload({ exp: 1_000 }), SECRET);

    expect(openPayload(sealed, "user-1", SECRET, 1_000)).toBeNull();
    expect(openPayload(sealed, "user-1", SECRET, 999)).not.toBeNull();
  });

  it("rejects a payload issued for another user", () => {
    const sealed = sealPayload(payload(), SECRET);

    expect(openPayload(sealed, "user-2", SECRET, 1_000)).toBeNull();
  });

  it("rejects malformed input without throwing", () => {
    expect(openPayload("no-separator", "user-1", SECRET, 1_000)).toBeNull();
    expect(openPayload(".only-mac", "user-1", SECRET, 1_000)).toBeNull();
    expect(openPayload("not-base64.!", "user-1", SECRET, 1_000)).toBeNull();
  });
});
