import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { readIntEnv } from "@/lib/env";
import { agentRateLimit } from "./agent-rate-limit.middleware";

type JsonCall = { status: number; body: unknown };

const createRes = () => {
  const jsonCalls: JsonCall[] = [];
  const res = {
    status(code: number): Response {
      return {
        ...res,
        json(body: unknown): Response {
          jsonCalls.push({ status: code, body });
          return res as unknown as Response;
        },
      } as unknown as Response;
    },
  } as unknown as Response;
  return { res, jsonCalls };
};

const makeReq = (keyId: string): Request =>
  ({ agent: { agentKey: keyId } }) as unknown as Request;

describe("agentRateLimit", () => {
  it("allows requests under the burst capacity", () => {
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    agentRateLimit(makeReq("ag-under-limit"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(0);
  });

  it("returns 429 RATE_LIMITED once the bucket is exhausted", () => {
    const { res, jsonCalls } = createRes();
    const next = vi.fn();
    const keyId = `ag-over-limit-${Date.now()}`;
    const burst = readIntEnv("AGENT_RATE_LIMIT_BURST", 60);

    for (let i = 0; i < burst; i += 1) {
      agentRateLimit(makeReq(keyId), res, next as NextFunction);
    }
    agentRateLimit(makeReq(keyId), res, next as NextFunction);

    expect(jsonCalls).toHaveLength(1);
    expect(jsonCalls[0]?.status).toBe(429);
    expect(jsonCalls[0]?.body).toMatchObject({ code: ErrorCode.RATE_LIMITED });
  });
});
