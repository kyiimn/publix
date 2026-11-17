import { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { readIntEnv } from "@/lib/env";
import { createTokenBucket } from "@/lib/token-bucket";

const CAPACITY = readIntEnv("AGENT_RATE_LIMIT_BURST", 60);
const PER_MINUTE = readIntEnv("AGENT_RATE_LIMIT_PER_MIN", 60);

const agentBuckets = createTokenBucket({
  capacity: CAPACITY,
  refillPerMinute: PER_MINUTE,
});

/**
 * Per-agent token-bucket rate limiter for `/mcp/page-layout` (D-8).
 *
 * Burst and refill are configurable via `AGENT_RATE_LIMIT_BURST` and
 * `AGENT_RATE_LIMIT_PER_MIN`. The key is the authenticated agent identity, so
 * the limiter must be mounted **after** authentication; unauthenticated traffic
 * is covered by `preAuthRateLimit` instead.
 *
 * @param req - Request after authentication; the bucket key is `req.agent.agentKey`.
 * @param res - Express response for the 429 envelope.
 * @param next - Express continuation.
 * @returns Nothing; either calls `next()` or sends 429.
 *
 * @example
 * ```typescript
 * router.post("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, handleMcpRequest);
 * ```
 */
export const agentRateLimit = (req: Request, res: Response, next: NextFunction): void => {
  const key = req.agent?.agentKey ?? req.ip ?? "anonymous";
  if (agentBuckets.take(key)) {
    next();
    return;
  }
  res.status(429).json({
    ok: false,
    message: "Agent rate limit exceeded",
    code: ErrorCode.RATE_LIMITED,
  });
};
