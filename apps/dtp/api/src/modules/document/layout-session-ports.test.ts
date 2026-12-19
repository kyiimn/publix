import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { AuthService } from "@/modules/auth/auth.service";
import { dtpLayoutSessionPorts } from "./layout-session-ports";

const companyUids: string[] = [];
let companyA = "";
let companyB = "";
let documentA = "";
let loginId = "";
let userUid = "";
const password = "password-1234";

beforeAll(async () => {
  const a = await prisma.company.create({ data: { name: `Ports A ${randomUUID()}` } });
  const b = await prisma.company.create({ data: { name: `Ports B ${randomUUID()}` } });
  companyA = a.uid;
  companyB = b.uid;
  companyUids.push(a.uid, b.uid);
  await prisma.companyLimit.create({ data: { companyUid: companyA, mcpLimit: -1 } });

  const title = await prisma.title.create({ data: { companyUid: companyA, name: `Ports Title ${randomUUID()}` } });
  const edition = await prisma.edition.create({
    data: { companyUid: companyA, titleUid: title.uid, name: `Ports Edition ${randomUUID()}` },
  });
  const doc = await prisma.document.create({
    data: {
      companyUid: companyA,
      editionUid: edition.uid,
      title: "Ports Document",
      storageUid: "doc/placeholder.json",
    },
  });
  documentA = doc.uid;

  loginId = `ports-${randomUUID()}`;
  const user = await prisma.user.create({
    data: {
      companyUid: companyA,
      loginId,
      password: await bcrypt.hash(password, 4),
      name: "Ports User",
      companyRole: "MEMBER",
    },
  });
  userUid = user.uid;
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("dtpLayoutSessionPorts", () => {
  it("verifies access tokens and returns null for invalid ones", async () => {
    const tokens = await new AuthService().login({ loginId, password });
    const user = await dtpLayoutSessionPorts.verifyAccessToken(tokens.accessToken);
    expect(user).not.toBeNull();
    expect(user?.companyUid).toBe(companyA);
    expect(user?.name).toBe("Ports User");

    await expect(dtpLayoutSessionPorts.verifyAccessToken("invalid-token")).resolves.toBeNull();
  });

  it("scopes document ownership to the caller's company", async () => {
    expect(await dtpLayoutSessionPorts.isLayoutOwnedByCompany(documentA, companyA)).toBe(true);
    expect(await dtpLayoutSessionPorts.isLayoutOwnedByCompany(documentA, companyB)).toBe(false);
    expect(await dtpLayoutSessionPorts.isLayoutOwnedByCompany(randomUUID(), companyA)).toBe(false);
  });

  it("reads mcpLimit from CompanyLimit", async () => {
    expect(await dtpLayoutSessionPorts.getMcpLimit(companyA)).toBe(-1);
    expect(await dtpLayoutSessionPorts.getMcpLimit(companyB)).toBe(0);
  });

  it("writes an AGENT_DETACHED audit row", async () => {
    await dtpLayoutSessionPorts.auditAgentDetached?.({
      companyUid: companyA,
      userUid,
      layoutUid: documentA,
      agentKey: "agent-1",
      reason: "ws-close",
    });
    const log = await prisma.log.findFirst({ where: { entityUid: documentA, action: "AGENT_DETACHED" } });
    expect(log).not.toBeNull();
    expect(log?.module).toBe("DOCUMENT");
  });
});
