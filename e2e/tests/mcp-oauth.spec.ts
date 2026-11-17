import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { getE2eConfig, type E2eConfig } from "../lib/env";
import { login, revokeGrant } from "../lib/api";
import {
  startCallbackServer,
  createPkce,
  registerClient,
  discoverResource,
  buildAuthorizeUrl,
  exchangeCode,
  fetchUserId,
  findConsentGrant,
  type CallbackServer,
} from "../lib/oauth";

/**
 * OAuth 2.1 end-to-end: the interactive consent flow against the real API and
 * browser, plus the invariants that unit tests cannot observe — the human
 * session must not be mutated, revocation takes effect on the next request, and
 * an agent token must not work on user endpoints.
 */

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
      // The grant is keyed on the consent row, not the public client id; without
      // a completed consent there is no grant, so cleanup is best-effort by design.
      const grant = await findConsentGrant(cfg.apiUrl, accessToken, userId, clientId).catch(
        () => null,
      );
      if (grant !== null) {
        await revokeGrant(cfg.apiUrl, accessToken, grant.uid).catch(() => undefined);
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
