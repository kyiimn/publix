import type { RequestHandler, Response } from "express";
import {
  createPreAuthRateLimit,
  PREAUTH_RATE_LIMIT_BURST,
  PREAUTH_RATE_LIMIT_PER_MIN,
} from "../http/pre-auth-rate-limit.middleware.js";
import { OAUTH_DCR_IP_PER_HOUR } from "./config";

/**
 * Rejection responder for OAuth protocol surfaces.
 *
 * AS endpoints must answer in the RFC 6749 shape; the application envelope
 * (`{ ok: false, code }`) would not be parseable by OAuth clients.
 *
 * @param res - Express response.
 * @param description - Human-readable detail.
 * @returns Nothing; the 429 response is sent.
 */
const rejectWithOAuthError = (res: Response, description: string): void => {
  res.set("Retry-After", "60");
  res.status(429).json({
    error: "temporarily_unavailable",
    error_description: description,
  });
};

/**
 * Builds an AS pre-auth limiter that answers in the RFC 6749 error shape.
 *
 * @param options - Bucket capacity and refill rate.
 * @returns Express middleware.
 * @throws 없음
 *
 * @example
 * ```typescript
 * const limiter = createOAuthPreAuthLimit({ capacity: 5, refillPerMinute: 5 });
 * ```
 */
export const createOAuthPreAuthLimit = (options: {
  capacity: number;
  refillPerMinute: number;
}): RequestHandler =>
  createPreAuthRateLimit({
    capacity: options.capacity,
    refillPerMinute: options.refillPerMinute,
    onRejected: (_req, res): void => {
      rejectWithOAuthError(res, "Too many requests");
    },
  });

/** Process-wide AS limiter bound to the deployment configuration. */
export const oauthPreAuthRateLimit: RequestHandler = createOAuthPreAuthLimit({
  capacity: PREAUTH_RATE_LIMIT_BURST,
  refillPerMinute: PREAUTH_RATE_LIMIT_PER_MIN,
});

/**
 * Rate limit for dynamic client registration.
 *
 * `OAUTH_DCR_IP_PER_HOUR` is both the burst and the hourly budget; the token
 * bucket refills fractionally, so the per-minute rate is the hourly value
 * divided by 60 (ten per hour is one token every six minutes, not one per
 * minute).
 *
 * @example
 * ```typescript
 * app.use("/register", dcrRateLimit);
 * ```
 */
export const dcrRateLimit: RequestHandler = createPreAuthRateLimit({
  capacity: OAUTH_DCR_IP_PER_HOUR,
  refillPerMinute: OAUTH_DCR_IP_PER_HOUR / 60,
  onRejected: (_req, res): void => {
    rejectWithOAuthError(res, "Too many client registrations");
  },
});
