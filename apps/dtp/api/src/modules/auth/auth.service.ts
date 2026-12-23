import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { acquireAdvisoryLock, prisma, type Prisma } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError, readIntEnv } from "@publix/core";
import type { LoginRequest, ChangePasswordRequest } from "@publix/dtp-dto";
import type { AuthUserEntity, TokenPair } from "./auth.types";

const logger = createLogger("AuthService");

const TEST_JWT_SECRET = "dtp-test-only-secret-32-bytes-minimum";
const readJwtSecret = (name: "JWT_ACCESS_SECRET" | "JWT_REFRESH_SECRET"): Uint8Array => {
  const configured = process.env[name];
  const value = configured && configured.length > 0
    ? configured
    : process.env.NODE_ENV === "test"
      ? TEST_JWT_SECRET
      : undefined;
  if (value === undefined || value.length < 32) {
    throw new Error(`${name} must be configured with at least 32 characters`);
  }
  return new TextEncoder().encode(value);
};

const ACCESS_SECRET = readJwtSecret("JWT_ACCESS_SECRET");
const REFRESH_SECRET = readJwtSecret("JWT_REFRESH_SECRET");
if (
  process.env.NODE_ENV !== "test" &&
  Buffer.from(ACCESS_SECRET).equals(Buffer.from(REFRESH_SECRET))
) {
  throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct");
}
const ACCESS_EXPIRE_SEC = readIntEnv("JWT_ACCESS_EXPIRE", 3600);
const REFRESH_EXPIRE_SEC = readIntEnv("JWT_REFRESH_EXPIRE", 1209600);
const SALT_ROUNDS = readIntEnv("PASSWORD_HASH_SALT", 10);

type AccessPayload = {
  sub: string;
  sid: string;
  companyUid: string;
  companyRole: string;
};

const USER_INCLUDE = {
  company: { select: { name: true, limit: { select: { mcpLimit: true } } } },
  dept: { select: { name: true } },
} as const;

export class AuthService {
  login = async (dto: LoginRequest): Promise<TokenPair> => {
    const user = await prisma.user.findUnique({
      where: { loginId: dto.loginId },
      select: { uid: true, password: true, isUse: true, companyUid: true, companyRole: true },
    });
    if (user === null || !(await bcrypt.compare(dto.password, user.password))) {
      throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", ErrorCode.INVALID_CREDENTIALS);
    }
    this._assertActive(user);

    return prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-auth-user:${user.uid}`);
      const currentUser = await tx.user.findUnique({
        where: { uid: user.uid },
        select: { uid: true, password: true, isUse: true, companyUid: true, companyRole: true },
      });
      if (currentUser === null || currentUser.password !== user.password) {
        throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", ErrorCode.INVALID_CREDENTIALS);
      }
      this._assertActive(currentUser);
      await tx.userToken.deleteMany({ where: { userUid: currentUser.uid } });
      return this.issueTokensWithinTx(tx, {
        sub: currentUser.uid,
        sid: randomUUID(),
        companyUid: currentUser.companyUid,
        companyRole: currentUser.companyRole,
      });
    });
  };

  refresh = async (token: string): Promise<TokenPair> => {
    const { payload } = await jwtVerify(token, REFRESH_SECRET).catch(() => {
      throw new HttpError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", ErrorCode.INVALID_TOKEN);
    });
    const userUid = payload.sub;
    if (!userUid) {
      throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", ErrorCode.INVALID_TOKEN_PAYLOAD);
    }
    const sessionSid = typeof payload.sid === "string" ? payload.sid : null;

    return prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-auth-user:${userUid}`);

      const deleted = await tx.userToken.deleteMany({
        where: { refreshToken: token, expiresAt: { gt: new Date() } },
      });

      if (deleted.count === 0) {
        // Stale cookie: token was already rotated — reissue from the current refresh token instead of revoking (CTS parity).
        const existing = await tx.userToken.findFirst({
          where: { userUid, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" },
        });
        if (existing === null) {
          throw new HttpError(401, "세션이 해지되었습니다. 다시 로그인해주세요.", ErrorCode.SESSION_REVOKED);
        }

        const user = await tx.user.findUnique({
          where: { uid: userUid },
          include: USER_INCLUDE,
        });
        if (!user) {
          throw new HttpError(401, "사용자를 찾을 수 없습니다.", ErrorCode.USER_NOT_FOUND);
        }
        this._assertActive(user);

        const accessToken = await this.signAccess({
          sub: user.uid,
          sid: existing.sessionId,
          companyUid: user.companyUid,
          companyRole: user.companyRole,
        });
        return { accessToken, refreshToken: existing.refreshToken };
      }

      const user = await tx.user.findUnique({
        where: { uid: userUid },
        include: USER_INCLUDE,
      });
      if (!user) {
        throw new HttpError(401, "사용자를 찾을 수 없습니다.", ErrorCode.USER_NOT_FOUND);
      }
      this._assertActive(user);

      const sid = sessionSid ?? randomUUID();
      return this.issueTokensWithinTx(tx, {
        sub: user.uid,
        sid,
        companyUid: user.companyUid,
        companyRole: user.companyRole,
      });
    });
  };

  logout = async (
    token: string | undefined,
    userUid?: string,
  ): Promise<{ entityType: string; entityUid: string }[]> => {
    if (token !== undefined) {
      await prisma.userToken.deleteMany({ where: { refreshToken: token } }).catch((error: unknown) => {
        logger.warn("Failed to delete refresh token on logout", { error });
      });
    }
    if (userUid !== undefined) {
      return this.releaseAllLocks(userUid);
    }
    return [];
  };

  releaseAllLocks = async (
    userUid: string,
  ): Promise<{ entityType: string; entityUid: string }[]> => {
    return prisma.$transaction((tx) => this._releaseAllLocks(tx, userUid));
  };

  verifyAccessToken = async (token: string): Promise<AuthUserEntity> => {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const userId = payload.sub;
    if (!userId) {
      throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", ErrorCode.INVALID_TOKEN_PAYLOAD);
    }
    const tokenSid = typeof payload.sid === "string" ? payload.sid : null;
    return this.loadActiveUser(userId, tokenSid);
  };

  verifyRefreshSession = async (refreshToken: string): Promise<AuthUserEntity> => {
    const { payload } = await jwtVerify(refreshToken, REFRESH_SECRET).catch(() => {
      throw new HttpError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", ErrorCode.INVALID_TOKEN);
    });
    const userUid = payload.sub;
    const sessionId = typeof payload.sid === "string" ? payload.sid : null;
    if (!userUid || sessionId === null) {
      throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", ErrorCode.INVALID_TOKEN_PAYLOAD);
    }

    const activeRow = await prisma.userToken.findUnique({
      where: { refreshToken },
      select: { userUid: true, sessionId: true, expiresAt: true },
    });
    if (
      activeRow === null ||
      activeRow.userUid !== userUid ||
      activeRow.sessionId !== sessionId ||
      activeRow.expiresAt.getTime() <= Date.now()
    ) {
      throw new HttpError(401, "세션이 더 이상 활성화되어 있지 않습니다. 다시 로그인해주세요.", ErrorCode.SESSION_REVOKED);
    }

    return this.loadActiveUser(userUid, sessionId);
  };

  changePassword = async (
    userUid: string,
    dto: ChangePasswordRequest,
  ): Promise<{ entityType: string; entityUid: string }[]> => {
    const preUser = await prisma.user.findUnique({
      where: { uid: userUid },
      select: { uid: true, password: true },
    });
    if (!preUser) {
      throw new HttpError(401, "사용자를 찾을 수 없습니다.", ErrorCode.USER_NOT_FOUND);
    }
    const valid = await bcrypt.compare(dto.currentPassword, preUser.password);
    if (!valid) {
      throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", ErrorCode.INVALID_CREDENTIALS);
    }
    const hashedPassword = await bcrypt.hash(dto.newPassword, SALT_ROUNDS);
    const releasedLocks = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, `dtp-auth-user:${userUid}`);
      const user = await tx.user.findUnique({
        where: { uid: userUid },
        select: { uid: true, password: true },
      });
      if (!user) {
        throw new HttpError(401, "사용자를 찾을 수 없습니다.", ErrorCode.USER_NOT_FOUND);
      }
      if (user.password !== preUser.password) {
        throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", ErrorCode.INVALID_CREDENTIALS);
      }
      await tx.user.update({
        where: { uid: userUid },
        data: { password: hashedPassword },
      });
      await tx.userToken.deleteMany({ where: { userUid } });
      return this._releaseAllLocks(tx, userUid);
    });
    logger.log("Password changed", { userUid });
    return releasedLocks;
  };

  private _assertActive = (user: { isUse: boolean }): void => {
    if (!user.isUse) {
      throw new HttpError(401, "비활성화된 계정입니다. 관리자에게 문의해주세요.", ErrorCode.USER_DISABLED);
    }
  };

  private loadActiveUser = async (
    userId: string,
    tokenSid: string | null,
  ): Promise<AuthUserEntity> => {
    const [user, activeToken] = await Promise.all([
      prisma.user.findUnique({
        where: { uid: userId },
        include: USER_INCLUDE,
      }),
      prisma.userToken.findFirst({
        where: { userUid: userId, expiresAt: { gt: new Date() } },
        select: { sessionId: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    if (!user) {
      throw new HttpError(401, "사용자를 찾을 수 없습니다.", ErrorCode.USER_NOT_FOUND);
    }
    this._assertActive(user);
    if (!tokenSid || !activeToken || activeToken.sessionId !== tokenSid) {
      throw new HttpError(401, "다른 기기에서 로그인하여 세션이 해지되었습니다. 다시 로그인해주세요.", ErrorCode.SESSION_REVOKED);
    }

    return {
      uid: user.uid,
      loginId: user.loginId,
      name: user.name,
      email: user.email,
      companyUid: user.companyUid,
      deptUid: user.deptUid,
      companyName: user.company.name,
      deptName: user.dept?.name ?? null,
      companyRole: user.companyRole,
      mcpLimit: user.company.limit?.mcpLimit ?? 0,
      isUse: user.isUse,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  };

  private _releaseAllLocks = async (
    db: Pick<Prisma.TransactionClient, "document" | "documentTemplate">,
    userUid: string,
  ): Promise<{ entityType: string; entityUid: string }[]> => {
    const lockWhere = { isLock: true, lockUserUid: userUid };
    const [documents, templates] = await Promise.all([
      db.document.findMany({ where: lockWhere, select: { uid: true } }),
      db.documentTemplate.findMany({ where: lockWhere, select: { uid: true } }),
    ]);
    await db.document.updateMany({
      where: lockWhere,
      data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
    });
    await db.documentTemplate.updateMany({
      where: lockWhere,
      data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
    });
    return [
      ...documents.map((doc) => ({ entityType: "Document", entityUid: doc.uid })),
      ...templates.map((template) => ({ entityType: "DocumentTemplate", entityUid: template.uid })),
    ];
  };

  private issueTokensWithinTx = async (
    tx: Prisma.TransactionClient,
    payload: AccessPayload,
  ): Promise<TokenPair> => {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccess(payload),
      this.signRefresh(payload.sub, payload.sid),
    ]);

    const expiresAt = new Date(Date.now() + REFRESH_EXPIRE_SEC * 1000);
    await tx.userToken.create({
      data: {
        userUid: payload.sub,
        refreshToken,
        sessionId: payload.sid,
        expiresAt,
      },
    });

    return { accessToken, refreshToken };
  };

  private signAccess = (payload: AccessPayload): Promise<string> => {
    return new SignJWT({ ...payload })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${String(ACCESS_EXPIRE_SEC)}s`)
      .sign(ACCESS_SECRET);
  };

  private signRefresh = (userId: string, sessionId: string): Promise<string> => {
    return new SignJWT({ sub: userId, sid: sessionId })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${String(REFRESH_EXPIRE_SEC)}s`)
      .sign(REFRESH_SECRET);
  };
}

/** Shared singleton — the service is stateless; reuse one instance app-wide. */
export const authService = new AuthService();
