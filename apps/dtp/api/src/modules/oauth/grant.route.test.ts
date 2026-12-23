import { randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { createApp } from "@/app";

const companyUids: string[] = [];
const clientUids: string[] = [];
const grantUids: string[] = [];

let agent: ReturnType<typeof request.agent>;
let grantUid = "";
let otherGrantUid = "";

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Grant Test ${randomUUID()}` } });
  companyUids.push(company.uid);
  const otherCompany = await prisma.company.create({ data: { name: `Grant Other ${randomUUID()}` } });
  companyUids.push(otherCompany.uid);

  const password = "password1234";
  const loginId = `grant-user-${randomUUID()}`;
  const user = await prisma.user.create({
    data: {
      companyUid: company.uid,
      loginId,
      password: await bcrypt.hash(password, 4),
      name: "Grant User",
      companyRole: "MEMBER",
    },
  });
  const otherUser = await prisma.user.create({
    data: {
      companyUid: company.uid,
      loginId: `grant-other-${randomUUID()}`,
      password: "x",
      name: "Other User",
      companyRole: "MEMBER",
    },
  });

  const client = await prisma.oAuthClient.create({
    data: {
      clientId: `mcp_${randomUUID()}`,
      name: "Test Connector",
      redirectUris: ["http://localhost/callback"],
      grantTypes: ["authorization_code"],
    },
  });
  clientUids.push(client.uid);

  const grant = await prisma.agentGrant.create({
    data: {
      clientUid: client.uid,
      companyUid: company.uid,
      userUid: user.uid,
      scopes: ["layout:read"],
      consentedAt: new Date(),
    },
  });
  grantUid = grant.uid;
  grantUids.push(grant.uid);

  const otherGrant = await prisma.agentGrant.create({
    data: {
      clientUid: client.uid,
      companyUid: company.uid,
      userUid: otherUser.uid,
      scopes: ["layout:read"],
      consentedAt: new Date(),
    },
  });
  otherGrantUid = otherGrant.uid;
  grantUids.push(otherGrant.uid);

  agent = request.agent(createApp());
  const login = await agent.post("/auth/login").send({ loginId, password });
  expect(login.status).toBe(200);
});

afterAll(async () => {
  await prisma.agentGrant.deleteMany({ where: { uid: { in: grantUids } } });
  await prisma.oAuthClient.deleteMany({ where: { uid: { in: clientUids } } });
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("self-service /agent/grants routes", () => {
  it("lists only the caller's grants with client and user names", async () => {
    const response = await agent.get("/agent/grants");
    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      uid: grantUid,
      clientName: "Test Connector",
      userName: "Grant User",
      scopes: ["layout:read"],
    });
  });

  it("revokes the caller's grant", async () => {
    const response = await agent.delete(`/agent/grants/${grantUid}`);
    expect(response.status).toBe(204);
    const row = await prisma.agentGrant.findUnique({ where: { uid: grantUid } });
    expect(row?.isUse).toBe(false);
    expect(row?.revokedAt).not.toBeNull();
  });

  it("returns 404 when revoking another user's grant", async () => {
    const response = await agent.delete(`/agent/grants/${otherGrantUid}`);
    expect(response.status).toBe(404);
  });
});
