import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { createPreAuthRateLimit } from "./pre-auth-rate-limit.middleware.js";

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

const makeReq = (ip: string | undefined): Request =>
  ({ ip, socket: {} }) as unknown as Request;

describe("createPreAuthRateLimit", () => {
  it("allows requests while the IP bucket has tokens", () => {
    const middleware = createPreAuthRateLimit({ capacity: 2, refillPerMinute: 60 });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    middleware(makeReq("10.0.0.1"), res, next as NextFunction);
    middleware(makeReq("10.0.0.1"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(2);
    expect(jsonCalls).toHaveLength(0);
  });

  it("returns 429 RATE_LIMITED once the IP bucket is empty", () => {
    const middleware = createPreAuthRateLimit({ capacity: 1, refillPerMinute: 60 });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    middleware(makeReq("10.0.0.2"), res, next as NextFunction);
    middleware(makeReq("10.0.0.2"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(1);
    expect(jsonCalls[0]?.status).toBe(429);
    expect(jsonCalls[0]?.body).toMatchObject({ code: ErrorCode.RATE_LIMITED });
  });

  it("isolates buckets per client IP", () => {
    const middleware = createPreAuthRateLimit({ capacity: 1, refillPerMinute: 60 });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    middleware(makeReq("10.0.0.3"), res, next as NextFunction);
    middleware(makeReq("10.0.0.3"), res, next as NextFunction);
    middleware(makeReq("10.0.0.4"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(2);
    expect(jsonCalls).toHaveLength(1);
  });

  it("uses a custom rejection responder when provided", () => {
    const onRejected = vi.fn();
    const middleware = createPreAuthRateLimit({
      capacity: 1,
      refillPerMinute: 60,
      onRejected,
    });
    const { res } = createRes();
    const next = vi.fn();

    middleware(makeReq("10.0.0.5"), res, next as NextFunction);
    middleware(makeReq("10.0.0.5"), res, next as NextFunction);

    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it("falls back to a shared bucket when the client IP is unknown", () => {
    const middleware = createPreAuthRateLimit({ capacity: 1, refillPerMinute: 60 });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    middleware(makeReq(undefined), res, next as NextFunction);
    middleware(makeReq(undefined), res, next as NextFunction);

    expect(jsonCalls).toHaveLength(1);
  });
});
