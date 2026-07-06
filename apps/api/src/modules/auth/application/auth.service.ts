import * as bcrypt from "bcrypt";
import { SignJWT, jwtVerify } from "jose";
import { IAuthRepository, AuthUserEntity } from "../domain/auth.repository.interface";
import { LoginInput } from "../domain/auth.validation";

const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET ?? "change-me",
);
const REFRESH_SECRET = new TextEncoder().encode(
  process.env.JWT_REFRESH_SECRET ?? "change-me",
);
const ACCESS_EXPIRE_SEC = Number(process.env.JWT_ACCESS_EXPIRE ?? 3600);
const REFRESH_EXPIRE_SEC = Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600);

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export class AuthService {
  constructor(private readonly repository: IAuthRepository) { }

  async login(dto: LoginInput): Promise<TokenPair> {
    const user = await this.repository.findUserByLoginId(dto.loginId);
    if (!user) throw new Error("Invalid credentials");

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) throw new Error("Invalid credentials");

    return this.issueTokens(user.uid);
  }

  async refresh(token: string): Promise<{ accessToken: string }> {
    const record = await this.repository.findRefreshToken(token);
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

  async logout(token: string): Promise<void> {
    await this.repository.deleteRefreshToken(token).catch(() => {
      // Already deleted — ignore
    });
  }

  async verifyAccessToken(token: string): Promise<AuthUserEntity> {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const userId = payload.sub;
    if (!userId) throw new Error("Invalid token payload");

    const user = await this.repository.findUserByUid(userId);
    if (!user) throw new Error("User not found");
    return user;
  }

  // ── private ──────────────────────────────────────────────────────────

  private async issueTokens(userId: string): Promise<TokenPair> {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccess(userId),
      this.signRefresh(userId),
    ]);

    const expiresAt = new Date(Date.now() + REFRESH_EXPIRE_SEC * 1000);
    await this.repository.saveRefreshToken(userId, refreshToken, expiresAt);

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