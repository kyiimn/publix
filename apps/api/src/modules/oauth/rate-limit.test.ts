import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { createOAuthPreAuthLimit, dcrRateLimit } from "./rate-limit";

type Captured = { status: number; body: unknown; headers: Record<string, string> };

const createRes = () => {
  const captured: Captured[] = [];
  const headers: Record<string, string> = {};
  const res = {
    set(name: string, value: string): void {
      headers[name] = value;
    },
    status(code: number): Response {
      return {
        json(body: unknown): Response {
          captured.push({ status: code, body, headers });
          return res as unknown as Response;
        },
      } as unknown as Response;
    },
  } as unknown as Response;
  return { res, captured, headers };
};

const makeReq = (ip: string): Request => ({ ip, socket: {} }) as unknown as Request;

describe("OAuth rate limiters", () => {
  it("answers AS rate limits in the RFC 6749 shape with Retry-After", () => {
    const limiter = createOAuthPreAuthLimit({ capacity: 1, refillPerMinute: 60 });
    const { res, captured, headers } = createRes();
    const next = vi.fn();

    limiter(makeReq("10.1.0.1"), res, next as NextFunction);
    limiter(makeReq("10.1.0.1"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(captured[0]?.status).toBe(429);
    expect(captured[0]?.body).toMatchObject({ error: "temporarily_unavailable" });
    expect(headers["Retry-After"]).toBe("60");
  });

  it("enforces the DCR hourly budget as a burst of the configured capacity", () => {
    const { res, captured } = createRes();
    const next = vi.fn();

    for (let attempt = 0; attempt < 11; attempt += 1) {
      dcrRateLimit(makeReq("10.2.0.1"), res, next as NextFunction);
    }

    expect(next).toHaveBeenCalledTimes(10);
    expect(captured[0]?.status).toBe(429);
    expect(captured[0]?.body).toMatchObject({
      error: "temporarily_unavailable",
      error_description: "Too many client registrations",
    });
  });
});
