import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getE2eConfig, type E2eConfig } from "../lib/env";
import { login, revokeMachineClient } from "../lib/api";

/**
 * OAuth 2.1 end-to-end: the interactive consent flow against the real API and
 * browser, plus the invariants that unit tests cannot observe — the human
 * session must not be mutated, revocation takes effect on the next request, and
 * an agent token must not work on user endpoints.
 */

/** Callback receiver for the authorization redirect. */
type CallbackServer = {
  redirectUri: string;
  waitForCallback: Promise<{ code: string; state: string }>;
  close: () => Promise<void>;
};

/** Waits this long for the browser to hit the redirect URI. */
const CALLBACK_TIMEOUT_MS = 15_000;

/**
 * Starts a one-shot loopback HTTP server that captures the authorization code.
 *
 * @returns The registered redirect URI, the pending callback promise, and a close handle.
 * @throws {Error} When the browser does not reach the callback in time.
 *
 * @example
 * ```typescript
 * const callback = await startCallbackServer();
 * ```
 */
const startCallbackServer = async (): Promise<CallbackServer> => {
  let resolveCallback: (value: { code: string; state: string }) => void = () => undefined;
  let rejectCallback: (reason: Error) => void = () => undefined;
  const waitForCallback = new Promise<{ code: string; state: string }>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  const timer = setTimeout(() => {
    rejectCallback(new Error("Authorization callback was not received"));
  }, CALLBACK_TIMEOUT_MS);

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") ?? "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<html><body>연결이 완료되었습니다. 이 창을 닫아도 됩니다.</body></html>");
    if (code !== null) resolveCallback({ code, state });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("callback server bind failed");

  return {
    redirectUri: `http://127.0.0.1:${String(address.port)}/callback`,
    waitForCallback: waitForCallback.finally(() => {
      clearTimeout(timer);
    }),
    close: async (): Promise<void> => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  };
};

/** PKCE verifier/challenge pair. */
type Pkce = { verifier: string; challenge: string };

/**
 * Creates a PKCE verifier and its S256 challenge.
 *
 * @returns The pair.
 */
const createPkce = (): Pkce => {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
};

/**
 * Registers a public client through DCR.
 *
 * @param apiUrl - API origin.
 * @param redirectUri - Loopback callback URI.
 * @returns The generated client id.
 */
const registerClient = async (apiUrl: string, redirectUri: string): Promise<string> => {
  const response = await fetch(`${apiUrl}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      redirect_uris: [redirectUri],
      client_name: "e2e-oauth",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    }),
  });
  const body = (await response.json()) as { client_id?: unknown };
  if (!response.ok || typeof body.client_id !== "string") {
    throw new Error(`register failed (${String(response.status)})`);
  }
  return body.client_id;
};

/**
 * Discovers the canonical MCP resource identifier from protected-resource metadata.
 *
 * @param apiUrl - API origin.
 * @returns The resource URL advertised by the server.
 */
const discoverResource = async (apiUrl: string): Promise<string> => {
  const response = await fetch(`${apiUrl}/.well-known/oauth-protected-resource/mcp/page-layout`);
  const body = (await response.json()) as { resource?: unknown };
  if (typeof body.resource !== "string") throw new Error("PRM missing resource");
  return body.resource;
};

/**
 * Builds an authorization URL.
 *
 * @param apiUrl - API origin.
 * @param input - Client, redirect, PKCE, and state values.
 * @returns Absolute authorize URL.
 */
const buildAuthorizeUrl = (
  apiUrl: string,
  input: {
    clientId: string;
    redirectUri: string;
    pkce: Pkce;
    state: string;
    scopes: string;
    resource: string;
  },
): string => {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    code_challenge: input.pkce.challenge,
    code_challenge_method: "S256",
    scope: input.scopes,
    resource: input.resource,
  });
  return `${apiUrl}/authorize?${params.toString()}`;
};

/**
 * Exchanges an authorization code for an access token.
 *
 * @param apiUrl - API origin.
 * @param input - Client, code, redirect, and verifier.
 * @returns The bearer token.
 */
const exchangeCode = async (
  apiUrl: string,
  input: { clientId: string; code: string; redirectUri: string; verifier: string },
): Promise<string> => {
  const response = await fetch(`${apiUrl}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      code_verifier: input.verifier,
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
    }).toString(),
  });
  const body = (await response.json()) as { access_token?: unknown };
  if (!response.ok || typeof body.access_token !== "string") {
    throw new Error(`token exchange failed (${String(response.status)}): ${JSON.stringify(body)}`);
  }
  return body.access_token;
};

/**
 * Sends one JSON-RPC request to the MCP endpoint with a bearer token.
 *
 * @param apiUrl - API origin.
 * @param accessToken - Agent token.
 * @param payload - JSON-RPC envelope.
 * @returns The HTTP status.
 */
const callMcp = async (
  apiUrl: string,
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<number> => {
  const response = await fetch(`${apiUrl}/mcp/page-layout`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  return response.status;
};

/**
 * Runs `initialize` followed by a real `tools/call` over the bearer path.
 *
 * @param apiUrl - API origin.
 * @param accessToken - Agent token.
 * @returns The `tools/call` HTTP status.
 *
 * @example
 * ```typescript
 * expect(await callMcpTool(cfg.apiUrl, agentToken)).toBe(200);
 * ```
 */
const callMcpTool = async (apiUrl: string, accessToken: string): Promise<number> => {
  const initialized = await callMcp(apiUrl, accessToken, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "e2e-oauth", version: "0.1.0" },
    },
  });
  if (initialized !== 200) return initialized;

  return callMcp(apiUrl, accessToken, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "layout.layouts.list", arguments: {} },
  });
};

/**
 * Finds the consent grant created for a client.
 *
 * @param apiUrl - API origin.
 * @param accessToken - Admin session cookie value.
 * @param userUid - Delegating user uid.
 * @param clientId - Public client id (`mcp_…`).
 * @returns The grant row, or `null` when consent never completed.
 */
const findConsentGrant = async (
  apiUrl: string,
  accessToken: string,
  userUid: string,
  clientId: string,
): Promise<{ uid: string; clientUid: string } | null> => {
  const response = await fetch(
    `${apiUrl}/admin/oauth/grants?userUid=${encodeURIComponent(userUid)}`,
    { headers: { cookie: `access_token=${accessToken}` } },
  );
  const body = (await response.json()) as {
    data?: { uid: string; clientUid: string; clientId: string }[];
  };
  return body.data?.find((row) => row.clientId === clientId) ?? null;
};

/**
 * Reads the current user's uid from the cookie-authenticated endpoint.
 *
 * @param apiUrl - API origin.
 * @param accessToken - Human session token.
 * @returns The user uid.
 */
const fetchUserId = async (apiUrl: string, accessToken: string): Promise<string> => {
  const response = await fetch(`${apiUrl}/auth/me`, {
    headers: { cookie: `access_token=${accessToken}` },
  });
  const body = (await response.json()) as { data?: { uid?: unknown } };
  if (!response.ok || typeof body.data?.uid !== "string") throw new Error("auth/me failed");
  return body.data.uid;
};

test.describe.serial("MCP OAuth 2.1", () => {
  let cfg: E2eConfig;
  let accessToken = "";
  let userId = "";
  let resource = "";
  let callback: CallbackServer | null = null;
  let clientId = "";
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let agentToken = "";

  test.beforeAll(async ({ browser }) => {
    cfg = getE2eConfig();
    accessToken = await login(cfg.apiUrl, cfg.loginId, cfg.password);
    userId = await fetchUserId(cfg.apiUrl, accessToken);
    resource = await discoverResource(cfg.apiUrl);
    callback = await startCallbackServer();
    clientId = await registerClient(cfg.apiUrl, callback.redirectUri);

    context = await browser.newContext();
    await context.addCookies([{ name: "access_token", value: accessToken, url: cfg.apiUrl }]);
    page = await context.newPage();
  });

  test.afterAll(async () => {
    await context?.close().catch(() => undefined);
    await callback?.close().catch(() => undefined);
    if (cfg !== undefined && accessToken !== "" && userId !== "" && clientId !== "") {
      // The client endpoint keys on the OAuthClient uid, not on `client_id`;
      // the grant row exposes both. Without a completed consent there is no
      // grant, so cleanup is best-effort by design.
      const grant = await findConsentGrant(cfg.apiUrl, accessToken, userId, clientId).catch(
        () => null,
      );
      if (grant !== null) {
        await revokeMachineClient(cfg.apiUrl, accessToken, grant.clientUid).catch(() => undefined);
      }
    }
  });

  test("consent completes without mutating the human session", async () => {
    if (page === null || callback === null || cfg === undefined) throw new Error("setup missing");
    const pkce = createPkce();
    const authorizeUrl = buildAuthorizeUrl(cfg.apiUrl, {
      clientId,
      redirectUri: callback.redirectUri,
      pkce,
      state: "e2e-state",
      scopes: "layout:read layout:write",
      resource,
    });

    const probe = await fetch(authorizeUrl, {
      headers: { cookie: `access_token=${accessToken}` },
      redirect: "manual",
    });
    expect(probe.status).toBe(200);
    const probeCookies = probe.headers.getSetCookie();
    expect(probeCookies.some((cookie) => cookie.startsWith("access_token="))).toBe(false);

    await page.goto(authorizeUrl);
    await expect(page.getByRole("heading", { name: "AI 서비스 연결 승인" })).toBeVisible();
    await expect(page.getByText("지면 읽기 및 편집")).toBeVisible();

    await page.getByRole("button", { name: "승인" }).click();
    const { code, state } = await callback.waitForCallback;
    expect(state).toBe("e2e-state");

    agentToken = await exchangeCode(cfg.apiUrl, {
      clientId,
      code,
      redirectUri: callback.redirectUri,
      verifier: pkce.verifier,
    });

    const stillLoggedIn = await fetch(`${cfg.apiUrl}/auth/me`, {
      headers: { cookie: `access_token=${accessToken}` },
    });
    expect(stillLoggedIn.status).toBe(200);

    expect(await callMcpTool(cfg.apiUrl, agentToken)).toBe(200);
  });

  test("an agent token cannot be used on user endpoints", async () => {
    const response = await fetch(`${cfg.apiUrl}/auth/me`, {
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(response.status).toBe(401);
  });

  test("revoking the grant blocks the next request", async () => {
    const grantsResponse = await fetch(
      `${cfg.apiUrl}/admin/oauth/grants?userUid=${encodeURIComponent(userId)}`,
      { headers: { cookie: `access_token=${accessToken}` } },
    );
    const grantsBody = (await grantsResponse.json()) as {
      data?: { uid: string; clientId: string }[];
    };
    const grant = grantsBody.data?.find((row) => row.clientId === clientId);
    if (grant === undefined) throw new Error("consent grant not found");

    const revoked = await fetch(`${cfg.apiUrl}/admin/oauth/grants/${grant.uid}`, {
      method: "DELETE",
      headers: { cookie: `access_token=${accessToken}` },
    });
    expect(revoked.status).toBe(204);

    expect(await callMcpTool(cfg.apiUrl, agentToken)).toBe(401);
  });

  test("an unauthenticated browser is told to log in, without a login form", async ({ browser }) => {
    if (callback === null || cfg === undefined) throw new Error("setup missing");
    const pkce = createPkce();
    const authorizeUrl = buildAuthorizeUrl(cfg.apiUrl, {
      clientId,
      redirectUri: callback.redirectUri,
      pkce,
      state: "e2e-anon",
      scopes: "layout:read",
      resource,
    });

    const anonymous = await browser.newContext();
    try {
      const anonymousPage = await anonymous.newPage();
      const response = await anonymousPage.goto(authorizeUrl);
      expect(response?.status()).toBe(401);
      await expect(anonymousPage.getByText("로그인이 필요합니다")).toBeVisible();
      await expect(anonymousPage.locator("input[type=password]")).toHaveCount(0);
    } finally {
      await anonymous.close();
    }
  });
});
