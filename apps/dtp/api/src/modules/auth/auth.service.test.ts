import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { AuthService } from "./auth.service";

const service = new AuthService();
const companyUids: string[] = [];
const loginId = `auth-test-${randomUUID()}`;

let companyUid = "";
let userUid = "";

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `Auth Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  const user = await prisma.user.create({
    data: {
      companyUid,
      loginId,
      password: await bcrypt.hash("password123", 4),
      name: "인증 테스터",
      companyRole: "MEMBER",
    },
  });
  userUid = user.uid;
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("AuthService", () => {
  it("logs in, verifies access token, and invalidates previous sessions", async () => {
    const first = await service.login({ loginId, password: "password123" });
    const firstUser = await service.verifyAccessToken(first.accessToken);
    expect(firstUser.uid).toBe(userUid);
    expect(firstUser.companyUid).toBe(companyUid);
    expect(firstUser.companyRole).toBe("MEMBER");
    expect(firstUser.mcpLimit).toBe(0);

    const second = await service.login({ loginId, password: "password123" });
    const activeTokens = await prisma.userToken.findMany({ where: { userUid } });
    expect(activeTokens).toHaveLength(1);

    await expect(service.verifyAccessToken(first.accessToken)).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.SESSION_REVOKED,
    });
    await expect(service.verifyAccessToken(second.accessToken)).resolves.toMatchObject({ uid: userUid });
  });

  it("loads the company's mcpLimit with the authenticated user", async () => {
    await prisma.companyLimit.upsert({
      where: { companyUid },
      create: { companyUid, mcpLimit: 3 },
      update: { mcpLimit: 3 },
    });
    const tokens = await service.login({ loginId, password: "password123" });
    await expect(service.verifyAccessToken(tokens.accessToken)).resolves.toMatchObject({
      mcpLimit: 3,
    });
  });

  it("rejects a wrong password with INVALID_CREDENTIALS", async () => {
    await expect(service.login({ loginId, password: "wrong-password" })).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.INVALID_CREDENTIALS,
    });
  });

  it("rotates refresh tokens and reissues from the current token on stale reuse", async () => {
    const tokens = await service.login({ loginId, password: "password123" });
    const rotated = await service.refresh(tokens.refreshToken);
    expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
    await expect(service.verifyAccessToken(rotated.accessToken)).resolves.toMatchObject({ uid: userUid });

    // A stale/cross-instance reuse of the consumed token must NOT revoke the
    // session: it reissues from the user's current (already-rotated) token.
    const reissued = await service.refresh(tokens.refreshToken);
    expect(reissued.refreshToken).toBe(rotated.refreshToken);
    await expect(service.verifyAccessToken(reissued.accessToken)).resolves.toMatchObject({ uid: userUid });

    const rotatedAgain = await service.refresh(rotated.refreshToken);
    expect(rotatedAgain.refreshToken).not.toBe(rotated.refreshToken);
    await expect(service.verifyAccessToken(rotatedAgain.accessToken)).resolves.toMatchObject({ uid: userUid });
  });

  it("rejects a refresh token once no active session remains", async () => {
    const tokens = await service.login({ loginId, password: "password123" });
    await service.logout(tokens.refreshToken, userUid);
    await expect(service.refresh(tokens.refreshToken)).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.SESSION_REVOKED,
    });
  });

  it("fails access verification after logout", async () => {
    const tokens = await service.login({ loginId, password: "password123" });
    await service.logout(tokens.refreshToken, userUid);
    await expect(service.verifyAccessToken(tokens.accessToken)).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.SESSION_REVOKED,
    });
  });

  it("serializes concurrent logins so only one session token remains active", async () => {
    const [first, second] = await Promise.all([
      service.login({ loginId, password: "password123" }),
      service.login({ loginId, password: "password123" }),
    ]);
    const activeRows = await prisma.userToken.findMany({ where: { userUid } });
    expect(activeRows).toHaveLength(1);

    const sessions = await Promise.allSettled([
      service.verifyAccessToken(first.accessToken),
      service.verifyAccessToken(second.accessToken),
    ]);
    expect(sessions.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });

  it("releases the user's document locks and sessions during password change", async () => {
    const title = await prisma.title.create({
      data: { companyUid, name: `Password Change ${randomUUID()}` },
    });
    const edition = await prisma.edition.create({
      data: { companyUid, titleUid: title.uid, name: `Password Change ${randomUUID()}` },
    });
    const document = await prisma.document.create({
      data: {
        companyUid,
        editionUid: edition.uid,
        title: "Locked document",
        storageUid: `password-change-${randomUUID()}.json`,
        isLock: true,
        lockUserUid: userUid,
        lockExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const tokens = await service.login({ loginId, password: "password123" });

    const released = await service.changePassword(userUid, {
      currentPassword: "password123",
      newPassword: "password45678",
    });
    expect(released).toContainEqual({ entityType: "Document", entityUid: document.uid });
    await expect(service.verifyAccessToken(tokens.accessToken)).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.SESSION_REVOKED,
    });
    await expect(service.login({ loginId, password: "password123" })).rejects.toMatchObject({
      status: 401,
      code: ErrorCode.INVALID_CREDENTIALS,
    });
    await expect(service.login({ loginId, password: "password45678" })).resolves.toBeDefined();

    const unlocked = await prisma.document.findUniqueOrThrow({ where: { uid: document.uid } });
    expect(unlocked.isLock).toBe(false);
    expect(unlocked.lockUserUid).toBeNull();
    expect(unlocked.lockExpiresAt).toBeNull();
  });
});
