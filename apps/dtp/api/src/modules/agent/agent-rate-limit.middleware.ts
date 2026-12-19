import { NextFunction, Request, Response } from "express";
import { ErrorCode, createTokenBucket, readIntEnv } from "@publix/core";

const CAPACITY = readIntEnv("AGENT_RATE_LIMIT_BURST", 60);
const PER_MINUTE = readIntEnv("AGENT_RATE_LIMIT_PER_MIN", 60);

const agentBuckets = createTokenBucket({
  capacity: CAPACITY,
  refillPerMinute: PER_MINUTE,
});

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
