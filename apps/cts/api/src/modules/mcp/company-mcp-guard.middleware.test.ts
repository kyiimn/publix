import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { companyMcpGuard } from "./company-mcp-guard.middleware";

const mocks = vi.hoisted(() => ({
  getCompanyLimits: vi.fn(),
}));

vi.mock("@/lib/scope-assertions", () => ({
  getCompanyLimits: mocks.getCompanyLimits,
}));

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

const makeReq = (): Request =>
  ({ agent: { companyUid: "c-1" } }) as unknown as Request;

describe("companyMcpGuard", () => {
  beforeEach(() => {
    mocks.getCompanyLimits.mockReset();
  });

  it("blocks with 403 MCP_DISABLED when mcpLimit is -1", async () => {
    mocks.getCompanyLimits.mockResolvedValue({
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      storageLimit: 0,
      mcpLimit: -1,
    });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    await companyMcpGuard(makeReq(), res, next as NextFunction);

    expect(next).not.toHaveBeenCalled();
    expect(jsonCalls).toHaveLength(1);
    expect(jsonCalls[0]?.status).toBe(403);
    expect(jsonCalls[0]?.body).toMatchObject({
      ok: false,
      code: ErrorCode.MCP_DISABLED,
    });
  });

  it("allows when mcpLimit is 0 (unlimited)", async () => {
    mocks.getCompanyLimits.mockResolvedValue({
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      storageLimit: 0,
      mcpLimit: 0,
    });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    await companyMcpGuard(makeReq(), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(0);
  });

  it("allows a positive quota (N>0 is not request-time blocked per D-3)", async () => {
    mocks.getCompanyLimits.mockResolvedValue({
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      storageLimit: 0,
      mcpLimit: 5,
    });
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    await companyMcpGuard(makeReq(), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(jsonCalls).toHaveLength(0);
  });

  it("forwards getCompanyLimits failures to next(error)", async () => {
    const dbError = new Error("db down");
    mocks.getCompanyLimits.mockRejectedValue(dbError);
    const { res, jsonCalls } = createRes();
    const next = vi.fn();

    await companyMcpGuard(makeReq(), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(dbError);
    expect(jsonCalls).toHaveLength(0);
  });
});
