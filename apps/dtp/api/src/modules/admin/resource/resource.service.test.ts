import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { bigintJsonMiddleware } from "@/middlewares/bigint-json.middleware";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { ResourceService } from "@/modules/resource/resource.service";
import { ResourceController } from "@/modules/resource/resource.controller";

const companyUids: string[] = [];

const buildApp = (user: AuthUserEntity) => {
  const app = express();
  app.use(bigintJsonMiddleware());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  const controller = new ResourceController(new ResourceService());
  app.get("/resources", controller.get);
  return app;
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("GET /resources", () => {
  it("applies ALLOWLIST filtering for titleUid and returns company defaults without titleUid", async () => {
    const company = await prisma.company.create({ data: { name: `Resource Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    const title = await prisma.title.create({
      data: { companyUid: company.uid, name: `Resource Title ${randomUUID()}` },
    });
    const f1 = await prisma.font.create({
      data: { companyUid: company.uid, name: `F1-${randomUUID()}`, fileName: "f1.ttf", fileSize: 10, extension: "ttf", sort: 1 },
    });
    await prisma.font.create({
      data: { companyUid: company.uid, name: `F2-${randomUUID()}`, fileName: "f2.ttf", fileSize: 10, extension: "ttf", sort: 2 },
    });
    await prisma.font.create({
      data: { companyUid: company.uid, titleUid: title.uid, name: `F3-${randomUUID()}`, fileName: "f3.ttf", fileSize: 10, extension: "ttf", sort: 3 },
    });
    await prisma.titleFontPolicy.create({
      data: {
        titleUid: title.uid,
        policyMode: "ALLOWLIST",
        items: { create: [{ fontUid: f1.uid, sort: 0 }] },
      },
    });

    const user: AuthUserEntity = {
      uid: (await prisma.user.create({
        data: { companyUid: company.uid, loginId: `res-${randomUUID()}`, password: "x", name: "Admin", companyRole: "OPERATOR" },
      })).uid,
      loginId: "res",
      name: "Admin",
      email: null,
      companyUid: company.uid,
      deptUid: null,
      companyName: "Test",
      deptName: null,
      companyRole: "OPERATOR",
      mcpLimit: 0,
      isUse: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const app = buildApp(user);

    const withTitle = await request(app).get(`/resources?titleUid=${title.uid}`);
    expect(withTitle.status).toBe(200);
    expect(withTitle.body.data.fonts).toHaveLength(1);
    expect(withTitle.body.data.fonts[0].uid).toBe(f1.uid);

    const withoutTitle = await request(app).get("/resources");
    expect(withoutTitle.status).toBe(200);
    expect(withoutTitle.body.data.fonts).toHaveLength(2);
    expect(withoutTitle.body.data.fonts.every((font: { uid: string }) => font.uid !== undefined)).toBe(true);
  });
});
