import { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { readIntEnv } from "@/lib/env";
import { createTokenBucket } from "@/lib/token-bucket";

/** Construction options for {@link createPreAuthRateLimit}. */
export type PreAuthRateLimitOptions = {
  /** Burst capacity per client IP. */
  capacity: number;
  /** Sustained refill rate per client IP. */
  refillPerMinute: number;
  /**
   * Rejection responder. Defaults to the application error envelope; OAuth
   * surfaces pass a responder that emits the RFC 6749 shape instead.
   */
  onRejected?: (req: Request, res: Response) => void;
};

/**
 * Default 429 responder using the application error envelope.
 *
 * @param _req - Express request (unused).
 * @param res - Express response.
 * @returns Nothing; the response is sent.
 */
const defaultRejected = (_req: Request, res: Response): void => {
  res.status(429).json({
    ok: false,
    message: "Too many requests",
    code: ErrorCode.RATE_LIMITED,
  });
};

/**
 * Builds a per-IP token bucket that runs **before** authentication.
 *
 * Authenticated limiters key on the caller's identity, so unauthenticated
 * requests would otherwise never consume budget — leaving credential guessing
 * and bcrypt-based CPU exhaustion unthrottled. This limiter keys on `req.ip`,
 * which Express resolves through the configured `trust proxy` chain, and counts
 * every request including the ones that end in 401.
 *
 * @param options - Bucket capacity and refill rate.
 * @returns Express middleware that answers 429 when the IP bucket is empty.
 *
 * @example
 * ```typescript
 * router.post("/", preAuthRateLimit, oauthBearerAuth, handleMcpRequest);
 * ```
 */
export const createPreAuthRateLimit = (options: PreAuthRateLimitOptions) => {
  const bucket = createTokenBucket(options);
  const onRejected = options.onRejected ?? defaultRejected;

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    if (bucket.take(key)) {
      next();
      return;
    }
    onRejected(req, res);
  };
};

/** Burst capacity used by the process-wide pre-auth limiter. */
export const PREAUTH_RATE_LIMIT_BURST = readIntEnv("PREAUTH_RATE_LIMIT_BURST", 300);

/** Refill rate used by the process-wide pre-auth limiter. */
export const PREAUTH_RATE_LIMIT_PER_MIN = readIntEnv("PREAUTH_RATE_LIMIT_PER_MIN", 300);

/** Process-wide pre-auth limiter bound to the deployment configuration. */
export const preAuthRateLimit = createPreAuthRateLimit({
  capacity: PREAUTH_RATE_LIMIT_BURST,
  refillPerMinute: PREAUTH_RATE_LIMIT_PER_MIN,
});
