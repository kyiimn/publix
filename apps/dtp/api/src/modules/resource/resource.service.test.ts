import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { createApp } from "@/app";
import { buildStoragePath } from "@publix/dtp-storage";
import { storage } from "@/lib/storage";
import { FontService } from "@/modules/admin/resource/font/font.service";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { ResourceService } from "./resource.service";

const makeTestUser = (
  companyUid: string,
  companyRole: AuthUserEntity["companyRole"],
  uid: string = randomUUID(),
): AuthUserEntity => ({
  uid,
  loginId: `user-${uid.slice(0, 8)}`,
  name: "Test User",
  email: null,
  companyUid,
  deptUid: null,
  companyName: "Test Company",
  deptName: null,
  companyRole,
  mcpLimit: 0,
  isUse: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const companyUids: string[] = [];
const fontPaths: string[] = [];
const fontService = new FontService();
const resourceService = new ResourceService();

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
  await Promise.all(fontPaths.map((path) => storage.delete(path)));
});

describe("ResourceService.readFontFile", () => {
  it("streams the stored font bytes with a font content type", async () => {
    const company = await prisma.company.create({ data: { name: `Resource Test ${randomUUID()}` } });
    companyUids.push(company.uid);
    const buffer = Buffer.from("resource-font-bytes");

    const font = await fontService.upload(
      company.uid,
      { name: "ResourceFont", sort: 0, isUse: true },
      { buffer, originalName: "ResourceFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    const file = await resourceService.readFontFile(company.uid, makeTestUser(company.uid, "MEMBER"), font.uid);
    expect(file.buffer).toEqual(buffer);
    expect(file.contentType).toBe("font/ttf");
    expect(file.fileName).toBe("ResourceFont.ttf");
  });

  it("rejects fonts owned by another company with 404", async () => {
    const owner = await prisma.company.create({ data: { name: `Resource Owner ${randomUUID()}` } });
    const other = await prisma.company.create({ data: { name: `Resource Other ${randomUUID()}` } });
    companyUids.push(owner.uid, other.uid);
    const font = await fontService.upload(
      owner.uid,
      { name: "PrivateFont", sort: 0, isUse: true },
      { buffer: Buffer.from("private-font"), originalName: "PrivateFont.otf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", owner.uid, font.uid, "otf"));

    await expect(
      resourceService.readFontFile(other.uid, makeTestUser(other.uid, "ADMIN"), font.uid),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects title-private font download for a member without title role", async () => {
    const company = await prisma.company.create({ data: { name: `Resource Title ${randomUUID()}` } });
    companyUids.push(company.uid);
    const title = await prisma.title.create({
      data: {
        companyUid: company.uid,
        name: `PrivateTitle-${randomUUID()}`,
        publicationType: "BOOK",
      },
    });
    const font = await fontService.upload(
      company.uid,
      { name: "TitlePrivateFont", sort: 0, isUse: true, titleUid: title.uid },
      { buffer: Buffer.from("title-font"), originalName: "TitlePrivateFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    await expect(
      resourceService.readFontFile(company.uid, makeTestUser(company.uid, "MEMBER"), font.uid),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("allows a PLANNER-only title member to read resources and download title fonts", async () => {
    const company = await prisma.company.create({
      data: { name: `Resource Planner ${randomUUID()}` },
    });
    companyUids.push(company.uid);
    const title = await prisma.title.create({
      data: {
        companyUid: company.uid,
        name: `PlannerTitle-${randomUUID()}`,
        publicationType: "BOOK",
      },
    });
    const password = "password-1234";
    const planner = await prisma.user.create({
      data: {
        companyUid: company.uid,
        loginId: `resource-planner-${randomUUID()}`,
        password: await bcrypt.hash(password, 4),
        name: "Resource Planner",
        companyRole: "MEMBER",
      },
    });
    await prisma.roleAssignment.create({
      data: { companyUid: company.uid, userUid: planner.uid, titleUid: title.uid, role: "PLANNER" },
    });
    const buffer = Buffer.from("planner-title-font");
    const font = await fontService.upload(
      company.uid,
      { name: "PlannerFont", sort: 0, isUse: true, titleUid: title.uid },
      { buffer, originalName: "PlannerFont.ttf" },
    );
    fontPaths.push(buildStoragePath("dtp-font", company.uid, font.uid, "ttf"));

    const plannerUser = makeTestUser(company.uid, "MEMBER", planner.uid);
    await expect(resourceService.readFontFile(company.uid, plannerUser, font.uid)).resolves.toMatchObject({
      contentType: "font/ttf",
    });

    const agent = request.agent(createApp());
    const login = await agent.post("/auth/login").send({ loginId: planner.loginId, password });
    expect(login.status).toBe(200);
    const resources = await agent.get(`/resources?titleUid=${title.uid}`);
    expect(resources.status).toBe(200);
    const download = await agent.get(`/resources/fonts/${font.uid}/file`);
    expect(download.status).toBe(200);
  });
});
