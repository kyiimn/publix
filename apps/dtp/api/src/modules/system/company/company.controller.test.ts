import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { SystemCompanyController } from "./company.controller";
import type { SystemCompanyService } from "./company.service";
import { logService } from "@/modules/log/log.service";

describe("SystemCompanyController delete", () => {
  it("returns 204 without writing a company-scoped audit log after cascade delete", async () => {
    const uid = "11111111-1111-4111-8111-111111111111";
    const service = {
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as SystemCompanyService;
    const controller = new SystemCompanyController(service);
    const logSpy = vi.spyOn(logService, "log");

    const json = vi.fn();
    const send = vi.fn();
    const status = vi.fn().mockReturnValue({ json, send });
    const res = { status } as unknown as Response;
    const next = vi.fn() as NextFunction;
    const req = { params: { uid } } as unknown as Request;

    await controller.delete(req, res, next);

    expect(service.delete).toHaveBeenCalledWith(uid);
    expect(logSpy).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(204);
    expect(send).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });
});
