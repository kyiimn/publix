import { randomUUID } from "node:crypto";

/**
 * HTTP helpers for the real credential-issuance chain, used by the E2E spec.
 *
 * Authentication is cookie-based (`access_token`), so these helpers extract the
 * cookie from the login response and re-send it on authenticated requests —
 * there is no bearer header on the admin surface (see `auth.middleware.ts`).
 */

/** Parsed `data` shape of `POST /admin/oauth/clients` (machine-client issuance). */
export type IssuedMachineClient = {
  uid: string;
  clientId: string;
  clientSecret: string;
  grantUid: string;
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
 * Issues a machine client (client_credentials) that delegates to the test
 * account, using the administrator endpoint.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value of an admin session.
 * @returns The client metadata including the one-time `clientSecret`.
 * @throws {Error} When the current user cannot be resolved or issuance fails.
 *
 * @example
 * ```typescript
 * const client = await issueMachineClient(apiUrl, accessToken);
 * ```
 */
export const issueMachineClient = async (
  apiUrl: string,
  accessToken: string,
): Promise<IssuedMachineClient> => {
  const cookie = `access_token=${accessToken}`;
  const me = await readData(await fetch(`${apiUrl}/auth/me`, { headers: { cookie } }), "auth/me");
  const userUid = typeof me.uid === "string" ? me.uid : "";
  if (userUid === "") throw new Error("auth/me returned no uid");

  const res = await fetch(`${apiUrl}/admin/oauth/clients`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      userUid,
      name: `e2e-${randomUUID().slice(0, 8)}`,
      scopes: ["layout:read", "layout:write"],
    }),
  });
  const data = await readData(res, "admin/oauth/clients");
  if (typeof data.clientId !== "string" || typeof data.clientSecret !== "string") {
    throw new Error("machine client response missing clientId/clientSecret");
  }
  return {
    uid: String(data.uid ?? ""),
    clientId: data.clientId,
    clientSecret: data.clientSecret,
    grantUid: String(data.grantUid ?? ""),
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
 * Revokes an ephemeral machine client created during test setup.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value of an admin session.
 * @param clientUid - Client uid returned by `issueMachineClient`.
 * @returns Nothing.
 * @throws {Error} When revocation fails.
 *
 * @example
 * ```typescript
 * await revokeMachineClient(apiUrl, accessToken, client.uid);
 * ```
 */
export const revokeMachineClient = async (
  apiUrl: string,
  accessToken: string,
  clientUid: string,
): Promise<void> => {
  const res = await fetch(`${apiUrl}/admin/oauth/clients/${clientUid}`, {
    method: "DELETE",
    headers: { cookie: `access_token=${accessToken}` },
  });
  if (!res.ok) throw new Error(`revokeMachineClient failed (${String(res.status)})`);
};

/**
 * Sends an authenticated (cookie-based) JSON request to the API and returns the
 * parsed `data` payload. Used by the article/image seed helpers below.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @param path - Request path relative to the API origin (leading `/`).
 * @param init - Optional `fetch` init (method, body).
 * @returns The parsed `data` payload.
 * @throws {Error} When the request fails, returns `ok !== true`, or has no `data`.
 *
 * @example
 * ```typescript
 * const dept = await authedData(apiUrl, token, "/code/dept");
 * ```
 */
const authedData = async (
  apiUrl: string,
  accessToken: string,
  path: string,
  init?: RequestInit,
): Promise<Record<string, unknown>> => {
  const res = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
      cookie: `access_token=${accessToken}`,
      ...init?.headers,
    },
  });
  return readData(res, path);
};

/** A department uid, resolved from the authenticated company's code list. */
export type DeptRef = { uid: string };

/** Fields required to create an article via `POST /desk/article`. */
export type ArticleSeed = {
  mediaUid: string;
  deptUid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid?: string;
  page: number;
  title: string;
  content: string;
  byline?: string;
  isFixed?: boolean;
};

/** Fields required to create an image via `POST /desk/image` (file optional). */
export type ImageSeed = {
  mediaUid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid?: string;
  page: number;
  baseCode: number;
  imageType: "CUT" | "IMAGE" | "GRAPHIC";
  title: string;
  description?: string;
  width?: number;
  height?: number;
  resolution?: number;
  isFixed?: boolean;
};

/** A freshly created article/image record (uid is the placement handle). */
export type SeededContent = { uid: string };

/**
 * Resolves one department uid from the authenticated company's `GET /code/dept`.
 *
 * Article creation requires a `deptUid` that passes `assertDeptOwnership`, so the
 * test reads an existing department instead of hard-coding one.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @returns The first department uid.
 * @throws {Error} When the code list is empty or returns no uid.
 *
 * @example
 * ```typescript
 * const deptUid = await getDeptUid(apiUrl, accessToken);
 * ```
 */
export const getDeptUid = async (apiUrl: string, accessToken: string): Promise<string> => {
  const data = await authedData(apiUrl, accessToken, "/code/dept");
  const items = data.items as DeptRef[] | undefined;
  const uid = items?.[0]?.uid;
  if (typeof uid !== "string" || uid === "") {
    throw new Error("code/dept returned no usable dept uid");
  }
  return uid;
};

/**
 * Creates an article via `POST /desk/article` and returns its uid.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @param input - Article fields (mediaUid/deptUid/.../title/content).
 * @returns The created article uid.
 * @throws {Error} When creation fails or the response has no uid.
 *
 * @example
 * ```typescript
 * const { uid } = await createArticle(apiUrl, token, {
 *   mediaUid, deptUid, pubDate, editionUid, sectionUid,
 *   page: 1, title: "제목", content: "본문",
 * });
 * ```
 */
export const createArticle = async (
  apiUrl: string,
  accessToken: string,
  input: ArticleSeed,
): Promise<SeededContent> => {
  const data = await authedData(apiUrl, accessToken, "/desk/article", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (typeof data.uid !== "string" || data.uid === "") {
    throw new Error("article create returned no uid");
  }
  return { uid: data.uid };
};

/**
 * Creates an image via `POST /desk/image` (no binary file) and returns its uid.
 *
 * The image endpoint accepts a JSON body (multer passes through non-multipart
 * requests), so no file upload is needed — width/height/resolution are taken
 * from the DTO instead of extracted from a bitmap.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @param input - Image fields (mediaUid/pubDate/.../baseCode/imageType/title).
 * @returns The created image uid.
 * @throws {Error} When creation fails or the response has no uid.
 *
 * @example
 * ```typescript
 * const { uid } = await createImage(apiUrl, token, {
 *   mediaUid, pubDate, editionUid, sectionUid, page: 1,
 *   baseCode: 1000, imageType: "IMAGE", title: "사진",
 * });
 * ```
 */
export const createImage = async (
  apiUrl: string,
  accessToken: string,
  input: ImageSeed,
): Promise<SeededContent> => {
  const data = await authedData(apiUrl, accessToken, "/desk/image", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (typeof data.uid !== "string" || data.uid === "") {
    throw new Error("image create returned no uid");
  }
  return { uid: data.uid };
};

/**
 * Deletes a seeded article via `DELETE /desk/article/:uid`.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @param uid - Article uid to delete.
 * @returns Nothing.
 * @throws {Error} When deletion fails.
 *
 * @example
 * ```typescript
 * await deleteArticle(apiUrl, accessToken, uid);
 * ```
 */
export const deleteArticle = async (
  apiUrl: string,
  accessToken: string,
  uid: string,
): Promise<void> => {
  const res = await fetch(`${apiUrl}/desk/article/${uid}`, {
    method: "DELETE",
    headers: { cookie: `access_token=${accessToken}` },
  });
  if (!res.ok) throw new Error(`deleteArticle failed (${String(res.status)})`);
};

/**
 * Deletes a seeded image via `DELETE /desk/image/:uid`.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - `access_token` cookie value.
 * @param uid - Image uid to delete.
 * @returns Nothing.
 * @throws {Error} When deletion fails.
 *
 * @example
 * ```typescript
 * await deleteImage(apiUrl, accessToken, uid);
 * ```
 */
export const deleteImage = async (
  apiUrl: string,
  accessToken: string,
  uid: string,
): Promise<void> => {
  const res = await fetch(`${apiUrl}/desk/image/${uid}`, {
    method: "DELETE",
    headers: { cookie: `access_token=${accessToken}` },
  });
  if (!res.ok) throw new Error(`deleteImage failed (${String(res.status)})`);
};
