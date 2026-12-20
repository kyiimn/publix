import { randomBytes } from 'node:crypto';
import type { Browser, BrowserContext } from '@playwright/test';
import { login } from '../../lib/api';
import {
  buildAuthorizeUrl,
  createPkce,
  discoverResource,
  exchangeCode,
  registerClient,
  startCallbackServer,
  type CallbackServer,
} from '../../lib/oauth';
import { request } from './api';

const CONSENT_HEADING = 'AI 서비스 연결 승인';

export type DtpAgentToken = {
  accessToken: string;
  clientId: string;
  close: () => Promise<void>;
};

/**
 * Runs the DTP OAuth 2.1 browser consent chain (register → authorize → consent
 * → token) without querying the CTS-only `/admin/oauth/grants` endpoint.
 *
 * @param browser - Playwright browser for the consent context.
 * @param apiUrl - DTP API origin.
 * @param credentials - Human account that approves the grant.
 * @param options - Optional pre-acquired human token and scope override.
 * @returns Agent access token, public client id, and an idempotent close handle.
 * @throws {Error} When consent does not complete or token exchange fails.
 *
 * @example
 * ```ts
 * const agent = await obtainDtpAgentToken(browser, apiUrl, owner, { accessToken });
 * ```
 */
export const obtainDtpAgentToken = async (
  browser: Browser,
  apiUrl: string,
  credentials: { loginId: string; password: string },
  options?: { accessToken?: string; scopes?: string },
): Promise<DtpAgentToken> => {
  const scopes = options?.scopes ?? 'layout:read layout:write';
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
    const resource = await discoverResource(apiUrl);
    callback = await startCallbackServer();
    const clientId = await registerClient(apiUrl, callback.redirectUri);
    const pkce = createPkce();
    const state = randomBytes(16).toString('base64url');
    const authorizeUrl = buildAuthorizeUrl(apiUrl, {
      clientId,
      redirectUri: callback.redirectUri,
      pkce,
      state,
      scopes,
      resource,
    });

    context = await browser.newContext();
    await context.addCookies([{ name: 'access_token', value: accessToken, url: apiUrl }]);
    const page = await context.newPage();
    await page.goto(authorizeUrl);
    await page.getByRole('heading', { name: CONSENT_HEADING }).waitFor({ timeout: 15_000 });
    await page.getByRole('button', { name: '승인' }).click();

    const { code } = await callback.waitForCallback;
    const agentToken = await exchangeCode(apiUrl, {
      clientId,
      code,
      redirectUri: callback.redirectUri,
      verifier: pkce.verifier,
    });
    await close();
    return { accessToken: agentToken, clientId, close };
  } catch (error) {
    await close();
    throw error;
  }
};

/**
 * Best-effort OAuth token revocation for an issued agent token.
 *
 * @param apiUrl - DTP API origin.
 * @param clientId - Public client id that owns the token.
 * @param accessToken - Agent access token to revoke.
 * @returns Nothing; revoke failures are ignored.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * await revokeDtpAgentToken(apiUrl, clientId, accessToken);
 * ```
 */
export const revokeDtpAgentToken = async (
  apiUrl: string,
  clientId: string,
  accessToken: string,
): Promise<void> => {
  const form = new FormData();
  form.append('token', accessToken);
  form.append('token_type_hint', 'access_token');
  form.append('client_id', clientId);
  await request(apiUrl, '/revoke', { method: 'POST', form }).catch(() => undefined);
};
