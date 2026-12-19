import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { createApp } from "@/app";
import { companyMcpGuard } from "./company-mcp-guard.middleware";

const companyUids: string[] = [];

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("mcp routes", () => {
  it("rejects GET /mcp/layout with 405 in stateless mode", async () => {
    const response = await request(createApp()).get("/mcp/layout");
    expect(response.status).toBe(405);
  });

  it("returns 403 MCP_DISABLED for a company with mcpLimit -1 after authentication", async () => {
    const company = await prisma.company.create({ data: { name: `MCP Guard ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid, mcpLimit: -1 } });

    const req = {
      agent: {
        agentKey: "agent-1",
        clientId: "client-1",
        userUid: randomUUID(),
        userName: "Agent User",
        companyUid: company.uid,
        scopes: ["layout:read"],
      },
    } as unknown as Request;
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const res = { status } as unknown as Response;
    const next = vi.fn() as NextFunction;

    await companyMcpGuard(req, res, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: ErrorCode.MCP_DISABLED }));
    expect(next).not.toHaveBeenCalled();
  });

  it("exposes /token and rejects an unauthenticated/invalid token request with 4xx", async () => {
    const response = await request(createApp())
      .post("/token")
      .type("form")
      .send({ grant_type: "authorization_code", code: "invalid", client_id: "missing" });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });
});
