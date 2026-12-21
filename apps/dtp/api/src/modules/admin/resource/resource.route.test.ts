import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import { buildStoragePath } from "@publix/dtp-storage";
import { createApp } from "@/app";

const PASSWORD = "password-1234";
const FONT_BYTES = Buffer.from("fake-font-bytes");

let companyUid = "";
let adminAgent: ReturnType<typeof request.agent>;
let memberAgent: ReturnType<typeof request.agent>;
const storagePaths: string[] = [];

const makeUser = async (role: "OPERATOR" | "MEMBER", label: string): Promise<string> => {
  const loginId = `${label}-${randomUUID()}`;
  await prisma.user.create({
    data: {
      companyUid,
      loginId,
      password: await bcrypt.hash(PASSWORD, 4),
      name: label,
      companyRole: role,
    },
  });
  return loginId;
};

const loginAgent = async (loginId: string): Promise<ReturnType<typeof request.agent>> => {
  const agent = request.agent(createApp());
  const response = await agent.post("/auth/login").send({ loginId, password: PASSWORD });
  expect(response.status).toBe(200);
  return agent;
};

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Admin Route Test ${randomUUID()}` } });
  companyUid = company.uid;
  await prisma.companyLimit.create({ data: { companyUid } });
  adminAgent = await loginAgent(await makeUser("OPERATOR", "route-admin"));
  memberAgent = await loginAgent(await makeUser("MEMBER", "route-member"));
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: companyUid } });
  for (const relativePath of storagePaths) {
    await storage.delete(relativePath);
  }
});

describe("admin resource routes", () => {
  it("uploads a font at POST /admin/fonts/upload and lists it at GET /admin/fonts", async () => {
    const response = await adminAgent
      .post("/admin/fonts/upload")
      .field("name", "Route Font")
      .attach("file", FONT_BYTES, "route-font.ttf");
    expect(response.status).toBe(201);
    expect(response.body.data.extension).toBe("ttf");

    const fontUid = response.body.data.uid as string;
    const relativePath = buildStoragePath("dtp-font", companyUid, fontUid, "ttf");
    storagePaths.push(relativePath);
    expect(await storage.read(relativePath)).toEqual(FONT_BYTES);

    const listResponse = await adminAgent.get("/admin/fonts");
    expect(listResponse.status).toBe(200);
    expect(
      listResponse.body.data.items.some((font: { uid: string }) => font.uid === fontUid),
    ).toBe(true);
  });

  it("creates and lists colors at POST/GET /admin/colors", async () => {
    const createResponse = await adminAgent
      .post("/admin/colors")
      .send({ name: "Route Red", c: 0, m: 100, y: 100, k: 0 });
    expect(createResponse.status).toBe(201);

    const listResponse = await adminAgent.get("/admin/colors");
    expect(listResponse.status).toBe(200);
    expect(
      listResponse.body.data.items.some(
        (color: { uid: string }) => color.uid === createResponse.body.data.uid,
      ),
    ).toBe(true);
  });

  it("creates and lists units at POST/GET /admin/units", async () => {
    const createResponse = await adminAgent.post("/admin/units").send({});
    expect(createResponse.status).toBe(201);
    expect(createResponse.body.data.fontSize).toBe("mm");

    const listResponse = await adminAgent.get("/admin/units");
    expect(listResponse.status).toBe(200);
    expect(
      listResponse.body.data.items.some(
        (unit: { uid: string }) => unit.uid === createResponse.body.data.uid,
      ),
    ).toBe(true);
  });

  it("creates and lists output presets at POST/GET /admin/output-presets", async () => {
    const createResponse = await adminAgent
      .post("/admin/output-presets")
      .send({ name: "Route Preset" });
    expect(createResponse.status).toBe(201);

    const listResponse = await adminAgent.get("/admin/output-presets");
    expect(listResponse.status).toBe(200);
    expect(
      listResponse.body.data.items.some(
        (preset: { uid: string }) => preset.uid === createResponse.body.data.uid,
      ),
    ).toBe(true);
  });

  it("rejects a preset with both press PDF and TIFF enabled on create and update", async () => {
    const invalidCreate = await adminAgent
      .post("/admin/output-presets")
      .send({ name: "Conflict Preset", enablePressPdf: true, enableTiff: true });
    expect(invalidCreate.status).toBe(422);
    expect(invalidCreate.body.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);

    const created = await adminAgent
      .post("/admin/output-presets")
      .send({ name: "Press Preset", enablePressPdf: true });
    expect(created.status).toBe(201);
    const conflictUpdate = await adminAgent
      .patch(`/admin/output-presets/${created.body.data.uid as string}`)
      .send({ enableTiff: true });
    expect(conflictUpdate.status).toBe(422);
    expect(conflictUpdate.body.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
  });

  it("rejects MEMBER access to /admin resource routes with 403 ADMIN_REQUIRED at mount level", async () => {
    const response = await memberAgent.get("/admin/fonts");
    expect(response.status).toBe(403);
    expect(response.body.code).toBe(ErrorCode.ADMIN_REQUIRED);
  });
});
