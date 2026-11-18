import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { CompanyService } from "./company.service";
import type { CompanyEntity } from "./company.types";

vi.mock("@/modules/log/log.service", () => ({
  logService: { log: vi.fn(async () => undefined) },
}));

vi.mock("@/modules/log/log-context", () => ({
  extractSystemActor: vi.fn(() => ({})),
}));

import { CompanyController } from "./company.controller";

const makeEntity = (overrides: Partial<CompanyEntity> = {}): CompanyEntity => ({
  uid: randomUUID(),
  name: "테스트사",
  createdAt: new Date("2026-11-18T00:00:00.000Z"),
  updatedAt: new Date("2026-11-18T00:00:00.000Z"),
  userLimit: 10,
  mediaLimit: 20,
  pageLimit: 30,
  retentionDays: 40,
  storageLimit: 50,
  mcpLimit: -1,
  isUse: true,
  ...overrides,
});

type JsonCall = { status: number; body: unknown };

const createMockRes = (): { res: Response; calls: JsonCall[] } => {
  const calls: JsonCall[] = [];
  let currentStatus = 200;
  const res = {
    status(code: number): Response {
      currentStatus = code;
      return res as unknown as Response;
    },
    json(body: unknown): Response {
      calls.push({ status: currentStatus, body });
      return res as unknown as Response;
    },
    send(): Response {
      return res as unknown as Response;
    },
  } as unknown as Response;
  return { res, calls };
};

const createController = (service: Partial<CompanyService>) =>
  new CompanyController(service as unknown as CompanyService);

const next: NextFunction = vi.fn();

describe("CompanyController", () => {
  it("getAll — 응답 items[0]에 mcpLimit를 포함한다", async () => {
    const entity = makeEntity();
    const controller = createController({
      getAll: async () => ({ items: [entity], total: 1, page: 1, limit: 20 }),
    });
    const { res, calls } = createMockRes();

    await controller.getAll(
      { query: { page: "1", limit: "20" } } as unknown as Request,
      res,
      next,
    );

    const body = calls[0]!.body as {
      data: { items: { mcpLimit: number }[]; total: number; page: number; limit: number };
    };
    expect(body.data.items[0]!.mcpLimit).toBe(-1);
    expect(Object.hasOwn(body.data.items[0]!, "mcpLimit")).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  it("getByUid — 응답 data에 mcpLimit를 포함한다", async () => {
    const entity = makeEntity();
    const controller = createController({
      getByUid: async () => entity,
    });
    const { res, calls } = createMockRes();

    await controller.getByUid(
      { params: { uid: randomUUID() } } as unknown as Request,
      res,
      next,
    );

    const body = calls[0]!.body as { data: { mcpLimit: number } };
    expect(body.data.mcpLimit).toBe(-1);
    expect(Object.hasOwn(body.data, "mcpLimit")).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  it("create — 응답 data에 mcpLimit를 포함한다", async () => {
    const entity = makeEntity();
    const controller = createController({
      create: async () => entity,
    });
    const { res, calls } = createMockRes();

    await controller.create(
      { body: { name: "A" }, requestId: "req-1" } as unknown as Request,
      res,
      next,
    );

    const body = calls[0]!.body as { data: { mcpLimit: number } };
    expect(calls[0]!.status).toBe(201);
    expect(body.data.mcpLimit).toBe(-1);
    expect(Object.hasOwn(body.data, "mcpLimit")).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  it("update — 응답 data에 mcpLimit를 포함한다", async () => {
    const entity = makeEntity();
    const controller = createController({
      update: async () => entity,
    });
    const { res, calls } = createMockRes();

    await controller.update(
      {
        params: { uid: randomUUID() },
        body: { mcpLimit: -1 },
        requestId: "req-2",
      } as unknown as Request,
      res,
      next,
    );

    const body = calls[0]!.body as { data: { mcpLimit: number } };
    expect(body.data.mcpLimit).toBe(-1);
    expect(Object.hasOwn(body.data, "mcpLimit")).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });
});
