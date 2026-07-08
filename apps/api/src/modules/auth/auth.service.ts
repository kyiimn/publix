import * as bcrypt from "bcrypt";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/db";
import type { AuthUserEntity, TokenPair } from "./auth.types";
import type { LoginRequest } from "@paper-gen/dto";

const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET ?? "change-me",
);
const REFRESH_SECRET = new TextEncoder().encode(
  process.env.JWT_REFRESH_SECRET ?? "change-me",
);
const ACCESS_EXPIRE_SEC = Number(process.env.JWT_ACCESS_EXPIRE ?? 3600);
const REFRESH_EXPIRE_SEC = Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600);

/** Extra fields embedded in the JWT access token alongside `sub`. */
interface AccessPayload {
  sub: string;
  companyUid: string;
  mediaUid: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isUse: boolean;
}

export class AuthService {
  // ── Public API ──────────────────────────────────────────────────────

  /**
   * Authenticate a user by loginId + password and return a token pair.
   * @param dto - Login credentials (loginId, password)
   * @returns Access and refresh tokens
   * @throws Error if credentials are invalid
   */
  async login(dto: LoginRequest): Promise<TokenPair> {
    const user = await prisma.userInfo.findUnique({
      where: { loginId: dto.loginId },
      include: {
        dept: { select: { companyUid: true } },
        userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
      },
    });
    if (!user) throw new Error("Invalid credentials");

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) throw new Error("Invalid credentials");

    const role = user.userRoles[0];
    if (!role) throw new Error("User has no role assigned");

    this._assertActive(role);

    return this.issueTokens({
      sub: user.uid,
      companyUid: user.dept.companyUid,
      mediaUid: role.mediaUid,
      isAdmin: role.isAdmin,
      isPlanner: role.isPlanner,
      isEditor: role.isEditor,
      isUse: role.isUse,
    });
  }

  /**
   * Exchange a valid refresh token for a new token pair (Refresh Token Rotation).
   * The old refresh token is invalidated and a new pair is issued.
   * @param token - The refresh token string
   * @returns A new access and refresh token pair
   * @throws Error if the token is invalid, expired, or reuse is detected
   * @example
   * const tokens = await authService.refresh("old-refresh-token");
   * // tokens = { accessToken: "new-jwt...", refreshToken: "new-uuid..." }
   */
  async refresh(token: string): Promise<TokenPair> {
    const record = await prisma.userToken.findUnique({ where: { refreshToken: token } });
    if (!record || record.expiresAt < new Date()) {
      throw new Error("Invalid or expired refresh token");
    }

    try {
      await jwtVerify(token, REFRESH_SECRET);
    } catch {
      throw new Error("Invalid refresh token");
    }

    // Invalidate the old refresh token immediately to prevent reuse
    await prisma.userToken.delete({ where: { refreshToken: token } });

    const user = await prisma.userInfo.findUnique({
      where: { uid: record.userUid },
      include: {
        dept: { select: { companyUid: true } },
        userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
      },
    });
    if (!user) throw new Error("User not found");

    const role = user.userRoles[0];
    if (!role) throw new Error("User has no role assigned");

    this._assertActive(role);

    return this.issueTokens({
      sub: user.uid,
      companyUid: user.dept.companyUid,
      mediaUid: role.mediaUid,
      isAdmin: role.isAdmin,
      isPlanner: role.isPlanner,
      isEditor: role.isEditor,
      isUse: role.isUse,
    });
  }

  /**
   * Revoke a refresh token (best-effort — ignores already-deleted tokens).
   * @param token - The refresh token to revoke
   */
  async logout(token: string): Promise<void> {
    await prisma.userToken.delete({ where: { refreshToken: token } }).catch(() => {
      // Already deleted — ignore
    });
  }

  /**
   * Verify an access token and return the authenticated user entity.
   * Re-validates the user's active status from the DB on every request
   * so that deactivated users/companies are blocked even with valid tokens.
   * @param token - JWT access token
   * @returns The authenticated user (without password, with role fields)
   * @throws Error if the token is invalid or the user is deactivated
   */
  async verifyAccessToken(token: string): Promise<AuthUserEntity> {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const userId = payload.sub;
    if (!userId) throw new Error("Invalid token payload");

    const user = await prisma.userInfo.findUnique({
      where: { uid: userId },
      omit: { password: true },
      include: {
        dept: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
        userRoles: { include: { media: { include: { company: { include: { companyRoles: true } } } } } },
      },
    });
    if (!user) throw new Error("User not found");

    const role = user.userRoles[0];
    if (!role) throw new Error("User has no role assigned");

    this._assertActive(role);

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
      isUse: role.isUse,
    };
  }

  // ── Private helpers ─────────────────────────────────────────────────

  private _assertActive(role: { isUse: boolean; mediaUid: string | null; media: { company: { companyRoles: { isUse: boolean }[] } } | null }): void {
    if (!role.isUse) throw new Error("User account is disabled");
    if (role.mediaUid !== null && role.media) {
      const companyRole = role.media.company.companyRoles[0];
      if (companyRole && !companyRole.isUse) throw new Error("Company account is disabled");
    }
  }

  private async issueTokens(payload: AccessPayload): Promise<TokenPair> {
    // Revoke all previous refresh tokens for this user (single-session policy)
    await prisma.userToken.deleteMany({ where: { userUid: payload.sub } });

    const [accessToken, refreshToken] = await Promise.all([
      this.signAccess(payload),
      this.signRefresh(payload.sub),
    ]);

    const expiresAt = new Date(Date.now() + REFRESH_EXPIRE_SEC * 1000);
    await prisma.userToken.create({
      data: { userUid: payload.sub, refreshToken, expiresAt },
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

  private signRefresh(userId: string): Promise<string> {
    return new SignJWT({ sub: userId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${String(REFRESH_EXPIRE_SEC)}s`)
      .sign(REFRESH_SECRET);
  }
}