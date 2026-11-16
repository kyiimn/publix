import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { agentAuthMiddleware } from "./agent-auth.middleware";

const mocks = vi.hoisted(() => ({
  verifyAgentToken: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock("./agent-token.service", () => ({
  verifyAgentToken: mocks.verifyAgentToken,
}));

vi.mock("@publix/db", () => ({
  prisma: { userInfo: { findUnique: mocks.findUnique } },
}));

type JsonCall = { status: number; body: unknown };

const createHarness = () => {
  const jsonCalls: JsonCall[] = [];
  const next = vi.fn();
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
  return { res, next, jsonCalls };
};

const makeReq = (authorization?: string): Request =>
  ({ headers: { ...(authorization !== undefined && { authorization }) } }) as unknown as Request;

describe("agentAuthMiddleware", () => {
  beforeEach(() => {
    mocks.verifyAgentToken.mockReset();
    mocks.findUnique.mockReset();
    delete process.env.AGENT_DEV_TOKEN;
    delete process.env.AGENT_DEV_USER_UID;
  });

  it("returns 401 UNAUTHORIZED when the Authorization header is missing", async () => {
    const { res, next, jsonCalls } = createHarness();

    await agentAuthMiddleware(makeReq(), res, next as NextFunction);

    expect(next).not.toHaveBeenCalled();
    expect(jsonCalls).toHaveLength(1);
    expect(jsonCalls[0]?.status).toBe(401);
    expect(jsonCalls[0]?.body).toMatchObject({ code: ErrorCode.UNAUTHORIZED });
  });

  it("forwards an INVALID_TOKEN error when the bearer token is rejected", async () => {
    const { res, next, jsonCalls } = createHarness();
    mocks.verifyAgentToken.mockRejectedValue(
      new HttpError(401, "Invalid agent token", ErrorCode.INVALID_TOKEN),
    );

    await agentAuthMiddleware(makeReq("Bearer bad-token"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(0);
    const error = next.mock.calls[0]?.[0] as HttpError;
    expect(error.code).toBe(ErrorCode.INVALID_TOKEN);
  });

  it("populates req.agent and continues for a valid bearer token", async () => {
    const { res, next } = createHarness();
    mocks.verifyAgentToken.mockResolvedValue({
      agentUid: "cred-1",
      keyId: "ag_1",
      userUid: "user-1",
      userName: "홍길동",
      companyUid: "company-1",
      scopes: ["layout:read", "layout:write"],
    });

    const req = makeReq("Bearer good-token");
    await agentAuthMiddleware(req, res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.agent).toEqual({
      agentId: "cred-1",
      keyId: "ag_1",
      userUid: "user-1",
      userName: "홍길동",
      companyUid: "company-1",
      scopes: ["layout:read", "layout:write"],
    });
  });
});
