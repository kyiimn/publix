import { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";

const CAPACITY = Number(process.env.AGENT_RATE_LIMIT_BURST ?? 60);
const PER_MINUTE = Number(process.env.AGENT_RATE_LIMIT_PER_MIN ?? 60);
const REFILL_INTERVAL_MS = 60_000 / Math.max(PER_MINUTE, 1);

type Bucket = { tokens: number; updatedAt: number };

const buckets = new Map<string, Bucket>();

/**
 * Per-agent token-bucket rate limiter for `/mcp/page-layout` (D-8 rate limiting).
 *
 * Burst capacity and refill rate are configurable via `AGENT_RATE_LIMIT_BURST`
 * and `AGENT_RATE_LIMIT_PER_MIN`. Exceeding the bucket returns 429 with
 * `RATE_LIMITED` so agents can back off deterministically.
 *
 * @param req - Request after {@link agentAuthMiddleware}; the key is `keyId`.
 * @param res - Express response for the 429 envelope.
 * @param next - Express continuation.
 * @returns Nothing; either calls `next()` or sends 429.
 *
 * @example
 * ```typescript
 * router.post("/", agentAuthMiddleware, agentRateLimit, handleMcpRequest);
 * ```
 */
export const agentRateLimit = (req: Request, res: Response, next: NextFunction): void => {
  const key = req.agent?.keyId ?? req.ip ?? "anonymous";
  const now = Date.now();
  const bucket = buckets.get(key) ?? { tokens: CAPACITY, updatedAt: now };
  const refilled = Math.min(
    CAPACITY,
    bucket.tokens + (now - bucket.updatedAt) / REFILL_INTERVAL_MS,
  );

  if (refilled < 1) {
    buckets.set(key, { tokens: refilled, updatedAt: now });
    res.status(429).json({
      ok: false,
      message: "Agent rate limit exceeded",
      code: ErrorCode.RATE_LIMITED,
    });
    return;
  }

  buckets.set(key, { tokens: refilled - 1, updatedAt: now });
  next();
};
