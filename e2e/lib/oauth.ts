import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { type Browser, type BrowserContext } from "@playwright/test";
import { login } from "./api";

/**
 * OAuth 2.1 consent-flow helpers shared across the MCP E2E specs.
 *
 * These drive the real browser consent path: DCR public client registration,
 * PKCE, `/authorize`, human approval, and the authorization-code exchange.
 */

/** Callback receiver for the authorization redirect. */
export type CallbackServer = {
  redirectUri: string;
  waitForCallback: Promise<{ code: string; state: string }>;
  close: () => Promise<void>;
};

/** PKCE verifier/challenge pair. */
export type Pkce = { verifier: string; challenge: string };

/** Human credentials used to log the consent-approving session in. */
export type AgentCredentials = { loginId: string; password: string };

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
export const startCallbackServer = async (): Promise<CallbackServer> => {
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

/**
 * Creates a PKCE verifier and its S256 challenge.
 *
 * @returns The pair.
 *
 * @example
 * ```typescript
 * const pkce = createPkce();
 * ```
 */
export const createPkce = (): Pkce => {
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
 * @throws {Error} When registration fails.
 *
 * @example
 * ```typescript
 * const clientId = await registerClient(apiUrl, redirectUri);
 * ```
 */
export const registerClient = async (apiUrl: string, redirectUri: string): Promise<string> => {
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
 * @throws {Error} When the metadata is missing the resource.
 *
 * @example
 * ```typescript
 * const resource = await discoverResource(apiUrl);
 * ```
 */
export const discoverResource = async (apiUrl: string): Promise<string> => {
  const response = await fetch(`${apiUrl}/.well-known/oauth-protected-resource/mcp/layout`);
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
 *
 * @example
 * ```typescript
 * const url = buildAuthorizeUrl(apiUrl, { clientId, redirectUri, pkce, state, scopes, resource });
 * ```
 */
export const buildAuthorizeUrl = (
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
 * @throws {Error} When the token endpoint rejects the exchange.
 *
 * @example
 * ```typescript
 * const token = await exchangeCode(apiUrl, { clientId, code, redirectUri, verifier });
 * ```
 */
export const exchangeCode = async (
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
 * Finds the consent grant created for a client.
 *
 * @param apiUrl - API origin.
 * @param accessToken - Admin session cookie value.
 * @param userUid - Delegating user uid.
 * @param clientId - Public client id (`mcp_…`).
 * @returns The grant row, or `null` when consent never completed.
 *
 * @example
 * ```typescript
 * const grant = await findConsentGrant(apiUrl, accessToken, userUid, clientId);
 * ```
 */
export const findConsentGrant = async (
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
 * @throws {Error} When the endpoint fails or returns no uid.
 *
 * @example
 * ```typescript
 * const uid = await fetchUserId(apiUrl, accessToken);
 * ```
 */
export const fetchUserId = async (apiUrl: string, accessToken: string): Promise<string> => {
  const response = await fetch(`${apiUrl}/auth/me`, {
    headers: { cookie: `access_token=${accessToken}` },
  });
  const body = (await response.json()) as { data?: { uid?: unknown } };
  if (!response.ok || typeof body.data?.uid !== "string") throw new Error("auth/me failed");
  return body.data.uid;
};

/**
 * Runs the full browser consent flow and returns an agent access token.
 *
 * Logs in with the human credentials, resolves the user uid, discovers the
 * protected resource, starts a loopback callback server, registers a DCR
 * public client, drives `/authorize` through a fresh browser context (with the
 * human session cookie injected), clicks `승인`, and exchanges the returned
 * code for a bearer token. The created consent grant uid is looked up so the
 * caller can revoke it afterwards.
 *
 * @param browser - Playwright browser to open the consent context from.
 * @param apiUrl - API origin.
 * @param credentials - Human login id and password for the approving session.
 * @param options - Optional overrides (`scopes`, or a pre-acquired human `accessToken`
 *   to avoid a second login, which the single-session policy would use to invalidate
 *   the caller's existing session).
 * @returns The agent access token, public client id, grant uid, and an idempotent close handle.
 * @throws {Error} When consent does not complete, the callback times out, or no grant row appears.
 *
 * @example
 * ```typescript
 * const { accessToken, grantUid, close } = await obtainAgentToken(browser, apiUrl, credentials);
 * ```
 */
export const obtainAgentToken = async (
  browser: Browser,
  apiUrl: string,
  credentials: AgentCredentials,
  options?: { scopes?: string; accessToken?: string },
): Promise<{
  accessToken: string;
  clientId: string;
  grantUid: string;
  close: () => Promise<void>;
}> => {
  const scopes = options?.scopes ?? "layout:read layout:write";
  let callback: CallbackServer | null = null;
  let context: BrowserContext | null = null;
  let closed = false;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await context?.close().catch(() => undefined);
    await callback?.close().catch(() => undefined);
  };

  try {
    const accessToken =
      options?.accessToken ?? (await login(apiUrl, credentials.loginId, credentials.password));
    const userUid = await fetchUserId(apiUrl, accessToken);
    const resource = await discoverResource(apiUrl);

    callback = await startCallbackServer();
    const clientId = await registerClient(apiUrl, callback.redirectUri);

    const pkce = createPkce();
    const state = randomBytes(16).toString("base64url");
    const authorizeUrl = buildAuthorizeUrl(apiUrl, {
      clientId,
      redirectUri: callback.redirectUri,
      pkce,
      state,
      scopes,
      resource,
    });

    context = await browser.newContext();
    await context.addCookies([{ name: "access_token", value: accessToken, url: apiUrl }]);
    const page = await context.newPage();

    await page.goto(authorizeUrl);
    await page.getByRole("heading", { name: "AI 서비스 연결 승인" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "승인" }).click();

    const { code } = await callback.waitForCallback;
    const agentToken = await exchangeCode(apiUrl, {
      clientId,
      code,
      redirectUri: callback.redirectUri,
      verifier: pkce.verifier,
    });

    const grant = await findConsentGrant(apiUrl, accessToken, userUid, clientId);
    if (grant === null) throw new Error("consent grant not found");

    return { accessToken: agentToken, clientId, grantUid: grant.uid, close };
  } catch (error) {
    await close();
    throw error;
  }
};
