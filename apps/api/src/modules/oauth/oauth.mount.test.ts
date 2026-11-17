import { createHash, randomBytes } from "node:crypto";
import * as bcrypt from "bcrypt";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { createMemoryOAuthStore } from "./test-memory-store";

type MemoryStore = ReturnType<typeof createMemoryOAuthStore>;

const holder = vi.hoisted(() => {
  // The consent form is HMAC-signed; configuration is read at module load.
  process.env.OAUTH_CONSENT_HMAC_SECRET = "test-consent-secret-0123456789abcdef";
  return { store: null as unknown };
});

const buildStore = async (): Promise<MemoryStore> => {
  if (holder.store === null) {
    const { createMemoryOAuthStore: create } = await import("./test-memory-store");
    holder.store = create({ uid: "user-1", name: "홍길동", companyUid: "company-1" });
  }
  return holder.store as MemoryStore;
};

vi.mock("./db", async () => {
  const store = await buildStore();
  return { oauthDb: store.oauthDb };
});

vi.mock("@publix/db", async () => {
  const store = await buildStore();
  return {
    prisma: store.prisma,
    LogAction: { AI_OAUTH_CONSENT: "AI_OAUTH_CONSENT", AI_OAUTH_REVOKE: "AI_OAUTH_REVOKE" },
    LogModule: { AGENT: "AGENT" },
  };
});

vi.mock("@/modules/log/log.service", () => ({ logService: { log: vi.fn(async () => undefined) } }));

vi.mock("@/modules/auth/auth.service", () => ({
  AuthService: class {
    verifyAccessToken = async (token: string) => {
      if (token !== "session-token") throw new Error("Session revoked by a newer login");
      return { uid: "user-1", name: "홍길동", companyUid: "company-1" };
    };
    verifyRefreshSession = async (token: string) => {
      if (token !== "refresh-token") throw new Error("Session is no longer active");
      return { uid: "user-1", name: "홍길동", companyUid: "company-1" };
    };
  },
}));

const { MCP_RESOURCE_URL, OAUTH_ISSUER } = await import("./config");
const { ccTokenInterceptor } = await import("./cc.token");
const { normalizeClientCredentials } = await import("./client-auth.middleware");
const { createAuthorizationServerRouter, oauthConfirmRouter } = await import("./oauth.route");
const { oauthBearerAuth } = await import("./bearer");
const { hashToken } = await import("./token.util");

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use("/authorize/confirm", oauthConfirmRouter);
  app.use("/token", normalizeClientCredentials, ccTokenInterceptor);
  app.use("/revoke", normalizeClientCredentials);
  app.use(createAuthorizationServerRouter());
  app.get("/protected", oauthBearerAuth, (req, res) => {
    res.status(200).json({ agent: req.agent });
  });
  return app;
};

const REDIRECT_URI = "https://client.example/callback";

const createVerifier = (): string => randomBytes(32).toString("base64url");

const challengeFor = (verifier: string): string =>
  createHash("sha256").update(verifier).digest("base64url");

const extractHidden = (html: string, name: string): string => {
  const match = new RegExp(`name="${name}" value="([^"]+)"`).exec(html);
  if (match === null || match[1] === undefined) throw new Error(`missing hidden field ${name}`);
  return match[1];
};

const registerClient = async (app: express.Express): Promise<string> => {
  const response = await request(app).post("/register").send({
    redirect_uris: [REDIRECT_URI],
    client_name: "테스트 커넥터",
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return String(response.body.client_id);
};

const authorize = async (
  app: express.Express,
  clientId: string,
  options: { scope?: string; verifier: string; cookie?: string } = { verifier: createVerifier() },
) => {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    state: "state-1",
    code_challenge: challengeFor(options.verifier),
    code_challenge_method: "S256",
    resource: MCP_RESOURCE_URL,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
  });
  return request(app)
    .get(`/authorize?${params.toString()}`)
    .set("Cookie", options.cookie ?? "access_token=session-token");
};

describe("OAuth HTTP surface (real SDK handlers)", () => {
  beforeEach(async () => {
    const store = await buildStore();
    store.seed.clients.length = 0;
    store.seed.grants.length = 0;
    store.seed.codes.length = 0;
    store.seed.tokens.length = 0;
  });

  it("serves discovery documents at the root", async () => {
    const app = buildApp();

    const as = await request(app).get("/.well-known/oauth-authorization-server");
    expect(as.status).toBe(200);
    expect(as.body.authorization_endpoint).toBe(`${OAUTH_ISSUER}/authorize`);
    expect(as.body.token_endpoint).toBe(`${OAUTH_ISSUER}/token`);

    const prm = await request(app).get("/.well-known/oauth-protected-resource/mcp/page-layout");
    expect(prm.status).toBe(200);
    expect(prm.body.resource).toBe(MCP_RESOURCE_URL);
    expect((prm.body.authorization_servers as string[]).map((value) => new URL(value).href)).toContain(
      new URL(OAUTH_ISSUER).href,
    );
  });

  it("registers only public clients and rejects a confidential request with invalid_client_metadata", async () => {
    const app = buildApp();

    const rejected = await request(app).post("/register").send({
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "client_secret_post",
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ error: "invalid_client_metadata" });

    const accepted = await request(app).post("/register").send({ redirect_uris: [REDIRECT_URI] });
    expect(accepted.status).toBe(201);
    expect(accepted.body).not.toHaveProperty("client_secret");
  });

  it("defaults scopes when the client omits them", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();

    const response = await authorize(app, clientId, { verifier });

    expect(response.status).toBe(200);
    expect(response.text).toContain("지면 읽기 및 편집");
  });

  it("completes register → authorize → confirm → token → bearer, and enforces one-time codes", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();

    const consent = await authorize(app, clientId, { verifier, scope: "layout:read layout:write" });
    expect(consent.status).toBe(200);
    const sealed = extractHidden(consent.text, "sealed");
    const csrf = extractHidden(consent.text, "csrf");
    const cookies = consent.headers["set-cookie"] as unknown as string[];
    expect(cookies.some((cookie) => cookie.startsWith("access_token="))).toBe(false);
    expect(cookies.some((cookie) => cookie.startsWith("refresh_token="))).toBe(false);

    const confirmed = await request(app)
      .post("/authorize/confirm")
      .set("Origin", OAUTH_ISSUER)
      .set("Cookie", `access_token=session-token; oauth_csrf=${csrf}`)
      .type("form")
      .send({ sealed, csrf, decision: "approve" });

    expect(confirmed.status).toBe(302);
    const location = new URL(String(confirmed.headers.location));
    const code = location.searchParams.get("code");
    expect(code).not.toBeNull();
    expect(location.searchParams.get("state")).toBe("state-1");
    expect((confirmed.headers["set-cookie"] as unknown as string[]).some((cookie) =>
      cookie.startsWith("access_token="),
    )).toBe(false);

    const tokenResponse = await request(app).post("/token").type("form").send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      resource: MCP_RESOURCE_URL,
    });
    expect(tokenResponse.status, JSON.stringify(tokenResponse.body)).toBe(200);
    const accessToken = String(tokenResponse.body.access_token);
    expect(accessToken.length).toBeGreaterThan(20);

    const protectedResponse = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(protectedResponse.status).toBe(200);
    expect(protectedResponse.body.agent).toMatchObject({
      userUid: "user-1",
      companyUid: "company-1",
      clientId,
    });
    expect(String(protectedResponse.body.agent.agentKey)).toMatch(/^gr_/);

    const replay = await request(app).post("/token").type("form").send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
    });
    expect(replay.status).toBe(400);
    expect(replay.body).toMatchObject({ error: "invalid_grant" });
  });

  it("rejects an expired authorization code with invalid_grant", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();
    const store = await buildStore();
    const client = store.seed.clients.find((row) => row.clientId === clientId);
    if (client === undefined) throw new Error("client not seeded");
    store.seed.codes.push({
      codeHash: hashToken("expired-code"),
      clientUid: client.uid,
      grantUid: "gr_expired",
      redirectUri: REDIRECT_URI,
      scopes: ["layout:read"],
      codeChallenge: challengeFor(verifier),
      codeChallengeMethod: "S256",
      resource: MCP_RESOURCE_URL,
      expiresAt: new Date(Date.now() - 1_000),
      usedAt: null,
      createdAt: new Date(),
    });

    const response = await request(app).post("/token").type("form").send({
      grant_type: "authorization_code",
      code: "expired-code",
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: "invalid_grant" });
  });

  it("revokes a token so the next request is rejected", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();
    const consent = await authorize(app, clientId, { verifier });
    const sealed = extractHidden(consent.text, "sealed");
    const csrf = extractHidden(consent.text, "csrf");
    const confirmed = await request(app)
      .post("/authorize/confirm")
      .set("Origin", OAUTH_ISSUER)
      .set("Cookie", `access_token=session-token; oauth_csrf=${csrf}`)
      .type("form")
      .send({ sealed, csrf, decision: "approve" });
    const code = new URL(String(confirmed.headers.location)).searchParams.get("code");
    const tokenResponse = await request(app).post("/token").type("form").send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
    });
    const accessToken = String(tokenResponse.body.access_token);

    const revoked = await request(app)
      .post("/revoke")
      .type("form")
      .send({ token: accessToken, client_id: clientId });
    expect(revoked.status).toBe(200);

    const afterRevoke = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(afterRevoke.status).toBe(401);
    expect(afterRevoke.headers["www-authenticate"]).toContain("invalid_token");
  });

  it("rejects a token issued for another resource", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();
    const consent = await authorize(app, clientId, { verifier });
    const sealed = extractHidden(consent.text, "sealed");
    const csrf = extractHidden(consent.text, "csrf");
    const confirmed = await request(app)
      .post("/authorize/confirm")
      .set("Origin", OAUTH_ISSUER)
      .set("Cookie", `access_token=session-token; oauth_csrf=${csrf}`)
      .type("form")
      .send({ sealed, csrf, decision: "approve" });
    const code = new URL(String(confirmed.headers.location)).searchParams.get("code");
    const tokenResponse = await request(app).post("/token").type("form").send({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
    });
    const accessToken = String(tokenResponse.body.access_token);
    const store = await buildStore();
    for (const row of store.seed.tokens) {
      if (row.accessTokenHash === hashToken(accessToken)) row.resource = "https://other.example/mcp";
    }

    const response = await request(app).get("/protected").set("Authorization", `Bearer ${accessToken}`);

    expect(response.status).toBe(401);
  });

  it("accepts a loopback redirect URI whose port differs from registration (RFC 8252)", async () => {
    const app = buildApp();
    const registered = await request(app)
      .post("/register")
      .send({ redirect_uris: ["http://127.0.0.1:11111/callback"], token_endpoint_auth_method: "none" });
    const clientId = String(registered.body.client_id);
    const verifier = createVerifier();
    const requested = "http://127.0.0.1:22222/callback";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: requested,
      code_challenge: challengeFor(verifier),
      code_challenge_method: "S256",
    });

    const consent = await request(app)
      .get(`/authorize?${params.toString()}`)
      .set("Cookie", "access_token=session-token");
    expect(consent.status).toBe(200);

    const sealed = extractHidden(consent.text, "sealed");
    const csrf = extractHidden(consent.text, "csrf");
    const confirmed = await request(app)
      .post("/authorize/confirm")
      .set("Origin", OAUTH_ISSUER)
      .set("Cookie", `access_token=session-token; oauth_csrf=${csrf}`)
      .type("form")
      .send({ sealed, csrf, decision: "approve" });

    expect(confirmed.status).toBe(302);
    expect(String(confirmed.headers.location)).toContain("http://127.0.0.1:22222/callback");
  });

  it("rejects a consent submission without a live session", async () => {
    const app = buildApp();
    const clientId = await registerClient(app);
    const verifier = createVerifier();
    const response = await authorize(app, clientId, { verifier, cookie: "access_token=stale" });

    expect(response.status).toBe(401);
    expect(response.text).toContain("로그인이 필요합니다");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("issues and refreshes tokens for a machine client over Basic auth", async () => {
    const app = buildApp();
    const store = await buildStore();
    const secret = "cs_machine_secret";
    const client = await store.oauthDb.client.create({
      data: {
        clientId: "mcp_machine",
        clientSecretHash: bcrypt.hashSync(secret, 4),
        name: "배치",
        grantTypes: ["client_credentials", "refresh_token"],
        tokenAuthMethod: "client_secret_basic",
        registrationSource: "admin",
        isMachine: true,
      },
    });
    await store.oauthDb.grant.upsert({
      where: { clientUid_userUid: { clientUid: client.uid, userUid: "user-1" } },
      create: {
        uid: "gr_machine",
        clientUid: client.uid,
        companyUid: "company-1",
        userUid: "user-1",
        scopes: ["layout:read"],
        consentedAt: new Date(),
        isUse: true,
      },
      update: {},
    });
    const basic = `Basic ${Buffer.from(`mcp_machine:${secret}`).toString("base64")}`;

    const issued = await request(app)
      .post("/token")
      .set("Authorization", basic)
      .type("form")
      .send({ grant_type: "client_credentials" });
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);

    const refreshed = await request(app)
      .post("/token")
      .set("Authorization", basic)
      .type("form")
      .send({ grant_type: "refresh_token", refresh_token: String(issued.body.refresh_token) });
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);

    const protectedResponse = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${String(refreshed.body.access_token)}`);
    expect(protectedResponse.status).toBe(200);
    expect(String(protectedResponse.body.agent.agentKey)).toBe("gr_machine");
  });

  it("rejects client_credentials without credentials as invalid_client", async () => {
    const app = buildApp();
    const response = await request(app)
      .post("/token")
      .type("form")
      .send({ grant_type: "client_credentials" });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ error: "invalid_client" });
  });
});
