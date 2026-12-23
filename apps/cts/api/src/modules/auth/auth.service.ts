import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma, Prisma } from "@publix/cts-db";
import { createLogger, HttpError } from "@publix/core";
import { AUTH_CODES } from "./auth-codes";
import type { AuthUserEntity, TokenPair } from "./auth.types";
import type { LoginRequest, ChangePasswordRequest } from "@publix/cts-dto";

const logger = createLogger("AuthService");

const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET ?? "change-me",
);
const REFRESH_SECRET = new TextEncoder().encode(
  process.env.JWT_REFRESH_SECRET ?? "change-me",
);
const ACCESS_EXPIRE_SEC = Number(process.env.JWT_ACCESS_EXPIRE ?? 3600);
const REFRESH_EXPIRE_SEC = Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600);
const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

/** Extra fields embedded in the JWT access token alongside `sub`. */
interface AccessPayload {
  sub: string;
  sid: string;
  companyUid: string;
  mediaUid: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isAd: boolean;
  isPrintControl: boolean;
  isUse: boolean;
}

export class AuthService {
  // ── Public API ──────────────────────────────────────────────────────

  /**
   * Authenticate a user by loginId + password and return a token pair.
   *
   * Issues a fresh `sessionId` so that any previously-issued access tokens
   * (still within their JWT lifetime) are immediately invalidated when
   * {@link AuthService.verifyAccessToken} compares the token's `sid` claim
   * against the active session recorded in `UserToken`.
   *
   * @param dto - Login credentials (loginId, password)
   * @returns Access and refresh tokens bound to a new session
   * @throws HttpError 401 if credentials are invalid or the user is deactivated
   */
  async login(dto: LoginRequest): Promise<TokenPair> {
    const user = await prisma.userInfo.findUnique({
      where: { loginId: dto.loginId },
      include: {
        dept: { select: { companyUid: true } },
        userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
      },
    });
    if (!user) throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", AUTH_CODES.INVALID_CREDENTIALS);

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", AUTH_CODES.INVALID_CREDENTIALS);

    const role = user.userRoles[0];
    if (!role) throw new HttpError(401, "역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.", AUTH_CODES.NO_ROLE);

    this._assertActive(role);

    return this.issueTokens({
      sub: user.uid,
      sid: randomUUID(),
      companyUid: user.dept.companyUid,
      mediaUid: role.mediaUid,
      isAdmin: role.isAdmin,
      isPlanner: role.isPlanner,
      isEditor: role.isEditor,
      isAd: role.isAd,
      isPrintControl: role.isPrintControl,
      isUse: role.isUse,
    });
  }

  /**
   * Exchange a valid refresh token for a new token pair (Refresh Token Rotation).
   * The old refresh token is invalidated and a new pair is issued.
   *
   * Multi-instance safety: the entire operation runs inside a Postgres
   * transaction with `pg_advisory_xact_lock(hashtext(userUid))`, serializing
   * concurrent refreshes for the same user across all API instances. If the
   * token was already consumed by another instance, the fallback reissues an
   * access token using the user's current (already-rotated) refresh token.
   *
   * @param token - The refresh token string
   * @returns A new access and refresh token pair
   * @throws Error if the token is invalid, expired, or reuse is detected
   * @example
   * const tokens = await authService.refresh("old-refresh-token");
   * // tokens = { accessToken: "new-jwt...", refreshToken: "new-uuid..." }
   */
  async refresh(token: string): Promise<TokenPair> {
    const { payload } = await jwtVerify(token, REFRESH_SECRET).catch(() => {
      throw new HttpError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", AUTH_CODES.INVALID_TOKEN);
    });
    const userUid = payload.sub;
    if (!userUid) {
      throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", AUTH_CODES.INVALID_TOKEN_PAYLOAD);
    }
    const sessionSid = typeof payload.sid === "string" ? payload.sid : null;

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userUid}::text))`;

      const deleted = await tx.userToken.deleteMany({
        where: { refreshToken: token, expiresAt: { gt: new Date() } },
      });

      if (deleted.count === 0) {
        const existing = await tx.userToken.findFirst({
          where: { userUid, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" },
        });
        if (!existing) {
          throw new HttpError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", AUTH_CODES.TOKEN_EXPIRED);
        }

        const user = await tx.userInfo.findUnique({
          where: { uid: userUid },
          include: {
            dept: { select: { companyUid: true } },
            userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
          },
        });
        if (!user) throw new HttpError(401, "사용자를 찾을 수 없습니다.", AUTH_CODES.USER_NOT_FOUND);

        const role = user.userRoles[0];
        if (!role) throw new HttpError(401, "역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.", AUTH_CODES.NO_ROLE);

        this._assertActive(role);

        const accessPayload: AccessPayload = {
          sub: user.uid,
          sid: existing.sessionId,
          companyUid: user.dept.companyUid,
          mediaUid: role.mediaUid,
          isAdmin: role.isAdmin,
          isPlanner: role.isPlanner,
          isEditor: role.isEditor,
          isAd: role.isAd,
          isPrintControl: role.isPrintControl,
          isUse: role.isUse,
        };
        const accessToken = await this.signAccess(accessPayload);
        return { accessToken, refreshToken: existing.refreshToken };
      }

      const user = await tx.userInfo.findUnique({
        where: { uid: userUid },
        include: {
          dept: { select: { companyUid: true } },
          userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
        },
      });
      if (!user) throw new HttpError(401, "사용자를 찾을 수 없습니다.", AUTH_CODES.USER_NOT_FOUND);

      const role = user.userRoles[0];
      if (!role) throw new HttpError(401, "역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.", AUTH_CODES.NO_ROLE);

      this._assertActive(role);

      const sid = sessionSid ?? randomUUID();
      return this.issueTokensWithinTx(tx, {
        sub: user.uid,
        sid,
        companyUid: user.dept.companyUid,
        mediaUid: role.mediaUid,
        isAdmin: role.isAdmin,
        isPlanner: role.isPlanner,
        isEditor: role.isEditor,
        isAd: role.isAd,
        isPrintControl: role.isPrintControl,
        isUse: role.isUse,
      });
    });
  }

  /**
   * Revoke a refresh token (best-effort — ignores already-deleted tokens).
   * Also releases all content locks held by the user across all lockable
   * tables so that logging out never leaves stale locks behind.
   * @param token - The refresh token to revoke
   * @param userUid - The user who is logging out (locks are released by uid)
   * @returns Array of released locks with entity type and uid
   */
  async logout(token: string, userUid?: string): Promise<{ entityType: string; entityUid: string }[]> {
    await prisma.userToken.delete({ where: { refreshToken: token } }).catch(() => { });
    if (userUid) {
      return this.releaseAllLocks(userUid);
    }
    return [];
  }

  /**
   * Release every content lock held by `userUid` across all lockable tables.
   * uid is globally unique, so no company scoping is needed.
   * @param userUid - the user whose locks to release
   * @returns Array of released locks with entity type and uid
   */
  async releaseAllLocks(userUid: string): Promise<{ entityType: string; entityUid: string }[]> {
    const data = { isLock: false, lockUserUid: null };
    const lockWhere = { isLock: true, lockUserUid: userUid };

    const [pageLayouts, pageLayoutAds, ads, articles, images] = await Promise.all([
      prisma.pageLayout.findMany({ where: lockWhere, select: { uid: true } }),
      prisma.pageLayoutAd.findMany({ where: lockWhere, select: { uid: true } }),
      prisma.ad.findMany({ where: lockWhere, select: { uid: true } }),
      prisma.article.findMany({ where: lockWhere, select: { uid: true } }),
      prisma.image.findMany({ where: lockWhere, select: { uid: true } }),
    ]);

    await Promise.all([
      prisma.pageLayout.updateMany({ where: lockWhere, data }),
      prisma.pageLayoutAd.updateMany({ where: lockWhere, data }),
      prisma.ad.updateMany({ where: lockWhere, data }),
      prisma.article.updateMany({ where: lockWhere, data }),
      prisma.image.updateMany({ where: lockWhere, data }),
    ]);

    return [
      ...pageLayouts.map((e) => ({ entityType: "PageLayout", entityUid: e.uid })),
      ...pageLayoutAds.map((e) => ({ entityType: "PageLayoutAd", entityUid: e.uid })),
      ...ads.map((e) => ({ entityType: "Ad", entityUid: e.uid })),
      ...articles.map((e) => ({ entityType: "Article", entityUid: e.uid })),
      ...images.map((e) => ({ entityType: "Image", entityUid: e.uid })),
    ];
  }

  /**
   * Verify an access token and return the authenticated user entity.
   * Re-validates the user's active status from the DB on every request
   * so that deactivated users/companies are blocked even with valid tokens.
   *
   * Concurrent-login enforcement: the token's `sid` claim is compared against
   * the `sessionId` stored on the user's active `UserToken` row. A mismatch
   * means a newer login has overwritten the session — the older access token
   * is rejected with `SESSION_REVOKED` even before its JWT expiry.
   *
   * @param token - JWT access token
   * @returns The authenticated user (without password, with role fields)
   * @throws HttpError 401 if the token is invalid, the user is deactivated,
   *         or the session has been superseded by a newer login
   */
  async verifyAccessToken(token: string): Promise<AuthUserEntity> {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const userId = payload.sub;
    if (!userId) throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", AUTH_CODES.INVALID_TOKEN_PAYLOAD);
    const tokenSid = typeof payload.sid === "string" ? payload.sid : null;

    return this.loadActiveUser(userId, tokenSid);
  }

  /**
   * Verify a refresh token and return the authenticated user entity **without
   * rotating the token or writing any cookie**.
   *
   * This exists for flows that must observe the session without mutating it —
   * specifically the OAuth consent screen, which must never create or rotate a
   * session (the single-session policy would otherwise be disturbed). The
   * presented refresh token must still be the active `UserToken` row, so a
   * consumed (rotated) or superseded token is rejected exactly like an access
   * token from a revoked session.
   *
   * @param refreshToken - Refresh JWT from the `refresh_token` cookie.
   * @returns The authenticated user (without password, with role fields).
   * @throws {HttpError} 401 if the token is invalid, expired, superseded, or the
   *         user/company is deactivated.
   *
   * @example
   * ```typescript
   * const user = await authService.verifyRefreshSession(refreshToken);
   * ```
   */
  async verifyRefreshSession(refreshToken: string): Promise<AuthUserEntity> {
    const { payload } = await jwtVerify(refreshToken, REFRESH_SECRET).catch(() => {
      throw new HttpError(401, "로그인이 만료되었습니다. 다시 로그인해주세요.", AUTH_CODES.INVALID_TOKEN);
    });
    const userUid = payload.sub;
    const sessionId = typeof payload.sid === "string" ? payload.sid : null;
    if (!userUid || sessionId === null) {
      throw new HttpError(401, "인증 정보가 올바르지 않습니다. 다시 로그인해주세요.", AUTH_CODES.INVALID_TOKEN_PAYLOAD);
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
      throw new HttpError(401, "세션이 더 이상 활성화되어 있지 않습니다. 다시 로그인해주세요.", AUTH_CODES.SESSION_REVOKED);
    }

    return this.loadActiveUser(userUid, sessionId);
  }

  /**
   * Loads the authenticated user and enforces activation plus session ownership.
   *
   * Shared by access-token and refresh-token verification so both paths apply
   * exactly the same checks.
   *
   * @param userId - Subject uid from the token.
   * @param tokenSid - Session id claim from the token.
   * @returns The authenticated user entity.
   * @throws {HttpError} 401 when the user, role, or session is not usable.
   */
  private async loadActiveUser(userId: string, tokenSid: string | null): Promise<AuthUserEntity> {
    const [user, activeToken] = await Promise.all([
      prisma.userInfo.findUnique({
        where: { uid: userId },
        omit: { password: true },
        include: {
          dept: {
            select: {
              companyUid: true,
              name: true,
              company: { select: { name: true, companyRoles: { select: { mcpLimit: true } } } },
            },
          },
          userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
        },
      }),
      prisma.userToken.findFirst({
        where: { userUid: userId, expiresAt: { gt: new Date() } },
        select: { sessionId: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    if (!user) throw new HttpError(401, "사용자를 찾을 수 없습니다.", AUTH_CODES.USER_NOT_FOUND);

    const role = user.userRoles[0];
    if (!role) throw new HttpError(401, "역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.", AUTH_CODES.NO_ROLE);

    this._assertActive(role);

    if (!tokenSid || !activeToken || activeToken.sessionId !== tokenSid) {
      throw new HttpError(401, "다른 기기에서 로그인하여 세션이 해지되었습니다. 다시 로그인해주세요.", AUTH_CODES.SESSION_REVOKED);
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { dept, userRoles, ...userWithoutRelations } = user;
    return {
      ...userWithoutRelations,
      companyUid: dept.companyUid,
      companyName: dept.company.name,
      deptName: dept.name,
      mediaUid: role.mediaUid,
      mediaName: role.media?.name ?? null,
      isAdmin: role.isAdmin,
      isPlanner: role.isPlanner,
      isEditor: role.isEditor,
      isAd: role.isAd,
      isPrintControl: role.isPrintControl,
      isUse: role.isUse,
      mcpLimit: user.dept.company.companyRoles[0]?.mcpLimit ?? 0,
    };
  }

  /**
   * Change the authenticated user's password after verifying the current one.
   *
   * Revokes all existing refresh tokens for the user so that other sessions
   * are forced to re-authenticate with the new password (single-session policy,
   * consistent with {@link AuthService.issueTokens}).
   *
   * @param userUid - The authenticated user's UID (from `req.user.uid`)
   * @param dto - `{ currentPassword, newPassword }` (validated by `changePasswordSchema`)
   * @throws HttpError 401 if `currentPassword` does not match the stored hash
   * @throws HttpError 401 if the user no longer exists
   * @example
   * await authService.changePassword(user.uid, {
   *   currentPassword: 'old-pass-123',
   *   newPassword: 'new-pass-456',
   * });
   */
  async changePassword(userUid: string, dto: ChangePasswordRequest): Promise<void> {
    const user = await prisma.userInfo.findUnique({
      where: { uid: userUid },
      select: { uid: true, password: true },
    });
    if (!user) throw new HttpError(401, "사용자를 찾을 수 없습니다.", AUTH_CODES.USER_NOT_FOUND);

    const valid = await bcrypt.compare(dto.currentPassword, user.password);
    if (!valid) throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", AUTH_CODES.INVALID_CREDENTIALS);

    const hashedPassword = await bcrypt.hash(dto.newPassword, SALT_ROUNDS);
    await prisma.userInfo.update({
      where: { uid: userUid },
      data: { password: hashedPassword },
    });

    // Revoke all refresh tokens — forces re-login on other sessions.
    await prisma.userToken.deleteMany({ where: { userUid } });

    logger.log("Password changed", { userUid });
  }

  // ── Private helpers ─────────────────────────────────────────────────

  private _assertActive(role: { isUse: boolean; mediaUid: string | null; media: { company: { companyRoles: { isUse: boolean }[] } } | null }): void {
    if (!role.isUse) throw new HttpError(401, "비활성화된 계정입니다. 관리자에게 문의해주세요.", AUTH_CODES.USER_DISABLED);
    if (role.mediaUid !== null && role.media) {
      const companyRole = role.media.company.companyRoles[0];
      if (companyRole && !companyRole.isUse) throw new HttpError(401, "소속 회사가 비활성화되었습니다. 관리자에게 문의해주세요.", AUTH_CODES.COMPANY_DISABLED);
    }
  }

  private async issueTokens(payload: AccessPayload): Promise<TokenPair> {
    // Revoke all previous refresh tokens for this user (single-session policy)
    await prisma.userToken.deleteMany({ where: { userUid: payload.sub } });

    return this.issueTokensWithinTx(prisma, payload);
  }

  /**
   * Issue a token pair within a transaction context (used by refresh()).
   * Does NOT delete previous tokens — the caller (refresh) already consumed
   * the old token via deleteMany inside the advisory lock.
   */
  private async issueTokensWithinTx(
    tx: Prisma.TransactionClient,
    payload: AccessPayload,
  ): Promise<TokenPair> {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccess(payload),
      this.signRefresh(payload.sub, payload.sid),
    ]);

    const expiresAt = new Date(Date.now() + REFRESH_EXPIRE_SEC * 1000);
    await tx.userToken.create({
      data: { userUid: payload.sub, refreshToken, sessionId: payload.sid, expiresAt },
    });

    return { accessToken, refreshToken };
  }

  private signAccess(payload: AccessPayload): Promise<string> {
    return new SignJWT({ ...payload })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${String(ACCESS_EXPIRE_SEC)}s`)
      .sign(ACCESS_SECRET);
  }

  private signRefresh(userId: string, sessionId: string): Promise<string> {
    return new SignJWT({ sub: userId, sid: sessionId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${String(REFRESH_EXPIRE_SEC)}s`)
      .sign(REFRESH_SECRET);
  }
}