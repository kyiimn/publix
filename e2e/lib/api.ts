import { randomUUID } from "node:crypto";

/**
 * HTTP helpers for the real credential-issuance chain, used by the E2E spec.
 *
 * Authentication is cookie-based (`access_token`), so these helpers extract the
 * cookie from the login response and re-send it on authenticated requests —
 * there is no bearer header on the admin surface (see `auth.middleware.ts`).
 */

/** Parsed `data` shape of `POST /agent/credential` (self-service issuance). */
export type IssuedCredential = {
  uid: string;
  keyId: string;
  secret: string;
  userUid: string;
  scopes: string[];
};

/**
 * Extracts a single cookie value from a `Set-Cookie` header array.
 *
 * @param setCookies - `Set-Cookie` header values (from `headers.getSetCookie()`).
 * @param name - Cookie name to look up.
 * @returns The decoded cookie value.
 * @throws {Error} When the cookie is absent from every header.
 *
 * @example
 * ```typescript
 * const token = extractCookie(res.headers.getSetCookie(), "access_token");
 * ```
 */
const extractCookie = (setCookies: string[], name: string): string => {
  for (const raw of setCookies) {
    const [pair] = raw.split(";");
    const [key, ...rest] = pair?.trim().split("=") ?? [];
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  throw new Error(`Cookie "${name}" not found in Set-Cookie headers`);
};

/**
 * Asserts a fetch response succeeded and returns its `data` field.
 *
 * @param res - Fetch response.
 * @param context - Label for error messages (endpoint name).
 * @returns The parsed `data` payload.
 * @throws {Error} When the HTTP status is not ok or the body is malformed.
 *
 * @example
 * ```typescript
 * const data = await readData(await fetch(url), "login");
 * ```
 */
const readData = async (res: Response, context: string): Promise<Record<string, unknown>> => {
  const body = (await res.json()) as { ok?: boolean; data?: Record<string, unknown> };
  if (!res.ok || body.ok !== true) {
    throw new Error(`${context} failed (${String(res.status)}): ${JSON.stringify(body)}`);
  }
  if (body.data === undefined) throw new Error(`${context} returned no data`);
  return body.data;
};

/**
 * Logs in the test account and returns its `access_token` cookie value.
 *
 * @param apiUrl - API server origin.
 * @param loginId - Test account login id.
 * @param password - Test account password.
 * @returns The `access_token` value issued to the session.
 * @throws {Error} When login fails or the cookie is absent.
 *
 * @example
 * ```typescript
 * const accessToken = await login(apiUrl, "admin", "pw");
 * ```
 */
export const login = async (apiUrl: string, loginId: string, password: string): Promise<string> => {
  const res = await fetch(`${apiUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ loginId, password }),
  });
  const body = (await res.json()) as { ok?: boolean };
  if (!res.ok || body.ok !== true) {
    throw new Error(`login failed (${String(res.status)}): ${JSON.stringify(body)}`);
  }
  return extractCookie(res.headers.getSetCookie(), "access_token");
};

/**
 * Issues the caller's own agent credential (one-time plaintext secret) via the
 * self-service endpoint, mirroring the end-user "MCP 관리" flow.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @returns The credential metadata including the one-time `keyId` + `secret`.
 * @throws {Error} When issuance fails.
 *
 * @example
 * ```typescript
 * const cred = await issueCredential(apiUrl, accessToken);
 * ```
 */
export const issueCredential = async (
  apiUrl: string,
  accessToken: string,
): Promise<IssuedCredential> => {
  const res = await fetch(`${apiUrl}/agent/credential`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `access_token=${accessToken}`,
    },
    body: JSON.stringify({
      name: `e2e-${randomUUID().slice(0, 8)}`,
      scopes: ["layout:read", "layout:write"],
    }),
  });
  const data = await readData(res, "agent-credential");
  if (typeof data.keyId !== "string" || typeof data.secret !== "string") {
    throw new Error("agent-credential response missing keyId/secret");
  }
  return {
    uid: String(data.uid ?? ""),
    keyId: data.keyId,
    secret: data.secret,
    userUid: String(data.userUid ?? ""),
    scopes: Array.isArray(data.scopes) ? (data.scopes as string[]) : [],
  };
};

/**
 * Force-releases a page-layout lock via the admin `unlock` endpoint.
 *
 * The editor acquires a `PageLayout.isLock` when it opens a layout; a plain
 * browser-context close does not release it, so a prior (possibly crashed) run
 * would otherwise block the next one. The test account is an admin, so `unlock`
 * clears any lock (including its own) and is a no-op when the layout is free.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value of the admin account.
 * @param layoutUid - Page-layout to unlock.
 * @returns Nothing.
 * @throws {Error} When the unlock request fails.
 *
 * @example
 * ```typescript
 * await releaseLayoutLock(apiUrl, accessToken, layoutUid);
 * ```
 */
export const releaseLayoutLock = async (
  apiUrl: string,
  accessToken: string,
  layoutUid: string,
): Promise<void> => {
  const res = await fetch(`${apiUrl}/editor/page-layout/${layoutUid}/unlock`, {
    method: "POST",
    headers: { cookie: `access_token=${accessToken}` },
  });
  if (!res.ok) throw new Error(`unlock failed (${String(res.status)})`);
};

/**
 * Deletes an ephemeral agent credential issued during test setup.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value of the caller.
 * @param credentialUid - Credential uid returned by `issueCredential`.
 * @returns Nothing.
 * @throws {Error} When deletion fails.
 *
 * @example
 * ```typescript
 * await revokeCredential(apiUrl, accessToken, credential.uid);
 * ```
 */
export const revokeCredential = async (
  apiUrl: string,
  accessToken: string,
  credentialUid: string,
): Promise<void> => {
  const res = await fetch(`${apiUrl}/agent/credential/${credentialUid}`, {
    method: "DELETE",
    headers: { cookie: `access_token=${accessToken}` },
  });
  if (!res.ok) throw new Error(`revokeCredential failed (${String(res.status)})`);
};
