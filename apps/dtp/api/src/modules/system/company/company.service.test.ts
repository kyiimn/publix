import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { SystemCompanyService } from "./company.service";
import { UserService } from "@/modules/admin/user/user.service";
import { allowIP } from "@/middlewares/ip-filter.middleware";

const companyUids: string[] = [];

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("system bootstrap company/user", () => {
  it("creates a company together with default CompanyLimit", async () => {
    const service = new SystemCompanyService();
    const created = await service.create({ name: `Bootstrap ${randomUUID()}` });
    companyUids.push(created.uid);

    const limit = await prisma.companyLimit.findUnique({ where: { companyUid: created.uid } });
    expect(created.limit).not.toBeNull();
    expect(limit).not.toBeNull();
    expect(limit?.maxTitles).toBe(10);
    expect(limit?.maxUsers).toBe(0);
    expect(limit?.storageBytes).toBe(10_000_000_000n);
  });

  it("creates an ADMIN account whose password verifies with bcrypt", async () => {
    const company = await prisma.company.create({ data: { name: `Bootstrap User ${randomUUID()}` } });
    companyUids.push(company.uid);
    await prisma.companyLimit.create({ data: { companyUid: company.uid } });

    const loginId = `owner-${randomUUID()}`;
    const service = new UserService();
    const created = await service.create(company.uid, {
      loginId,
      password: "owner-password-1",
      name: "Owner",
      companyRole: "ADMIN",
    });

    const row = await prisma.user.findUnique({ where: { uid: created.uid } });
    expect(row).not.toBeNull();
    expect(await bcrypt.compare("owner-password-1", row!.password)).toBe(true);
    expect(row?.companyRole).toBe("ADMIN");
  });

  it("blocks a non-whitelisted IP with 403 IP_NOT_ALLOWED", () => {
    const middleware = allowIP(["127.0.0.1"]);
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const res = { status } as unknown as Response;
    const next = vi.fn() as NextFunction;

    middleware({ ip: "10.0.0.5", socket: {} } as Request, res, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: ErrorCode.IP_NOT_ALLOWED }));
    expect(next).not.toHaveBeenCalled();
  });

  it("deletes a company whose composition items reference its document templates", async () => {
    const company = await prisma.company.create({ data: { name: `Cascade ${randomUUID()}` } });
    const template = await prisma.documentTemplate.create({
      data: {
        companyUid: company.uid,
        name: `Cascade Tpl ${randomUUID()}`,
        storageUid: `doc-template/${company.uid}/${randomUUID()}.json`,
      },
    });
    const composition = await prisma.editionCompositionTemplate.create({
      data: { companyUid: company.uid, name: `Cascade Comp ${randomUUID()}` },
    });
    await prisma.editionCompositionTemplateItem.create({
      data: {
        compositionUid: composition.uid,
        documentTemplateUid: template.uid,
        documentName: "1장",
        sortOrder: 0,
      },
    });

    const service = new SystemCompanyService();
    await service.delete(company.uid);

    expect(await prisma.company.findUnique({ where: { uid: company.uid } })).toBeNull();
    expect(await prisma.documentTemplate.count({ where: { companyUid: company.uid } })).toBe(0);
    expect(
      await prisma.editionCompositionTemplateItem.count({ where: { compositionUid: composition.uid } }),
    ).toBe(0);
  });
});
