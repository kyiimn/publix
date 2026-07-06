import { UserInfo, UserToken } from "@/generated/client";

export type AuthUserEntity = Omit<UserInfo, "password">;

export interface IAuthRepository {
  findUserByLoginId(loginId: string): Promise<UserInfo | null>;
  findUserByUid(uid: string): Promise<AuthUserEntity | null>;
  saveRefreshToken(userUid: string, token: string, expiresAt: Date): Promise<void>;
  findRefreshToken(token: string): Promise<UserToken | null>;
  deleteRefreshToken(token: string): Promise<void>;
  deleteAllRefreshTokens(userId: string): Promise<void>;
}