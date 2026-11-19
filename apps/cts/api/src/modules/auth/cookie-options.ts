import type { CookieOptions } from "express";

const REFRESH_COOKIE_MAX_AGE = Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600) * 1000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

/**
 * Cookie options for the refresh token (long-lived, persistent).
 *
 * `path` is "/" so the cookie is sent on every request path, including when
 * the frontend is served behind a reverse proxy (Vite/nginx) that strips a
 * /api prefix before forwarding to the API.
 */
export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax",
  path: "/",
  maxAge: REFRESH_COOKIE_MAX_AGE,
};

/**
 * Cookie options for the access token (session-only).
 *
 * No `maxAge` — the cookie is deleted when the browser closes, making the
 * access token valid only within the current browser session.
 * The refresh token (persistent cookie) restores a new access token cookie
 * on the next session via the authenticate middleware's auto-rotation.
 */
export const ACCESS_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax",
  path: "/",
};