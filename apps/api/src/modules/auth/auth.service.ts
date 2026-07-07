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

export class AuthService {
  // ── Public API ──────────────────────────────────────────────────────

  /**
   * Authenticate a user by loginId + password and return a token pair.
   * @param dto - Login credentials (loginId, password)
   * @returns Access and refresh tokens
   * @throws Error if credentials are invalid
   */
  async login(dto: LoginRequest): Promise<TokenPair> {
    const user = await prisma.userInfo.findUnique({ where: { loginId: dto.loginId } });
    if (!user) throw new Error("Invalid credentials");

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) throw new Error("Invalid credentials");

    return this.issueTokens(user.uid);
  }

  /**
   * Exchange a valid refresh token for a new access token.
   * @param token - The refresh token string
   * @returns A new access token
   * @throws Error if the token is invalid or expired
   */
  async refresh(token: string): Promise<{ accessToken: string }> {
    const record = await prisma.userToken.findUnique({ where: { refreshToken: token } });
    if (!record || record.expiresAt < new Date()) {
      throw new Error("Invalid or expired refresh token");
    }

    try {
      await jwtVerify(token, REFRESH_SECRET);
    } catch {
      throw new Error("Invalid refresh token");
    }

    const accessToken = await this.signAccess(record.userUid);
    return { accessToken };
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
   * Verify an access token and return the authenticated user entity
   * with companyUid resolved through the user's department.
   * @param token - JWT access token
   * @returns The authenticated user (without password, with companyUid)
   * @throws Error if the token is invalid or the user no longer exists
   */
  async verifyAccessToken(token: string): Promise<AuthUserEntity> {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const userId = payload.sub;
    if (!userId) throw new Error("Invalid token payload");

    const user = await prisma.userInfo.findUnique({
      where: { uid: userId },
      omit: { password: true },
      include: { dept: { select: { companyUid: true } } },
    });
    if (!user) throw new Error("User not found");

    const { dept, ...userFields } = user;
    return { ...userFields, companyUid: dept.companyUid };
  }

  // ── Private helpers ─────────────────────────────────────────────────

  private async issueTokens(userId: string): Promise<TokenPair> {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccess(userId),
      this.signRefresh(userId),
    ]);

    const expiresAt = new Date(Date.now() + REFRESH_EXPIRE_SEC * 1000);
    await prisma.userToken.create({
      data: { userUid: userId, refreshToken, expiresAt },
    });

    return { accessToken, refreshToken };
  }

  private signAccess(userId: string): Promise<string> {
    return new SignJWT({ sub: userId })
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