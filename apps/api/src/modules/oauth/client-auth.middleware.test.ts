import * as bcrypt from "bcrypt";
import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeClientCredentials } from "./client-auth.middleware";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn() }));

vi.mock("./db", () => ({ oauthDb: { client: { findUnique: mocks.findUnique } } }));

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

const basic = (clientId: string, secret: string): string =>
  `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`;

const makeReq = (input: {
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
}): Request => ({ headers: input.headers ?? {}, body: input.body ?? {} }) as unknown as Request;

const confidential = (secret: string) => ({
  clientId: "mcp_machine",
  isUse: true,
  clientSecretHash: bcrypt.hashSync(secret, 4),
});

describe("normalizeClientCredentials", () => {
  beforeEach(() => {
    mocks.findUnique.mockReset();
  });

  it("verifies Basic credentials and projects them into the body", async () => {
    mocks.findUnique.mockResolvedValue(confidential("cs_secret"));
    const req = makeReq({ headers: { authorization: basic("mcp_machine", "cs_secret") } });
    const { res, captured } = createRes();
    const next = vi.fn();

    normalizeClientCredentials(req, res, next as NextFunction);
    await vi.waitFor(() => {
      expect(next).toHaveBeenCalled();
    });

    expect(captured).toHaveLength(0);
    expect(req.body).toMatchObject({ client_id: "mcp_machine", client_secret: "cs_secret" });
  });

  it("persists normalized credentials when no body parser ran", async () => {
    mocks.findUnique.mockResolvedValue(confidential("cs_secret"));
    const req = {
      headers: { authorization: basic("mcp_machine", "cs_secret") },
    } as unknown as Request;
    const { res, captured } = createRes();
    const next = vi.fn();

    normalizeClientCredentials(req, res, next as NextFunction);
    await vi.waitFor(() => {
      expect(next).toHaveBeenCalled();
    });

    expect(captured).toHaveLength(0);
    expect(req.body).toMatchObject({ client_id: "mcp_machine", client_secret: "cs_secret" });
  });

  it("rejects a wrong secret", async () => {
    mocks.findUnique.mockResolvedValue(confidential("cs_secret"));
    const req = makeReq({ headers: { authorization: basic("mcp_machine", "wrong") } });
    const { res, captured, headers } = createRes();
    const next = vi.fn();

    normalizeClientCredentials(req, res, next as NextFunction);
    await vi.waitFor(() => {
      expect(captured).toHaveLength(1);
    });

    expect(captured[0]?.status).toBe(401);
    expect(captured[0]?.body).toMatchObject({ error: "invalid_client" });
    expect(headers["WWW-Authenticate"]).toContain("Basic");
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects Basic auth for a public client", async () => {
    mocks.findUnique.mockResolvedValue({ clientId: "mcp_public", isUse: true, clientSecretHash: null });
    const req = makeReq({ headers: { authorization: basic("mcp_public", "anything") } });
    const { res, captured } = createRes();

    normalizeClientCredentials(req, res, vi.fn() as NextFunction);
    await vi.waitFor(() => {
      expect(captured).toHaveLength(1);
    });
    expect(captured[0]?.status).toBe(401);
  });

  it("rejects a confidential client named only in the body", async () => {
    mocks.findUnique.mockResolvedValue({ clientSecretHash: "hash", isUse: true });
    const req = makeReq({ body: { client_id: "mcp_machine" } });
    const { res, captured } = createRes();

    normalizeClientCredentials(req, res, vi.fn() as NextFunction);
    await vi.waitFor(() => {
      expect(captured).toHaveLength(1);
    });
    expect(captured[0]?.body).toMatchObject({ error: "invalid_client" });
  });

  it("passes public clients and anonymous requests through", async () => {
    mocks.findUnique.mockResolvedValue({ clientSecretHash: null, isUse: true });
    const publicReq = makeReq({ body: { client_id: "mcp_public" } });
    const anonymousReq = makeReq({ body: { grant_type: "client_credentials" } });
    const next = vi.fn();

    normalizeClientCredentials(publicReq, createRes().res, next as NextFunction);
    normalizeClientCredentials(anonymousReq, createRes().res, next as NextFunction);
    await vi.waitFor(() => {
      expect(next).toHaveBeenCalledTimes(2);
    });
  });

  it("rejects a body client_id that contradicts the authenticated client", async () => {
    mocks.findUnique.mockResolvedValue(confidential("cs_secret"));
    const req = makeReq({
      headers: { authorization: basic("mcp_machine", "cs_secret") },
      body: { client_id: "mcp_other" },
    });
    const { res, captured } = createRes();

    normalizeClientCredentials(req, res, vi.fn() as NextFunction);
    await vi.waitFor(() => {
      expect(captured).toHaveLength(1);
    });
    expect(captured[0]?.status).toBe(401);
  });
});
