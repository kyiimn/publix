import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { agentAuthMiddleware } from "./agent-auth.middleware";

const mocks = vi.hoisted(() => ({
  verifyAgentCredentials: vi.fn(),
}));

vi.mock("./agent-token.service", () => ({
  verifyAgentCredentials: mocks.verifyAgentCredentials,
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

const makeReq = (headers: Record<string, string> = {}): Request =>
  ({ headers }) as unknown as Request;

const verifiedAgent = () => ({
  agentUid: "cred-1",
  keyId: "ag_1",
  userUid: "user-1",
  userName: "홍길동",
  companyUid: "company-1",
  scopes: ["layout:read", "layout:write"],
});

const expectedAgentContext = () => ({
  agentId: "cred-1",
  keyId: "ag_1",
  userUid: "user-1",
  userName: "홍길동",
  companyUid: "company-1",
  scopes: ["layout:read", "layout:write"],
});

describe("agentAuthMiddleware", () => {
  beforeEach(() => {
    mocks.verifyAgentCredentials.mockReset();
  });

  it("returns 401 UNAUTHORIZED when no credentials are present", async () => {
    const { res, next, jsonCalls } = createHarness();

    await agentAuthMiddleware(makeReq(), res, next as NextFunction);

    expect(next).not.toHaveBeenCalled();
    expect(jsonCalls).toHaveLength(1);
    expect(jsonCalls[0]?.status).toBe(401);
    expect(jsonCalls[0]?.body).toMatchObject({ code: ErrorCode.UNAUTHORIZED });
  });

  it("populates req.agent from a direct X-Agent-Key-Id/X-Agent-Secret credential", async () => {
    const { res, next } = createHarness();
    mocks.verifyAgentCredentials.mockResolvedValue(verifiedAgent());

    const req = makeReq({ "x-agent-key-id": "ag_1", "x-agent-secret": "secret-123" });
    await agentAuthMiddleware(req, res, next as NextFunction);

    expect(mocks.verifyAgentCredentials).toHaveBeenCalledWith("ag_1", "secret-123");
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.agent).toEqual(expectedAgentContext());
  });

  it("populates req.agent from HTTP Basic auth", async () => {
    const { res, next } = createHarness();
    mocks.verifyAgentCredentials.mockResolvedValue(verifiedAgent());

    const basic = `Basic ${Buffer.from("ag_1:secret-123").toString("base64")}`;
    const req = makeReq({ authorization: basic });
    await agentAuthMiddleware(req, res, next as NextFunction);

    expect(mocks.verifyAgentCredentials).toHaveBeenCalledWith("ag_1", "secret-123");
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.agent).toEqual(expectedAgentContext());
  });

  it("ignores a malformed Basic header and returns 401", async () => {
    const { res, next, jsonCalls } = createHarness();

    await agentAuthMiddleware(
      makeReq({ authorization: "Basic not-a-valid-pair" }),
      res,
      next as NextFunction,
    );

    expect(mocks.verifyAgentCredentials).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(jsonCalls[0]?.status).toBe(401);
  });

  it("forwards an INVALID_TOKEN error when a credential is rejected", async () => {
    const { res, next, jsonCalls } = createHarness();
    mocks.verifyAgentCredentials.mockRejectedValue(
      new HttpError(401, "Invalid agent secret", ErrorCode.INVALID_TOKEN),
    );

    await agentAuthMiddleware(
      makeReq({ "x-agent-key-id": "ag_1", "x-agent-secret": "wrong" }),
      res,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(0);
    const error = next.mock.calls[0]?.[0] as HttpError;
    expect(error.code).toBe(ErrorCode.INVALID_TOKEN);
  });
});
