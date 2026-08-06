import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { AUTH_CODES } from "./auth-codes";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";
import type { TokenPair } from "./auth.types";

/**
 * Grace window during which a consumed refresh token still maps to the new
 * token pair it produced. The old token is already deleted from the DB — a
 * cached hit does NOT extend its validity, it only hands the same new tokens
 * to concurrent requests still carrying the stale cookie.
 */
const GRACE_CACHE_TTL_MS = 10_000;

/**
 * Creates an Express middleware that authenticates via HttpOnly access_token
 * cookie, with automatic refresh-token rotation when the access token is
 * missing or expired.
 *
 * Race-condition handling (single + multi-instance):
 * When the access token expires, concurrent requests sharing the same
 * refresh_token cookie all try to rotate at once. The first caller's
 * `authService.refresh()` atomically consumes the token inside a Postgres
 * advisory lock; without dedup every later caller hits `TOKEN_EXPIRED` and
 * the catch block clears both cookies — logging the user out.
 *
 * Two mechanisms prevent this:
 * 1. **In-flight dedup** — `inFlightRefreshes` maps the old refresh token to
 *    the in-progress `refresh()` Promise so concurrent callers share one call.
 * 2. **Stale-cookie grace cache** — `graceCache` maps the old refresh token
 *    to the resulting token pair for `GRACE_CACHE_TTL_MS`, covering requests
 *    that arrive after the Promise resolved but before the browser applied
 *    the new Set-Cookie headers.
 *
 * Multi-instance: `authService.refresh()` uses `pg_advisory_xact_lock` to
 * serialize per-user refreshes across instances. If the token was already
 * consumed by another instance, it reissues an access token from the
 * user's current (already-rotated) refresh token.
 *
 * @param authService - The AuthService instance used to verify/issue tokens
 */
export const createAuthenticate = (authService: AuthService) => {
  const inFlightRefreshes = new Map<string, Promise<TokenPair>>();
  const graceCache = new Map<string, { tokens: TokenPair; expiresAt: number }>();

  /**
   * Deduplicated refresh with stale-cookie grace.
   *
   * @param oldToken - The refresh token cookie (possibly already consumed)
   * @returns The token pair issued by the first caller's refresh call
   * @throws HttpError 401 if the token is invalid/expired and not cached
   */
  const dedupedRefresh = async (oldToken: string): Promise<TokenPair> => {
    const cached = graceCache.get(oldToken);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.tokens;
    }

    const inFlight = inFlightRefreshes.get(oldToken);
    if (inFlight) {
      return inFlight;
    }

    const promise = authService
      .refresh(oldToken)
      .finally(() => inFlightRefreshes.delete(oldToken));

    inFlightRefreshes.set(oldToken, promise);

    const tokens = await promise;
    graceCache.set(oldToken, {
      tokens,
      expiresAt: Date.now() + GRACE_CACHE_TTL_MS,
    });
    setTimeout(() => graceCache.delete(oldToken), GRACE_CACHE_TTL_MS).unref?.();
    return tokens;
  };

  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    // 1. Try access_token cookie
    const accessToken = req.cookies?.access_token as string | undefined;
    if (accessToken) {
      try {
        req.user = await authService.verifyAccessToken(accessToken);
        next();
        return;
      } catch {
        // Access token invalid/expired — fall through to refresh-cookie rotation
      }
    }

    // 2. Try refresh-token cookie rotation (deduplicated + grace-cached)
    const refreshToken = req.cookies?.refresh_token as string | undefined;
    if (refreshToken) {
      try {
        const tokens = await dedupedRefresh(refreshToken);
        res.cookie("access_token", tokens.accessToken, ACCESS_COOKIE_OPTIONS);
        res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
        req.user = await authService.verifyAccessToken(tokens.accessToken);
        next();
        return;
      } catch {
        res.clearCookie("access_token", { path: "/" });
        res.clearCookie("refresh_token", { path: "/" });
      }
    }

    // 3. No valid credentials
    res.status(401).json({ ok: false, message: "Unauthorized", code: AUTH_CODES.UNAUTHORIZED });
  };
};